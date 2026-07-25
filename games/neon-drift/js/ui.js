/* NEON DRIFT — ui.js
 * DOM controller for HUD + menus. Caches elements, wires buttons to NEON.Game
 * (looked up lazily so load order is safe), and throttles HUD writes so we only
 * touch the DOM when a value actually changes. Attaches to window.NEON.UI.
 */
(function () {
  "use strict";
  var NEON = (window.NEON = window.NEON || {});

  var el = {};
  function $(id) {
    return document.getElementById(id);
  }
  function G() {
    return NEON.Game;
  }
  function snd(n) {
    if (NEON.Sound && NEON.Sound.play) NEON.Sound.play(n);
  }

  // cache of last HUD values to avoid needless DOM writes
  var last = { score: -1, best: -1, mult: -1, flow: -1, od: null, ready: null };
  var overShownAt = 0;

  function show(node) {
    if (node) node.classList.remove("hidden");
  }
  function hide(node) {
    if (node) node.classList.add("hidden");
  }

  function bindTap(node, fn) {
    if (!node) return;
    // pointerup avoids the 300ms delay and double-fire; guard to the element
    node.addEventListener("pointerup", function (e) {
      e.preventDefault();
      e.stopPropagation();
      fn(e);
    });
  }

  function init() {
    [
      "score", "best", "mult", "flowwrap", "flowfill", "odBtn", "pauseBtn",
      "softpause", "menu", "menuBest", "startBtn", "soundToggle", "autoToggle",
      "over", "verdict", "newBestBadge", "overScore", "overBest", "overGrazes",
      "againBtn", "overMenuBtn", "paused", "resumeBtn", "pauseMenuBtn",
      "soundToggle2", "autoToggle2",
    ].forEach(function (id) {
      el[id] = $(id);
    });

    // primary flow
    bindTap(el.startBtn, function () { snd("ui"); G().start(); });
    bindTap(el.againBtn, function () { snd("ui"); G().start(); });
    bindTap(el.overMenuBtn, function () { snd("ui"); toMenu(); });
    bindTap(el.pauseMenuBtn, function () { snd("ui"); toMenu(); });
    bindTap(el.resumeBtn, function () { snd("ui"); G().togglePause(); });
    bindTap(el.pauseBtn, function () { G().togglePause(); });
    bindTap(el.odBtn, function () { G().triggerOverdrive(); });

    // tap empty menu / over backdrop as a shortcut
    tapBackdrop(el.menu, function () { G().start(); });
    tapBackdrop(el.over, function () {
      if (Date.now() - overShownAt > 650) G().start();
    });

    // settings toggles (two copies: menu + paused)
    bindTap(el.soundToggle, toggleSound);
    bindTap(el.soundToggle2, toggleSound);
    bindTap(el.autoToggle, toggleAuto);
    bindTap(el.autoToggle2, toggleAuto);

    reflectSettings();
  }

  function tapBackdrop(screen, fn) {
    if (!screen) return;
    screen.addEventListener("pointerup", function (e) {
      if (e.target === screen || e.target.classList.contains("reveal"))
        fn(e);
    });
  }

  function toMenu() {
    hide(el.over);
    hide(el.paused);
    hide(el.softpause);
    if (G()) el.menuBest.textContent = fmt(bestVal());
    show(el.menu);
  }

  function bestVal() {
    try {
      return parseInt(localStorage.getItem("neon.best") || "0", 10) || 0;
    } catch (e) {
      return 0;
    }
  }

  // ---- settings ----
  function isMuted() {
    return NEON.Sound && NEON.Sound.isMuted ? NEON.Sound.isMuted() : true;
  }
  function toggleSound() {
    if (!NEON.Sound || !NEON.Sound.setMuted) return;
    NEON.Sound.unlock && NEON.Sound.unlock();
    NEON.Sound.setMuted(!isMuted());
    reflectSettings();
    snd("ui");
  }
  function toggleAuto() {
    if (!G()) return;
    G().setAutoOverdrive(!G().getAutoOverdrive());
    reflectSettings();
    snd("ui");
  }
  function reflectSettings() {
    var soundOn = !isMuted();
    [el.soundToggle, el.soundToggle2].forEach(function (t) {
      if (t) t.classList.toggle("on", soundOn);
    });
    var auto = G() ? G().getAutoOverdrive() : true;
    [el.autoToggle, el.autoToggle2].forEach(function (t) {
      if (t) t.classList.toggle("on", auto);
    });
    // hide manual OD button when auto is handling it
    if (el.odBtn) el.odBtn.style.display = auto ? "none" : "";
  }

  // ---- screens driven by Game ----
  function showMenu(best) {
    if (el.menuBest) el.menuBest.textContent = fmt(best);
    hide(el.over);
    hide(el.paused);
    hide(el.softpause);
    show(el.menu);
    reflectSettings();
  }
  function hideOverlays() {
    hide(el.menu);
    hide(el.over);
    hide(el.paused);
  }
  function showGameOver(s) {
    hide(el.softpause);
    if (el.overScore) el.overScore.textContent = fmt(s.score);
    if (el.overBest) el.overBest.textContent = fmt(s.best);
    if (el.overGrazes) el.overGrazes.textContent = fmt(s.grazes);
    if (el.verdict) el.verdict.textContent = s.newBest ? "New Record" : "Signal Lost";
    if (el.newBestBadge)
      el.newBestBadge.classList.toggle("hidden", !s.newBest);
    overShownAt = Date.now();
    show(el.over);
  }
  function setHardPause(on) {
    if (on) {
      hide(el.softpause);
      reflectSettings();
      show(el.paused);
    } else {
      hide(el.paused);
    }
  }
  function setPhase(phase) {
    // 'fly' | 'soft' | 'hard'
    if (phase === "soft") show(el.softpause);
    else hide(el.softpause);
  }

  function fmt(n) {
    n = Math.floor(n || 0);
    return n >= 1000 ? n.toLocaleString("en-US") : String(n);
  }

  function updateHUD(s) {
    if (s.score !== last.score) {
      last.score = s.score;
      if (el.score) el.score.textContent = fmt(s.score);
    }
    if (s.best !== last.best) {
      last.best = s.best;
      if (el.best) el.best.textContent = fmt(s.best);
    }
    // multiplier
    var m = s.mult;
    if (Math.abs(m - last.mult) > 0.05) {
      var rising = m > last.mult + 0.001;
      last.mult = m;
      if (el.mult) {
        el.mult.textContent = "x" + m.toFixed(1);
        el.mult.classList.toggle("show", m > 1.05);
        if (rising && m > 1.05) {
          el.mult.classList.add("pop");
          setTimeout(function () {
            el.mult && el.mult.classList.remove("pop");
          }, 120);
        }
      }
    }
    // flow meter
    var f = Math.round(s.flow * 100);
    if (f !== last.flow) {
      last.flow = f;
      if (el.flowfill) el.flowfill.style.width = f + "%";
    }
    var full = s.flow >= 0.999;
    if (full !== last.od) {
      last.od = full;
      if (el.flowwrap) el.flowwrap.classList.toggle("full", full);
    }
    var ready = full && !s.overdrive;
    if (ready !== last.ready) {
      last.ready = ready;
      if (el.odBtn) el.odBtn.classList.toggle("ready", ready);
    }
  }

  NEON.UI = {
    init: init,
    showMenu: showMenu,
    hideOverlays: hideOverlays,
    showGameOver: showGameOver,
    setHardPause: setHardPause,
    setPhase: setPhase,
    updateHUD: updateHUD,
    reflectSettings: reflectSettings,
  };
})();
