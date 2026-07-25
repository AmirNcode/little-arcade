/* HELLBOUND — hud.js
 * The status bar and the menus. DOM rather than canvas so the pixel type
 * stays crisp; only the status face is drawn (it's a sprite).
 * Attaches to window.HELL.HUD.
 */
(function () {
  "use strict";
  var HELL = (window.HELL = window.HELL || {});

  var el = {};
  var faceCtx = null,
    faceDrawn = null;
  var last = { health: -1, shells: -1, score: -1, wave: -1, left: -1, banner: null };

  function $(id) {
    return document.getElementById(id);
  }
  function snd(n) {
    if (HELL.Sound && HELL.Sound.play) HELL.Sound.play(n);
  }
  function show(n) {
    if (n) n.classList.remove("hidden");
  }
  function hide(n) {
    if (n) n.classList.add("hidden");
  }
  function tap(node, fn) {
    if (!node) return;
    node.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      fn(e);
    });
  }

  function init() {
    [
      "sAmmo", "sHealth", "sHealthNum", "sWave", "sScore", "sLeft", "sFace", "banner",
      "menu", "menuBest", "startBtn", "over", "overTitle", "overBadge",
      "overScore", "overWave", "overKills", "overBest", "againBtn", "quitBtn",
      "paused", "resumeBtn", "quitBtn2", "cross",
    ].forEach(function (id) {
      el[id] = $(id);
    });

    if (el.sFace) {
      el.sFace.width = 24;
      el.sFace.height = 24;
      faceCtx = el.sFace.getContext("2d");
      faceCtx.imageSmoothingEnabled = false;
    }

    tap(el.startBtn, function () {
      snd("ui");
      HELL.Game.start();
      if (HELL.Main) HELL.Main.requestLock();
    });
    tap(el.againBtn, function () {
      snd("ui");
      HELL.Game.start();
      if (HELL.Main) HELL.Main.requestLock();
    });
    tap(el.resumeBtn, function () {
      snd("ui");
      HELL.Game.togglePause();
      if (HELL.Main) HELL.Main.requestLock();
    });
    tap(el.quitBtn, quit);
    tap(el.quitBtn2, quit);
  }

  /* Ask the arcade shell to take us home; standalone just reloads the menu. */
  function quit() {
    snd("ui");
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: "arcade:home" }, "*");
        return;
      }
    } catch (e) {}
    location.reload();
  }

  // ------------------------------------------------------------------ face
  function faceFor(health, dead) {
    var A = HELL.ArtSprites;
    if (!A || !A.face) return null;
    if (dead) return A.face.dead;
    if (health > 66) return A.face.ok;
    if (health > 33) return A.face.hurt;
    return A.face.bad;
  }

  function drawFace(img) {
    if (!faceCtx || !img || faceDrawn === img) return;
    faceDrawn = img;
    var id = faceCtx.createImageData(img.w, img.h);
    id.data.set(img.data);
    faceCtx.clearRect(0, 0, el.sFace.width, el.sFace.height);
    // the canvas is 24x24; sprites are too, so a straight put works
    faceCtx.putImageData(id, 0, 0);
  }

  // --------------------------------------------------------------- updates
  function update(s) {
    if (s.health !== last.health) {
      last.health = s.health;
      if (el.sHealthNum) el.sHealthNum.textContent = s.health;
      if (el.sHealth) el.sHealth.classList.toggle("low", s.health <= 30);
      drawFace(faceFor(s.health, s.state === "dead"));
    }
    if (s.shells !== last.shells) {
      last.shells = s.shells;
      if (el.sAmmo) {
        el.sAmmo.textContent = s.shells;
        el.sAmmo.classList.toggle("low", s.shells <= 6);
      }
    }
    if (s.score !== last.score) {
      last.score = s.score;
      if (el.sScore) el.sScore.textContent = s.score;
    }
    if (s.wave !== last.wave) {
      last.wave = s.wave;
      if (el.sWave) el.sWave.textContent = s.wave;
    }
    if (s.remaining !== last.left) {
      last.left = s.remaining;
      if (el.sLeft) el.sLeft.textContent = s.remaining;
    }
    if (s.banner !== last.banner) {
      last.banner = s.banner;
      if (el.banner) {
        el.banner.textContent = s.banner || "";
        el.banner.classList.toggle("show", !!s.banner);
      }
    }
    if (el.cross) el.cross.style.display = s.state === "playing" ? "" : "none";
  }

  function showMenu(best) {
    if (el.menuBest) el.menuBest.textContent = best || 0;
    hide(el.over);
    hide(el.paused);
    show(el.menu);
  }
  function hideOverlays() {
    hide(el.menu);
    hide(el.over);
    hide(el.paused);
  }
  function showGameOver(s) {
    if (el.overScore) el.overScore.textContent = s.score;
    if (el.overWave) el.overWave.textContent = s.wave;
    if (el.overKills) el.overKills.textContent = s.kills;
    if (el.overBest) el.overBest.textContent = s.best;
    if (el.overTitle) el.overTitle.textContent = s.newBest ? "HELL BOWS" : "YOU DIED";
    if (el.overBadge) el.overBadge.classList.toggle("hidden", !s.newBest);
    show(el.over);
  }
  function showPause() {
    show(el.paused);
  }
  function flashWave() {
    /* the banner covers this; hook kept for future juice */
  }

  HELL.HUD = {
    init: init,
    update: update,
    showMenu: showMenu,
    hideOverlays: hideOverlays,
    showGameOver: showGameOver,
    showPause: showPause,
    flashWave: flashWave,
  };
})();
