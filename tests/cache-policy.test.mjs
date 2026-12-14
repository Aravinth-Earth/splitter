/**
 * The cache contract: what the Worker tells the browser to keep, and what the service worker keeps.
 *
 * These are pure tests — no `wrangler dev` — because the policy is a function and the shell's list
 * is a constant. The Worker's routes are covered elsewhere; here the guarantees are that HTML and
 * `sw.js` can always be replaced, a `?v=` URL is immutable, and the precache list names files that
 * exist. The service worker is run in a small VM so the install, activate and fetch paths are
 * exercised rather than merely read.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

import { cacheControlFor } from '../src/index.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PUBLIC = join(ROOT, 'public');
const ORIGIN = 'https://expense-splitter.332321.xyz';
const SW_SOURCE = readFileSync(join(PUBLIC, 'sw.js'), 'utf8');

const SHELL = [
  '/',
  '/app.js?v=3',
  '/style.css?v=3',
  '/theme.js?v=3',
  '/docs',
  '/balance.js',
  '/calc.js',
  '/cache.js',
  '/charts.js',
  '/crypto.js',
  '/expense.js',
  '/export.js',
  '/merge.js',
  '/store.js',
  '/sync.js',
  '/icon.svg',
  '/favicon.svg',
  '/manifest.webmanifest'
];

function urlOf(path) {
  return new URL(path, ORIGIN);
}

function requestOf(path, { mode = 'no-cors', headers = {} } = {}) {
  return { url: urlOf(path).href, method: 'GET', mode, headers: new Headers(headers) };
}

/**
 * Load `public/sw.js` with just enough of the platform to run its listeners.
 *
 * `entries` seeds the cache; `fetchImpl` decides the network. Every `cache.put` is recorded so a
 * test can prove what was and was not stored.
 */
function loadWorker({ fetchImpl = async () => Promise.reject(new Error('offline')), entries = [] } = {}) {
  const listeners = new Map();
  const added = [];
  const deleted = [];
  const puts = [];
  const cacheEntries = entries.map(({ url, response }) => ({
    href: urlOf(url).href,
    pathname: urlOf(url).pathname,
    response
  }));

  let claimed = false;
  let skippedWaiting = false;

  function find(request, options = {}) {
    const href = typeof request === 'string' ? urlOf(request).href : request.url;
    const wanted = new URL(href);
    const found = cacheEntries.find((entry) =>
      options.ignoreSearch ? entry.pathname === wanted.pathname : entry.href === wanted.href
    );
    return found?.response;
  }

  const cache = {
    async addAll(urls) {
      added.push(...urls);
      for (const path of urls) {
        cacheEntries.push({
          href: urlOf(path).href,
          pathname: urlOf(path).pathname,
          response: new Response(`cached:${path}`)
        });
      }
    },
    async put(request, response) {
      const href = typeof request === 'string' ? urlOf(request).href : request.url;
      puts.push({ href, response });
      cacheEntries.push({ href, pathname: new URL(href).pathname, response });
    },
    async match(request, options) {
      return find(request, options);
    }
  };

  const caches = {
    async open() {
      return cache;
    },
    async keys() {
      return ['splitter-shell-v1', 'splitter-shell-v2', 'splitter-shell-v0', 'splitter-shell-v3'];
    },
    async delete(name) {
      deleted.push(name);
      return true;
    },
    async match(request, options) {
      return find(request, options);
    }
  };

  const self = {
    location: { origin: ORIGIN },
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    skipWaiting() {
      skippedWaiting = true;
      return Promise.resolve();
    },
    clients: {
      claim() {
        claimed = true;
        return Promise.resolve();
      }
    }
  };

  vm.runInNewContext(SW_SOURCE, { self, caches, fetch: fetchImpl, Response, Request, URL, Headers }, {
    filename: join(PUBLIC, 'sw.js')
  });

  return {
    listeners,
    added,
    deleted,
    puts,
    cacheEntries,
    get claimed() {
      return claimed;
    },
    get skippedWaiting() {
      return skippedWaiting;
    }
  };
}

async function runLifecycle(worker, type) {
  let work;
  worker.listeners.get(type)({
    waitUntil(promise) {
      work = promise;
    }
  });
  await work;
}

async function dispatch(worker, request) {
  let answered;
  const waits = [];
  worker.listeners.get('fetch')({
    request,
    respondWith(promise) {
      answered = promise;
    },
    waitUntil(promise) {
      waits.push(promise);
    }
  });
  return {
    intercepted: Boolean(answered),
    waits,
    response: answered ? await answered : undefined
  };
}

/* ------------------------------------------------------------------ the Worker's policy */

test('HTML and the service worker are never cached', () => {
  for (const path of ['/', '/index.html', '/nested/page.html']) {
    assert.equal(cacheControlFor(path, false), 'no-cache', path);
    assert.equal(cacheControlFor(path, true), 'no-cache', `${path} with ?v= is still a page`);
  }
  assert.equal(cacheControlFor('/sw.js', false), 'no-cache');
  assert.equal(cacheControlFor('/sw.js', true), 'no-cache', 'the worker script must never be frozen');
});

test('a versioned asset is immutable, a plain asset revalidates', () => {
  for (const path of ['/app.js', '/style.css', '/theme.js', '/calc.js', '/icon.svg']) {
    assert.equal(cacheControlFor(path, true), 'public, max-age=31536000, immutable', path);
    assert.equal(cacheControlFor(path, false), 'public, max-age=0, must-revalidate', path);
  }
});

/* ------------------------------------------------------------------ the service worker */

test('install precaches the exact shell, and every listed file exists', async () => {
  const worker = loadWorker();
  await runLifecycle(worker, 'install');

  assert.deepEqual(worker.added, SHELL);
  assert.equal(worker.skippedWaiting, true, 'a new shell takes over without waiting for every tab');

  for (const path of SHELL) {
    const pathname = urlOf(path).pathname;
    const file =
      pathname === '/' ? 'index.html' : pathname === '/docs' ? 'docs.html' : pathname.slice(1);
    assert.ok(existsSync(join(PUBLIC, file)), `${path} names public/${file}, which must exist`);
  }
});

test('activate deletes older caches and claims open pages', async () => {
  const worker = loadWorker();
  await runLifecycle(worker, 'activate');

  assert.deepEqual([...worker.deleted].sort(), ['splitter-shell-v0', 'splitter-shell-v1', 'splitter-shell-v2']);
  assert.ok(!worker.deleted.includes('splitter-shell-v3'), 'the current cache survives');
  assert.equal(worker.claimed, true);
});

test('an offline navigation returns the cached shell', async () => {
  const worker = loadWorker({
    entries: [{ url: '/', response: new Response('<shell>', { headers: { 'content-type': 'text/html' } }) }]
  });

  const answer = await dispatch(worker, requestOf('/', { mode: 'navigate' }));

  assert.equal(answer.intercepted, true);
  assert.equal(await answer.response.text(), '<shell>');
});

test('a navigation asks the network first and refreshes the cached shell', async () => {
  const worker = loadWorker({
    fetchImpl: async () => new Response('<live>', { status: 200 }),
    entries: [{ url: '/', response: new Response('<old>') }]
  });

  const answer = await dispatch(worker, requestOf('/', { mode: 'navigate' }));

  assert.equal(await answer.response.text(), '<live>');
  await Promise.all(answer.waits);
  assert.equal(worker.cacheEntries.at(-1).response.status, 200);
  assert.equal(worker.cacheEntries.at(-1).href, urlOf('/').href);
});

test('a versioned asset is cache-first and never re-fetched', async () => {
  let fetched = 0;
  const worker = loadWorker({
    fetchImpl: async () => {
      fetched += 1;
      return new Response('network');
    },
    entries: [{ url: '/app.js?v=3', response: new Response('versioned') }]
  });

  const answer = await dispatch(worker, requestOf('/app.js?v=3'));

  assert.equal(await answer.response.text(), 'versioned');
  assert.equal(fetched, 0);
});

test('an unversioned asset paints from cache and refreshes in the background', async () => {
  const worker = loadWorker({
    fetchImpl: async () => new Response('new', { status: 200 }),
    entries: [{ url: '/calc.js', response: new Response('old') }]
  });

  const answer = await dispatch(worker, requestOf('/calc.js'));

  assert.equal(await answer.response.text(), 'old', 'the cached copy is what paints now');

  await Promise.all(answer.waits);
  assert.equal(worker.puts.length, 1);
  assert.equal(await worker.puts[0].response.text(), 'new');
  assert.equal(worker.puts[0].href, urlOf('/calc.js').href);
});

test('API and WebSocket traffic is never intercepted', async () => {
  const worker = loadWorker();

  const api = await dispatch(worker, requestOf('/api/health'));
  assert.equal(api.intercepted, false);

  const socket = await dispatch(worker, requestOf('/api/ws?room=abc', { headers: { upgrade: 'websocket' } }));
  assert.equal(socket.intercepted, false);

  const workerScript = await dispatch(worker, requestOf('/sw.js'));
  assert.equal(workerScript.intercepted, false, 'the worker script always comes from the network');
});

test('an opaque or failed response never replaces a cached copy', async () => {
  const opaque = loadWorker({
    fetchImpl: async () => ({ ok: true, type: 'opaque' })
  });
  await dispatch(opaque, requestOf('/app.js?v=3'));
  assert.equal(opaque.puts.length, 0);

  const failed = loadWorker({
    fetchImpl: async () => new Response('down', { status: 503 })
  });
  await dispatch(failed, requestOf('/calc.js'));
  await Promise.all([...failed.puts]);
  assert.equal(failed.puts.length, 0);
});

test('an uncached non-cacheable response is still handed to the caller', async () => {
  const worker = loadWorker({
    fetchImpl: async () => new Response('missing', { status: 404 })
  });

  const answer = await dispatch(worker, requestOf('/nope.js'));

  assert.equal(answer.response.status, 404);
  assert.equal(await answer.response.text(), 'missing');
  assert.equal(worker.puts.length, 0);
});

test('a navigation caches by path, never by an invite query', async () => {
  const worker = loadWorker({
    fetchImpl: async () => new Response('<live>', { status: 200 })
  });

  const answer = await dispatch(
    worker,
    requestOf('/?c=ABCD-EFGH-JKMN-PQRS', { mode: 'navigate' })
  );

  await Promise.all(answer.waits);
  assert.equal(worker.cacheEntries.at(-1).href, urlOf('/').href);
});

test('the shell precaches every static module the page imports', () => {
  const app = readFileSync(join(PUBLIC, 'app.js'), 'utf8');
  const imports = [...app.matchAll(/from\s+['"]\.\/([^'"]+\.js)['"]/g)].map((match) => `/${match[1]}`);

  assert.ok(imports.length >= 5, `the scan must find the page's imports, found ${imports.length}`);
  for (const file of imports) {
    assert.ok(SHELL.includes(file), `${file} is imported by app.js and must be precached`);
  }
});
