/* DRAGON FURY — main.js
 * Bootstrap, input and the fixed 60Hz loop.
 *
 * A D  walk        W jump        S crouch      (hold away to block)
 * P    punch       K kick        O fireball    L spin
 * P+K  throw       O+L super     ESC pause
 *
 * Paired inputs need a 2-frame grace window: pressing P alone waits ~33ms to
 * see whether K joins it, so a throw doesn't come out as a stray jab.
 * Attaches to window.INK.Main.
 */
(function () {
  "use strict";
  var INK = window.INK;

  var view = document.getElementById("view");
  var ctx = view.getContext("2d", { alpha: false });
  var held = Object.create(null);
  var buf = Object.create(null); // key -> frames remaining in the input buffer
  var pending = null; // { key, wait } waiting on a partner
  var paused = false;
  var BUFFER = 5,
    PAIR_WAIT = 2;

  var PAIRS = { p: "k", k: "p", o: "l", l: "o" };

  function press(k) {
    buf[k] = BUFFER;
  }

  function onKeyDown(e) {
    if (e.repeat) return;
    var k = e.key.length === 1 ? e.key.toLowerCase() : e.key;

    // menus own the keyboard while they're up
    if (INK.HUD && INK.HUD.menuKey && INK.Game.getState() === "menu") {
      if (INK.HUD.menuKey(k)) {
        e.preventDefault();
        return;
      }
    }
    if (INK.Game.getState() === "select") {
      if (INK.HUD.menuKey(k)) {
        e.preventDefault();
        return;
      }
    }

    if (k === "Escape") {
      togglePause();
      e.preventDefault();
      return;
    }
    if (k === "Enter" && INK.HUD && INK.HUD.menuKey(k)) {
      e.preventDefault();
      return;
    }

    held[k] = true;
    if ("pokl".indexOf(k) >= 0) press(k);
    if ("awsdpokl".indexOf(k) >= 0 || k === " ") e.preventDefault();
  }

  function onKeyUp(e) {
    var k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    held[k] = false;
  }

  /* Turn raw keys into an intent the fighter understands. Directions are
     relative to facing so the AI and the player speak the same language. */
  function readCommand(self) {
    var cmd = {
      fwd: false, back: false, up: false, down: false,
      punch: false, kick: false, sp1: false, sp2: false,
      throw: false, super: false,
    };
    if (!self || paused) return cmd;

    var right = !!held["d"],
      left = !!held["a"];
    var facingRight = self.facing > 0;
    cmd.fwd = facingRight ? right : left;
    cmd.back = facingRight ? left : right;
    cmd.up = !!held["w"];
    cmd.down = !!held["s"];

    // decay the buffer
    for (var k in buf) if (buf[k] > 0) buf[k]--;

    // resolve paired inputs first
    function pair(a, b) {
      return buf[a] > 0 && buf[b] > 0;
    }
    if (pair("p", "k")) {
      buf.p = buf.k = 0;
      pending = null;
      cmd.throw = true;
      return cmd;
    }
    if (pair("o", "l")) {
      buf.o = buf.l = 0;
      pending = null;
      cmd.super = true;
      return cmd;
    }

    // a lone attack button waits a couple of frames for its partner
    if (pending) {
      pending.wait--;
      if (buf[PAIRS[pending.key]] > 0) {
        pending = null; // the pair branch above will catch it next frame
      } else if (pending.wait <= 0) {
        fire(cmd, pending.key);
        buf[pending.key] = 0;
        pending = null;
      }
      return cmd;
    }
    var keys = ["p", "k", "o", "l"];
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      if (buf[key] === BUFFER - 1) {
        // freshly pressed — hold it briefly in case its partner is coming
        pending = { key: key, wait: PAIR_WAIT };
        return cmd;
      }
    }
    return cmd;
  }

  function fire(cmd, key) {
    if (key === "p") cmd.punch = true;
    else if (key === "k") cmd.kick = true;
    else if (key === "o") cmd.sp1 = true;
    else if (key === "l") cmd.sp2 = true;
  }

  function togglePause() {
    var st = INK.Game.getState();
    if (st === "menu" || st === "select") return;
    paused = !paused;
    if (paused) INK.HUD.showPause();
    else INK.HUD.hidePause();
  }

  // ------------------------------------------------------------------ loop
  var STEP = 1000 / 60,
    acc = 0,
    last = 0;

  function frame(now) {
    if (!last) last = now;
    var dt = now - last;
    last = now;
    if (dt > 250) dt = 250;
    acc += dt;

    var guard = 0;
    while (acc >= STEP && guard++ < 5) {
      if (!paused) {
        var cmd = readCommand(INK.Game.data.p1);
        INK.Game.step(cmd);
      }
      acc -= STEP;
    }

    INK.Game.render(ctx, view.width / dpr(), view.height / dpr());
    requestAnimationFrame(frame);
  }

  function dpr() {
    return Math.min(2, window.devicePixelRatio || 1);
  }

  function resize() {
    var w = view.clientWidth || window.innerWidth;
    var h = view.clientHeight || window.innerHeight;
    var d = dpr();
    view.width = Math.round(w * d);
    view.height = Math.round(h * d);
    ctx = view.getContext("2d", { alpha: false });
    ctx.setTransform(d, 0, 0, d, 0, 0);
    if (INK.Stage && INK.Stage.resize) INK.Stage.resize(INK.Game.VIEW_W, INK.Game.VIEW_H);
  }

  // ------------------------------------------------------------------ boot
  function boot() {
    if (INK.Sound && INK.Sound.init) INK.Sound.init();
    if (INK.Stage && INK.Stage.init) {
      try {
        INK.Stage.init(1337);
      } catch (e) {
        console.error("stage init failed", e);
      }
    }
    INK.HUD.init();
    INK.Game.init();
    resize();

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("resize", resize);
    window.addEventListener("orientationchange", function () {
      setTimeout(resize, 120);
    });
    window.addEventListener("blur", function () {
      held = Object.create(null);
      if (INK.Game.getState() === "fight" && !paused) togglePause();
    });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden && INK.Game.getState() === "fight" && !paused) togglePause();
    });
    window.addEventListener(
      "pointerdown",
      function () {
        if (INK.Sound && INK.Sound.unlock) INK.Sound.unlock();
      },
      { once: true }
    );
    window.addEventListener("keydown", function once() {
      if (INK.Sound && INK.Sound.unlock) INK.Sound.unlock();
      window.removeEventListener("keydown", once);
    });

    // the arcade shell can push a mute change down to us
    window.addEventListener("message", function (e) {
      if (!e.data || e.data.type !== "arcade:mute") return;
      if (INK.Sound && INK.Sound.setMuted) INK.Sound.setMuted(!!e.data.muted);
    });

    requestAnimationFrame(frame);
  }

  INK.Main = { togglePause: togglePause, isPaused: function () { return paused; } };

  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
