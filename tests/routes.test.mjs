/**
 * The origin: the app answers the root of its own host, and no path from the old site mount does.
 *
 * Two defects this suite is the gate for. First, a second prefix (`/w/expense-splitter-preview/`)
 * used to be rewritten onto the canonical one before dispatch, so a preview URL could reach the
 * production API and write to production storage while its name promised isolation. Second, the
 * app used to share the main site's origin under `/w/expense-splitter/`, so the site's own files
 * and the app's security headers lived on one host. It now owns its origin outright, and the old
 * path is a static page in the site repository, not an alias of this Worker.
 *
 * The route pattern itself can only be proven against the deployed zone; what this suite proves is
 * the Worker's half of both guarantees, against a real `wrangler dev`, without touching production.
 */

import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';

import { startWorker } from './wrangler.mjs';

const REMOVED_PREFIX = '/w/expense-splitter-preview';
const OLD_SITE_MOUNT = '/w/expense-splitter';

let worker;

before(async () => {
  worker = await startWorker();
});

after(async () => {
  await worker?.stop();
});

/** A request that does not follow redirects, so the status and headers are the Worker's own. */
async function get(path) {
  const response = await fetch(`${worker.baseUrl}${path}`, {
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000)
  });
  const text = await response.text().catch(() => '');
  return { status: response.status, headers: response.headers, text };
}

test('the page is served at the root with the security headers', async () => {
  const { status, headers } = await get('/');

  assert.equal(status, 200);
  for (const name of [
    'content-security-policy',
    'cross-origin-opener-policy',
    'permissions-policy',
    'referrer-policy',
    'x-content-type-options'
  ]) {
    assert.ok(headers.get(name), `${name} must be set by the Worker, not left to a static file`);
  }
});

test('the docs page is served at /docs, and .html redirects there', async () => {
  const docs = await get('/docs');
  assert.equal(docs.status, 200);
  assert.match(docs.headers.get('content-type') || '', /text\/html/);
  assert.match(docs.text, /How Splitter works/);

  const redirected = await get('/docs.html');
  assert.equal(redirected.status, 307);
  assert.equal(redirected.headers.get('location'), '/docs');
});

test('a missing page is a Worker 404, with the headers and no third-party script', async () => {
  const { status, headers, text } = await get('/nope');

  assert.equal(status, 404);
  assert.ok(headers.get('content-security-policy'), 'the 404 carries the same CSP');
  assert.ok(headers.get('cross-origin-opener-policy'));
  assert.ok(!/https?:\/\//.test(text), 'the generated 404 loads nothing but its own origin');
});

test('the preview prefix is gone: it answers no API call and reaches no group', async () => {
  const api = await get(`${REMOVED_PREFIX}/api/health`);
  assert.notEqual(api.status, 200, 'a preview URL must not reach the API at all');
  assert.notEqual(api.headers.get('content-type'), 'application/json; charset=utf-8');

  const page = await get(`${REMOVED_PREFIX}/`);
  assert.notEqual(page.status, 200, 'the removed mount is not an alias of the app');

  const create = await fetch(`${worker.baseUrl}${REMOVED_PREFIX}/api/create`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(15_000)
  });
  assert.notEqual(create.status, 200, 'a preview write must never reserve a slot');
});

test('the old site mount is not an alias: the site owns that path now', async () => {
  const page = await get(`${OLD_SITE_MOUNT}/`);
  assert.equal(page.status, 404, 'the app must not answer the main site path');

  const api = await get(`${OLD_SITE_MOUNT}/api/health`);
  assert.notEqual(api.status, 200, 'the old path must not reach the API');
  assert.notEqual(api.headers.get('content-type'), 'application/json; charset=utf-8');

  const create = await fetch(`${worker.baseUrl}${OLD_SITE_MOUNT}/api/create`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(15_000)
  });
  assert.notEqual(create.status, 200, 'an old-path write must never reserve a slot');
});

test('health names the deployed version, so a build can be proven live', async () => {
  const { status, headers, text } = await get('/api/health');

  assert.equal(status, 200);
  assert.equal(headers.get('cache-control'), 'no-store');
  assert.deepEqual(JSON.parse(text), { ok: true, version: '0.2.1' });
});

test('the Worker sets the cache policy: pages and sw.js revalidate, ?v= is immutable', async () => {
  const page = await get('/');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  assert.ok(page.headers.get('content-security-policy'), 'the page still carries the CSP');

  const html = await get('/index.html?v=2');
  assert.equal(html.headers.get('cache-control'), 'no-cache', 'a version cannot freeze a page');

  const worker = await get('/sw.js');
  assert.equal(worker.status, 200);
  assert.equal(worker.headers.get('cache-control'), 'no-cache');

  const versioned = await get('/app.js?v=2');
  assert.equal(versioned.status, 200);
  assert.equal(versioned.headers.get('cache-control'), 'public, max-age=31536000, immutable');

  const plain = await get('/calc.js');
  assert.equal(plain.status, 200);
  assert.equal(plain.headers.get('cache-control'), 'public, max-age=0, must-revalidate');

  const missing = await get('/nope.js?v=2');
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('cache-control'), 'no-store', 'a version never makes a 404 cacheable');
});

