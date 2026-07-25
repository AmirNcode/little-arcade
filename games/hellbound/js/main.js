/* HELLBOUND — main.js
 * Bootstrap: build the art, wire input (pointer lock + keyboard, with a touch
 * fallback), and run the fixed-timestep loop. Loads last.
 * Attaches to window.HELL.Main.
 */
(function () {
  "use strict";
  var HELL = window.HELL;
  var cfg = HELL.cfg;

  var view = document.getElementById("view");
  var keys = Object.create(null);
  var mouseDX = 0;
  var firing = false;
  var locked = false;
  var touch = { active: false, id: -1, dx: 0, dy: 0, lookId: -1, lastX: 0 };

  // ---------------------------------------------------------------- input
  function onKey(e, down) {
    var k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    keys[k] = down;
    if (down) {
      if (k === "Escape") {
        if (HELL.Game.getState() === "playing") HELL.Game.togglePause();
      } else if (k === "Enter") {
        var st = HELL.Game.getState();
        if (st === "menu" || st === "dead") {
          HELL.Game.start();
          requestLock();
        }
      } else if (k === "p") {
        HELL.Game.togglePause();
      }
    }
    // stop the page scrolling / browser find bar
    if (
      ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " ", "w", "a", "s", "d"].indexOf(
        k
      ) >= 0
    )
      e.preventDefault();
  }

  function readInput() {
    var fwd = 0,
      strafe = 0,
      turn = 0;
    if (keys["w"] || keys["ArrowUp"]) fwd += 1;
    if (keys["s"] || keys["ArrowDown"]) fwd -= 1;
    if (keys["a"]) strafe -= 1;
    if (keys["d"]) strafe += 1;
    if (keys["ArrowLeft"]) turn -= cfg.turnSpeed * (1 / 60);
    if (keys["ArrowRight"]) turn += cfg.turnSpeed * (1 / 60);
    // mouse look accumulated since last frame
    turn += mouseDX * cfg.mouseSens;
    mouseDX = 0;

    if (touch.active) {
      fwd += touch.dy;
      strafe += touch.dx;
    }

    return {
      fwd: Math.max(-1, Math.min(1, fwd)),
      strafe: Math.max(-1, Math.min(1, strafe)),
      turn: turn,
      run: !!(keys["Shift"] || keys["shift"]),
      fire: firing || !!keys[" "],
    };
  }

  function requestLock() {
    try {
      if (view.requestPointerLock && !isTouch()) view.requestPointerLock();
    } catch (e) {}
  }
  function isTouch() {
    return window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  }

  function wireInput() {
    window.addEventListener("keydown", function (e) {
      onKey(e, true);
    });
    window.addEventListener("keyup", function (e) {
      onKey(e, false);
    });
    window.addEventListener("blur", function () {
      keys = Object.create(null);
      firing = false;
      if (HELL.Game.getState() === "playing") HELL.Game.togglePause();
    });

    view.addEventListener("mousedown", function (e) {
      if (e.button !== 0) return;
      unlockAudio();
      var st = HELL.Game.getState();
      if (st === "playing" && !locked) {
        requestLock();
        return;
      }
      if (st === "playing") firing = true;
    });
    window.addEventListener("mouseup", function () {
      firing = false;
    });
    document.addEventListener("mousemove", function (e) {
      // Works locked (ideal) and unlocked — some embeds refuse pointer lock,
      // and mouse-look should still function there.
      if (locked || HELL.Game.getState() === "playing")
        mouseDX += e.movementX || 0;
    });

    document.addEventListener("pointerlockchange", function () {
      locked = document.pointerLockElement === view;
      if (!locked && HELL.Game.getState() === "playing") HELL.Game.togglePause();
    });

    // ---- touch fallback
    if (isTouch()) {
      var tc = document.getElementById("touch");
      if (tc) tc.classList.remove("hidden");
      var stick = document.getElementById("tStick");
      var knob = stick ? stick.querySelector("i") : null;
      var fireBtn = document.getElementById("tFire");

      if (stick)
        stick.addEventListener("touchstart", function (e) {
          touch.active = true;
          touch.id = e.changedTouches[0].identifier;
          e.preventDefault();
        }, { passive: false });

      window.addEventListener("touchmove", function (e) {
        for (var i = 0; i < e.changedTouches.length; i++) {
          var t = e.changedTouches[i];
          if (touch.active && t.identifier === touch.id && stick) {
            var r = stick.getBoundingClientRect();
            var cx = r.left + r.width / 2,
              cy = r.top + r.height / 2;
            var dx = (t.clientX - cx) / (r.width / 2);
            var dy = (t.clientY - cy) / (r.height / 2);
            var m = Math.hypot(dx, dy) || 1;
            if (m > 1) {
              dx /= m;
              dy /= m;
            }
            touch.dx = dx;
            touch.dy = -dy;
            if (knob)
              knob.style.transform =
                "translate(" + dx * 26 + "px," + dy * 26 + "px)";
          } else if (t.clientX > window.innerWidth * 0.45) {
            if (touch.lookId === -1) {
              touch.lookId = t.identifier;
              touch.lastX = t.clientX;
            } else if (t.identifier === touch.lookId) {
              mouseDX += (t.clientX - touch.lastX) * 1.6;
              touch.lastX = t.clientX;
            }
          }
        }
      }, { passive: false });

      window.addEventListener("touchend", function (e) {
        for (var i = 0; i < e.changedTouches.length; i++) {
          var t = e.changedTouches[i];
          if (t.identifier === touch.id) {
            touch.active = false;
            touch.dx = touch.dy = 0;
            touch.id = -1;
            if (knob) knob.style.transform = "";
          }
          if (t.identifier === touch.lookId) touch.lookId = -1;
        }
      });

      if (fireBtn) {
        fireBtn.addEventListener("touchstart", function (e) {
          unlockAudio();
          firing = true;
          e.preventDefault();
        }, { passive: false });
        fireBtn.addEventListener("touchend", function () {
          firing = false;
        });
      }
    }

    // the arcade shell can push a mute change down to us
    window.addEventListener("message", function (e) {
      if (!e.data || e.data.type !== "arcade:mute") return;
      if (HELL.Sound && HELL.Sound.setMuted) HELL.Sound.setMuted(!!e.data.muted);
    });
  }

  function unlockAudio() {
    if (HELL.Sound && HELL.Sound.unlock) HELL.Sound.unlock();
  }

  // ----------------------------------------------------------------- loop
  var STEP = 1 / 60,
    acc = 0,
    last = 0;

  function frame(now) {
    if (!last) last = now;
    var dt = (now - last) / 1000;
    last = now;
    if (dt > 0.25) dt = 0.25;

    acc += dt;
    var guard = 0;
    while (acc >= STEP && guard++ < 5) {
      HELL.Game.step(STEP, readInput());
      acc -= STEP;
    }
    HELL.Game.render();
    requestAnimationFrame(frame);
  }

  // ----------------------------------------------------------------- boot
  function boot() {
    // build all procedural art up front (synchronous, ~tens of ms)
    try {
      if (HELL.ArtTex && HELL.ArtTex.init) HELL.ArtTex.init();
    } catch (e) {
      console.error("texture build failed", e);
    }
    try {
      if (HELL.ArtSprites && HELL.ArtSprites.init) HELL.ArtSprites.init();
    } catch (e) {
      console.error("sprite build failed", e);
    }
    if (HELL.Sound && HELL.Sound.init) HELL.Sound.init();

    HELL.Raycast.init(view);
    HELL.HUD.init();
    HELL.Game.init();

    wireInput();

    window.addEventListener("resize", function () {
      HELL.Raycast.resize();
    });
    window.addEventListener("orientationchange", function () {
      setTimeout(function () {
        HELL.Raycast.resize();
      }, 120);
    });
    document.addEventListener("visibilitychange", function () {
      if (document.hidden && HELL.Game.getState() === "playing")
        HELL.Game.togglePause();
    });
    window.addEventListener("pointerdown", unlockAudio, { once: true });

    requestAnimationFrame(frame);
  }

  HELL.Main = { requestLock: requestLock };

  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
