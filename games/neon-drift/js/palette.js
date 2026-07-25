/* NEON DRIFT — palette.js
 * Shared colors + gameplay tunables. Every module reads from here.
 * Attaches to window.NEON.palette and window.NEON.tune.
 * No dependencies. Loads first.
 */
(function () {
  "use strict";
  var NEON = (window.NEON = window.NEON || {});

  NEON.palette = {
    // background
    bgTop: "#0a0420",
    bgBot: "#1b0a3e",
    // synthwave grid + sun
    grid: "#ff2e97",
    gridFar: "#00e5ff",
    sun1: "#ff2e97",
    sun2: "#ffd166",
    horizon: "#ff2e97",
    // player
    player: "#00e5ff",
    playerCore: "#eafcff",
    trail: "#00e5ff",
    // obstacles
    obstacle: "#ff2e97",
    obstacleAlt: "#b026ff",
    danger: "#ff4d4d",
    // meters + states
    flow: "#39ff14",
    overdrive: "#ffe66d",
    shield: "#00e5ff",
    // ui text
    text: "#eafcff",
    dim: "#8a7bc8",
    ok: "#39ff14",
  };

  NEON.tune = {
    // rendering / perf
    dprCap: 2,
    targetFps: 60,
    maxParticles: 260,

    // world scroll speed (logical px / second) and how fast it ramps
    startSpeed: 270,
    maxSpeed: 900,
    speedRamp: 7, // px/s added per second survived

    // player craft
    playerEase: 0.22, // 0..1 lerp toward pointer per 60fps-frame-equivalent
    playerRadius: 13, // visual radius
    coreRadius: 8, // lethal hitbox radius (forgiving)
    playerY: 0.78, // fraction of screen height where craft rides

    // graze + scoring
    grazeRadius: 34, // distance for a "graze" (beyond collision)
    grazeScore: 12,
    grazeFlow: 0.09, // Flow meter charge per graze (0..1)
    multiPerGraze: 0.15,
    multiMax: 9,
    multiDecay: 0.35, // multiplier bleeds back toward 1 per second when not grazing
    distanceScore: 0.06, // score per logical px travelled (before multiplier)

    // overdrive
    overdriveTime: 3.0, // seconds
    overdriveScale: 0.45, // timeScale during overdrive (slow-mo)
    overdriveScoreMult: 2,

    // obstacle spawning
    spawnEvery: 0.95, // seconds between spawns at start
    spawnMin: 0.34, // floor as speed increases
    gapMin: 130, // corridor gap width (logical px) at hardest
    gapMax: 240, // gap width when easy
    wallThMin: 26, // obstacle thickness min
    wallThMax: 64, // obstacle thickness max

    // pause / resume
    resumeCountdown: 0, // seconds; 0 = instant resume when re-touching
  };
})();
