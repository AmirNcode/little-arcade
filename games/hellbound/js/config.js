/* HELLBOUND — config.js
 * Shared palette, tunables, and the pixel-buffer helpers every module uses.
 * The renderer is a Doom-style raycaster that draws into a low-res RGBA buffer
 * (320px wide) which is then upscaled with nearest-neighbour, so ALL art is
 * raw pixel data rather than canvases.
 * Attaches to window.HELL. Loads first, depends on nothing.
 */
(function () {
  "use strict";
  var HELL = (window.HELL = window.HELL || {});

  // ---------------------------------------------------------------- palette
  // Hell-tech: rust, blood, bone, ember. Kept small and deliberate.
  HELL.pal = {
    blood: [136, 20, 20],
    bloodDark: [72, 10, 12],
    rust: [124, 70, 34],
    rustDark: [62, 34, 18],
    steel: [92, 96, 104],
    steelDark: [44, 48, 56],
    bone: [214, 200, 168],
    boneDark: [140, 126, 100],
    ember: [255, 148, 40],
    emberHot: [255, 226, 128],
    imp: [150, 62, 30],
    impDark: [86, 30, 14],
    green: [110, 190, 70],
    sky: [26, 12, 14],
    floor: [58, 40, 34],
    ceil: [30, 20, 22],
  };

  // ---------------------------------------------------------------- tunables
  HELL.cfg = {
    // renderer
    baseW: 320, // internal buffer width (upscaled to fill screen)
    minH: 170,
    maxH: 260,
    fov: Math.PI / 3, // 60 degrees
    maxDepth: 22, // tiles
    fogStart: 3.0,
    fogEnd: 17, // full darkness distance
    texSize: 64, // all wall textures are 64x64

    // player
    moveSpeed: 3.1, // tiles/sec
    strafeSpeed: 2.7,
    runMult: 1.55,
    turnSpeed: 2.4, // keyboard turn rad/sec
    mouseSens: 0.0022,
    playerRadius: 0.22,
    maxHealth: 100,
    bobFreq: 9.5,
    bobAmp: 2.4,

    // shotgun
    pellets: 8,
    spread: 0.085, // radians
    damage: 13, // per pellet
    range: 14,
    fireDelay: 0.78, // seconds between shots (pump-action)
    kick: 5.5,
    startShells: 40,
    maxShells: 90,

    // demons
    impSpeed: 1.35,
    impHealth: 45,
    impRadius: 0.3,
    impDamage: 11,
    impMeleeDamage: 9,
    impAttackRange: 9,
    impAttackCooldown: 2.1,
    fireballSpeed: 4.2,

    // waves
    waveBase: 3, // demons in wave 1
    waveGrowth: 1.55, // added per wave
    waveMaxAlive: 9,
    breather: 4.0, // seconds between waves
    healthDropChance: 0.28,
    ammoDropChance: 0.42,
  };

  // ------------------------------------------------------- pixel image utils
  /* An "image" here is { w, h, data } where data is a Uint8ClampedArray of
     RGBA (length w*h*4). Alpha 0 means transparent (used by sprites). */
  var px = {
    make: function (w, h) {
      return { w: w, h: h, data: new Uint8ClampedArray(w * h * 4) };
    },
    set: function (img, x, y, r, g, b, a) {
      if (x < 0 || y < 0 || x >= img.w || y >= img.h) return;
      var i = (y * img.w + x) << 2;
      img.data[i] = r;
      img.data[i + 1] = g;
      img.data[i + 2] = b;
      img.data[i + 3] = a === undefined ? 255 : a;
    },
    get: function (img, x, y) {
      var i = (y * img.w + x) << 2;
      var d = img.data;
      return [d[i], d[i + 1], d[i + 2], d[i + 3]];
    },
    fill: function (img, r, g, b, a) {
      for (var y = 0; y < img.h; y++)
        for (var x = 0; x < img.w; x++) px.set(img, x, y, r, g, b, a);
      return img;
    },
    rect: function (img, x0, y0, w, h, r, g, b, a) {
      for (var y = y0; y < y0 + h; y++)
        for (var x = x0; x < x0 + w; x++) px.set(img, x, y, r, g, b, a);
    },
    // filled circle/ellipse, handy for sprite blobs
    ellipse: function (img, cx, cy, rx, ry, r, g, b, a) {
      for (var y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
        for (var x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
          var dx = (x - cx) / rx,
            dy = (y - cy) / ry;
          if (dx * dx + dy * dy <= 1) px.set(img, x, y, r, g, b, a);
        }
      }
    },
    // shade a colour triple by factor f (1 = unchanged)
    shade: function (c, f) {
      return [
        Math.max(0, Math.min(255, c[0] * f)),
        Math.max(0, Math.min(255, c[1] * f)),
        Math.max(0, Math.min(255, c[2] * f)),
      ];
    },
  };
  HELL.px = px;

  // Deterministic RNG so procedural art looks the same every load.
  HELL.rng = function (seed) {
    var s = seed >>> 0 || 1;
    return function () {
      s ^= s << 13;
      s >>>= 0;
      s ^= s >> 17;
      s ^= s << 5;
      s >>>= 0;
      return s / 4294967296;
    };
  };

  HELL.clamp = function (v, a, b) {
    return v < a ? a : v > b ? b : v;
  };
})();
