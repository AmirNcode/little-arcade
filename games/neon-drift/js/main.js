/* NEON DRIFT — main.js
 * Bootstrap + the render loop. Sizes the layered canvases, runs a fixed-timestep
 * simulation, applies screen shake to the foreground layers, wires input, and
 * registers the service worker + iOS home-screen icon. Loads last.
 */
(function () {
  "use strict";
  var NEON = window.NEON;

  var bgc = document.getElementById("bg");
  var gc = document.getElementById("game");
  var fc = document.getElementById("fx");
  var gctx = gc.getContext("2d");
  var fctx = fc.getContext("2d");
  var surface = document.getElementById("surface");
  var dpr = 1;

  function sizeAll() {
    var w = window.innerWidth;
    var h = window.innerHeight;
    dpr = Math.min(NEON.tune.dprCap, window.devicePixelRatio || 1);
    NEON.view = { w: w, h: h, dpr: dpr };
    // #game and #fx sized here; #bg is owned by Background.resize
    gc.width = Math.round(w * dpr);
    gc.height = Math.round(h * dpr);
    fc.width = Math.round(w * dpr);
    fc.height = Math.round(h * dpr);
    if (NEON.Background && NEON.Background.resize)
      NEON.Background.resize(w, h, dpr);
    if (NEON.Game && NEON.Game.resize) NEON.Game.resize(NEON.view);
  }

  var lastState = null;
  function syncSurface() {
    var s = NEON.Game.getState();
    if (s !== lastState) {
      lastState = s;
      surface.classList.toggle("live", s === "playing");
      document.body.classList.toggle("state-playing", s === "playing");
    }
  }

  // discrete keyboard actions (desktop convenience)
  function handleActions() {
    var s = NEON.Game.getState();
    if (NEON.input.takeAction("pause") && s === "playing")
      NEON.Game.togglePause();
    if (NEON.input.takeAction("overdrive") && s === "playing")
      NEON.Game.triggerOverdrive();
    if (NEON.input.takeAction("confirm") && s !== "playing") NEON.Game.start();
  }

  var STEP = 1 / 120,
    MAXSTEPS = 5,
    acc = 0,
    last = 0;

  function frame(now) {
    if (!last) last = now;
    var dt = (now - last) / 1000;
    last = now;
    if (dt > 0.25) dt = 0.25; // clamp huge gaps (tab was backgrounded)

    acc += dt;
    var steps = 0;
    while (acc >= STEP && steps < MAXSTEPS) {
      NEON.Game.step(STEP);
      acc -= STEP;
      steps++;
    }
    if (steps >= MAXSTEPS) acc = 0; // avoid spiral of death

    var v = NEON.view;

    // background owns its own canvas + transform
    if (NEON.Background) {
      NEON.Background.update(dt, NEON.Game.bgState());
      NEON.Background.render();
    }

    // screen shake applied uniformly to the foreground layers
    var sh = NEON.Game.getShake();
    var sx = 0,
      sy = 0;
    if (sh > 0.25) {
      sx = (Math.random() * 2 - 1) * sh;
      sy = (Math.random() * 2 - 1) * sh;
    }
    gctx.setTransform(1, 0, 0, 1, 0, 0);
    gctx.clearRect(0, 0, gc.width, gc.height);
    fctx.setTransform(1, 0, 0, 1, 0, 0);
    fctx.clearRect(0, 0, fc.width, fc.height);
    gctx.setTransform(dpr, 0, 0, dpr, sx * dpr, sy * dpr);
    fctx.setTransform(dpr, 0, 0, dpr, sx * dpr, sy * dpr);
    NEON.Game.render(gctx, fctx, v);

    handleActions();
    syncSurface();
    requestAnimationFrame(frame);
  }

  function boot() {
    if (NEON.UI) NEON.UI.init();
    if (NEON.Sound && NEON.Sound.init) NEON.Sound.init();
    if (NEON.Background && NEON.Background.init) NEON.Background.init(bgc);

    sizeAll();

    NEON.input.attach(surface);
    NEON.input.onFirstGesture(function () {
      if (NEON.Sound && NEON.Sound.unlock) NEON.Sound.unlock();
    });

    NEON.Game.init(NEON.view);

    window.addEventListener("resize", sizeAll);
    window.addEventListener("orientationchange", function () {
      setTimeout(sizeAll, 120);
    });
    document.addEventListener("visibilitychange", function () {
      NEON.Game.setHidden(document.hidden);
    });

    requestAnimationFrame(frame);
    registerSW();
    appleTouchIcon();
  }

  // ---- PWA service worker (skipped on file://; never breaks the page) ----
  function registerSW() {
    try {
      // inside the arcade shell the root service worker handles caching
      if (window.top !== window.self) return;
      if ("serviceWorker" in navigator && location.protocol !== "file:") {
        navigator.serviceWorker.register("sw.js").catch(function () {});
      }
    } catch (e) {}
  }

  // iOS home-screen icon: iOS ignores SVG apple-touch-icons, so draw a 180x180
  // PNG at runtime and inject it (wins over the SVG <link> in <head>).
  function appleTouchIcon() {
    try {
      var S = 180,
        c = document.createElement("canvas");
      c.width = c.height = S;
      var x = c.getContext("2d");
      if (!x) return;
      var bg = x.createLinearGradient(0, 0, 0, S);
      bg.addColorStop(0, "#0a0420");
      bg.addColorStop(1, "#1b0a3e");
      x.fillStyle = bg;
      x.fillRect(0, 0, S, S);
      x.save();
      x.shadowColor = "#ff2e97";
      x.shadowBlur = 26;
      x.fillStyle = "#ff2e97";
      x.beginPath();
      x.moveTo(84, 96);
      x.lineTo(96, 96);
      x.lineTo(90, 152);
      x.closePath();
      x.fill();
      x.restore();
      x.save();
      x.shadowColor = "#00e5ff";
      x.shadowBlur = 22;
      x.fillStyle = "#00e5ff";
      x.beginPath();
      x.moveTo(90, 42);
      x.lineTo(128, 118);
      x.lineTo(90, 100);
      x.lineTo(52, 118);
      x.closePath();
      x.fill();
      x.restore();
      var l = document.createElement("link");
      l.rel = "apple-touch-icon";
      l.href = c.toDataURL("image/png");
      document.head.appendChild(l);
    } catch (e) {
      /* never break the page */
    }
  }

  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
