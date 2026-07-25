/* MY LITTLE ARCADE — service worker
 * Cache-first app shell so the whole arcade (and every cabinet in it) works
 * offline. Entries are precached individually, so one missing file can never
 * abort the install.
 */
"use strict";

var CACHE = "arcade-v1";

var SHELL = [
  "./",
  "./index.html",
  "./arcade.css",
  "./arcade.js",
  "./font.css",
  "./manifest.webmanifest",
  "./icons/icon.svg",
  "./icons/icon-maskable.svg",
  // --- NEON DRIFT
  "./games/neon-drift/index.html",
  "./games/neon-drift/styles.css",
  "./games/neon-drift/js/palette.js",
  "./games/neon-drift/js/input.js",
  "./games/neon-drift/js/audio.js",
  "./games/neon-drift/js/background.js",
  "./games/neon-drift/js/entities.js",
  "./games/neon-drift/js/ui.js",
  "./games/neon-drift/js/game.js",
  "./games/neon-drift/js/main.js",
  // --- HELLBOUND
  "./games/hellbound/index.html",
  "./games/hellbound/styles.css",
  "./games/hellbound/js/config.js",
  "./games/hellbound/js/art-tex.js",
  "./games/hellbound/js/art-sprites.js",
  "./games/hellbound/js/audio.js",
  "./games/hellbound/js/level.js",
  "./games/hellbound/js/raycast.js",
  "./games/hellbound/js/entities.js",
  "./games/hellbound/js/hud.js",
  "./games/hellbound/js/game.js",
  "./games/hellbound/js/main.js",
  // --- DRAGON FURY
  "./games/dragon-fury/index.html",
  "./games/dragon-fury/styles.css",
  "./games/dragon-fury/js/config.js",
  "./games/dragon-fury/js/art.js",
  "./games/dragon-fury/js/stage.js",
  "./games/dragon-fury/js/audio.js",
  "./games/dragon-fury/js/fighter.js",
  "./games/dragon-fury/js/ai.js",
  "./games/dragon-fury/js/game.js",
  "./games/dragon-fury/js/hud.js",
  "./games/dragon-fury/js/main.js",
];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches
      .open(CACHE)
      .then(function (cache) {
        // one at a time: a single 404 must not fail the whole install
        return Promise.all(
          SHELL.map(function (url) {
            return cache
              .add(new Request(url, { cache: "reload" }))
              .catch(function () {});
          })
        );
      })
      .then(function () {
        return self.skipWaiting();
      })
      .catch(function () {})
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches
      .keys()
      .then(function (keys) {
        return Promise.all(
          keys.map(function (k) {
            return k === CACHE ? null : caches.delete(k);
          })
        );
      })
      .then(function () {
        return self.clients.claim();
      })
      .catch(function () {})
  );
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url;
  try {
    url = new URL(req.url);
  } catch (err) {
    return;
  }
  if (url.origin !== self.location.origin) return;

  e.respondWith(
    caches
      .match(req)
      .then(function (hit) {
        if (hit) return hit;
        return fetch(req)
          .then(function (res) {
            if (res && res.status === 200 && res.type === "basic") {
              var copy = res.clone();
              caches
                .open(CACHE)
                .then(function (c) {
                  c.put(req, copy);
                })
                .catch(function () {});
            }
            return res;
          })
          .catch(function () {
            // offline navigation falls back to the arcade home page
            if (req.mode === "navigate") return caches.match("./index.html");
            return new Response("", { status: 504, statusText: "offline" });
          });
      })
      .catch(function () {
        return fetch(req);
      })
  );
});
