/**
 * Splitter — the shell that can open without a network.
 *
 * The shell is precached at install. A versioned asset (`?v=`) is served cache-first and never
 * re-fetched, because its URL changes when the file does; an unversioned asset is served from the
 * cache and refreshed in the background, so the next load sees the change. A navigation asks the
 * network first and falls back to the cached `/`, so an offline load still paints.
 *
 * API and WebSocket traffic is never cached: the app's own store holds the sealed group state.
 * Opaque and non-ok responses are never stored, so a failed request cannot replace a good copy.
 *
 * Bump VERSION whenever the precache list changes; activate removes every older cache. Bump the
 * `?v=` on a versioned entry whenever that file changes, or a repeat visit will keep the old copy.
 */

const VERSION = 'splitter-shell-v2';
const SHELL = [
  '/',
  '/app.js?v=2',
  '/style.css?v=2',
  '/theme.js?v=2',
  '/docs.html',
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

const ORIGIN = self.location.origin;

/** A response worth keeping: same-origin, successful, and not an opaque cross-origin answer. */
function cacheable(response) {
  return Boolean(response) && response.ok === true && response.type !== 'opaque';
}

/** /api and its children belong to the app, never to the shell cache. */
function isApi(url) {
  return url.pathname === '/api' || url.pathname.startsWith('/api/');
}

/** A versioned URL names one exact file, so its cached copy can never go stale. */
function isVersioned(url) {
  return url.searchParams.has('v');
}

async function put(request, response) {
  if (!cacheable(response)) return;
  const cache = await caches.open(VERSION);
  await cache.put(request, response.clone());
}

/** The exact cached copy, or — for an unversioned request — one whose `?v=` differs. */
async function cachedAsset(request) {
  const exact = await caches.match(request);
  if (exact) return exact;
  return caches.match(request, { ignoreSearch: true });
}

/** Cache-first: a versioned URL has one body for its whole life. */
async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    await put(request, response);
    return response;
  } catch (error) {
    /* Offline with a cache written before this version: the URL's path is still the same file. */
    const fallback = await caches.match(request, { ignoreSearch: true });
    if (fallback) return fallback;
    throw error;
  }
}

/**
 * Stale-while-revalidate: paint the last good copy now, replace it in the background.
 *
 * Only unversioned assets take this path; a versioned one can never change under its URL. The
 * request is not awaited before the response goes out, but `waitUntil` keeps the worker alive long
 * enough for the cache write to land.
 */
async function staleWhileRevalidate(event, request) {
  const cached = await cachedAsset(request);
  const refresh = fetch(request)
    .then(async (response) => {
      await put(request, response);
      return response;
    })
    .catch(() => null);

  if (cached) {
    event.waitUntil(refresh.then(() => {}));
    return cached;
  }

  const fetched = await refresh;
  return fetched ?? Response.error();
}

/** Network-first for a page load, with the precached `/` as the offline answer. */
async function navigation(event, request) {
  try {
    const response = await fetch(request);
    if (cacheable(response)) {
      const copy = response.clone();
      /* Cache by path, never by the full URL: an old `?c=<code>` invite link must not write the
         group code (the key) into Cache Storage as a cache key. */
      const key = new URL(request.url);
      key.search = '';
      key.hash = '';
      event.waitUntil(
        caches
          .open(VERSION)
          .then((cache) => cache.put(key.toString(), copy))
          .catch(() => {})
      );
    }
    return response;
  } catch {
    const key = new URL(request.url);
    key.search = '';
    key.hash = '';
    const cached =
      (await caches.match(key.toString())) ??
      (await caches.match(request)) ??
      (await caches.match('/'));
    return cached ?? Response.error();
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== ORIGIN) return;
  if (isApi(url)) return;
  if ((request.headers.get('upgrade') ?? '').toLowerCase() === 'websocket') return;
  /* The worker script itself must always come from the network, or a deploy could never land. */
  if (url.pathname === '/sw.js') return;

  if (request.mode === 'navigate') {
    event.respondWith(navigation(event, request));
    return;
  }

  if (isVersioned(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  event.respondWith(staleWhileRevalidate(event, request));
});
