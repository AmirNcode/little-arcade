/* NEON DRIFT — service worker
 * Offline app-shell cache. Fails safe: never throws, never breaks the page.
 * Registration lives in main.js (feature-detected, skipped on file://).
 */
'use strict';

var CACHE = 'neon-drift-v1';

var SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-maskable.svg',
  './js/palette.js',
  './js/input.js',
  './js/audio.js',
  './js/background.js',
  './js/entities.js',
  './js/ui.js',
  './js/game.js',
  './js/main.js'
];

// --- install: precache the shell, then take over ASAP ------------------------
self.addEventListener('install', function (event) {
  event.waitUntil((async function () {
    try {
      var cache = await caches.open(CACHE);
      // Add each entry independently with {cache:'reload'} so a single 404
      // (or an optional file that isn't present) can't abort the whole install.
      await Promise.all(SHELL.map(async function (url) {
        try {
          await cache.add(new Request(url, { cache: 'reload' }));
        } catch (err) {
          /* ignore individual precache failures */
        }
      }));
    } catch (err) {
      /* Cache Storage unavailable — install anyway, run as a normal page */
    }
    try { await self.skipWaiting(); } catch (err) {}
  })());
});

// --- activate: drop stale caches, claim open clients -------------------------
self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    try {
      var keys = await caches.keys();
      await Promise.all(keys.map(function (key) {
        return key === CACHE ? Promise.resolve() : caches.delete(key);
      }));
    } catch (err) {}
    try { await self.clients.claim(); } catch (err) {}
  })());
});

// --- fetch: same-origin GET only, cache-first + background revalidate --------
self.addEventListener('fetch', function (event) {
  var req = event.request;

  // Let non-GET requests pass straight through to the network.
  if (!req || req.method !== 'GET') return;

  var url;
  try {
    url = new URL(req.url);
  } catch (err) {
    return; // unparseable — don't touch it
  }

  // Only handle our own origin; everything cross-origin passes through.
  if (url.origin !== self.location.origin) return;

  event.respondWith((async function () {
    var cache = null;
    try { cache = await caches.open(CACHE); } catch (err) { cache = null; }

    // 1) Cache-first.
    if (cache) {
      var cached = null;
      try { cached = await cache.match(req); } catch (err) { cached = null; }
      if (cached) {
        revalidate(req, cache); // freshen in the background
        return cached;
      }
    }

    // 2) Fall back to the network; stash a copy on success.
    try {
      var res = await fetch(req);
      if (cache && res && res.ok && !res.redirected) {
        try { await cache.put(req, res.clone()); } catch (err) {}
      }
      return res;
    } catch (err) {
      // 3) Offline and uncached — serve the app shell for navigations.
      if (cache) {
        try {
          var again = await cache.match(req);
          if (again) return again;
        } catch (e2) {}
        if (req.mode === 'navigate') {
          try {
            var shell = await cache.match('./index.html');
            if (shell) return shell;
          } catch (e3) {}
        }
      }
      return Response.error();
    }
  })());
});

// Fire-and-forget network refresh so cached responses don't go stale forever.
function revalidate(req, cache) {
  try {
    fetch(req).then(function (res) {
      if (res && res.ok && !res.redirected) {
        cache.put(req, res.clone()).catch(function () {});
      }
    }).catch(function () {});
  } catch (err) {}
}
