/* NEON DRIFT — game.js
 * The rules: state machine, world simulation, graze + Overdrive, scoring,
 * particles, floating text, screen shake, and high-score persistence.
 * Drives entities.js; reports to NEON.UI; drawn by main.js.
 * Attaches to window.NEON.Game.
 */
(function () {
  "use strict";
  var NEON = (window.NEON = window.NEON || {});
  var P = NEON.palette,
    T = NEON.tune,
    E = NEON.entities,
    IN = NEON.input;

  function V() {
    return NEON.view;
  }
  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }
  function lerp(a, b, t) {
    return a + (b - a) * t;
  }
  function snd(name) {
    if (NEON.Sound && NEON.Sound.play) NEON.Sound.play(name);
  }
  function ui() {
    return NEON.UI;
  }

  // ---------------- run state ----------------
  var G = {
    state: "menu", // 'menu' | 'playing' | 'over'
    hardPaused: false, // explicit pause (button / P / hidden tab)
    flying: false, // pointer/key engaged this frame
    timeScale: 1,
    // run vars
    score: 0,
    best: 0,
    mult: 1,
    flow: 0,
    elapsed: 0, // flight seconds (difficulty clock)
    speed: T.startSpeed,
    spawnAcc: 0,
    shake: 0,
    flash: 0,
    invuln: 0,
    overdrive: { active: false, t: 0 },
    newBest: false,
    grazes: 0,
    autoOverdrive: true,
  };

  // ---------------- particles ----------------
  var particles = [];
  function emit(x, y, color, vx, vy, life, size) {
    var p = null,
      i;
    for (i = 0; i < particles.length; i++)
      if (!particles[i].active) {
        p = particles[i];
        break;
      }
    if (!p) {
      if (particles.length >= T.maxParticles) {
        p = particles[0]; // steal oldest
      } else {
        p = {};
        particles.push(p);
      }
    }
    p.active = true;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.life = life;
    p.max = life;
    p.color = color;
    p.size = size;
  }
  function burst(x, y, color, n, spd, life, size) {
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2;
      var s = spd * (0.4 + Math.random() * 0.6);
      emit(
        x,
        y,
        color,
        Math.cos(a) * s,
        Math.sin(a) * s,
        life * (0.6 + Math.random() * 0.6),
        size * (0.6 + Math.random() * 0.8)
      );
    }
  }
  function updateParticles(dt) {
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - Math.min(1, dt * 2.2);
      p.vy = p.vy * (1 - Math.min(1, dt * 2.2)) + 40 * dt; // slight downward drift
    }
  }

  // ---------------- floating text ----------------
  var texts = [];
  function floatText(x, y, str, color, size) {
    var t = null;
    for (var i = 0; i < texts.length; i++)
      if (!texts[i].active) {
        t = texts[i];
        break;
      }
    if (!t) {
      t = {};
      texts.push(t);
    }
    t.active = true;
    t.x = x;
    t.y = y;
    t.str = str;
    t.color = color;
    t.size = size || 20;
    t.life = 0.9;
    t.max = 0.9;
  }
  function updateTexts(dt) {
    for (var i = 0; i < texts.length; i++) {
      var t = texts[i];
      if (!t.active) continue;
      t.life -= dt;
      if (t.life <= 0) {
        t.active = false;
        continue;
      }
      t.y -= 34 * dt;
    }
  }

  function addShake(v) {
    if (v > G.shake) G.shake = v;
  }

  // ---------------- persistence ----------------
  function loadBest() {
    try {
      G.best = parseInt(localStorage.getItem("neon.best") || "0", 10) || 0;
    } catch (e) {
      G.best = 0;
    }
    try {
      var ao = localStorage.getItem("neon.autoOverdrive");
      if (ao != null) G.autoOverdrive = ao === "1";
    } catch (e) {}
  }
  function saveBest() {
    try {
      localStorage.setItem("neon.best", String(Math.floor(G.best)));
    } catch (e) {}
  }

  // ---------------- lifecycle ----------------
  function init(view) {
    loadBest();
    resetRun();
    G.state = "menu";
    if (ui()) ui().showMenu(Math.floor(G.best));
  }
  function resize(view) {
    E.player.resize(view);
  }
  function resetRun() {
    var view = V();
    G.score = 0;
    G.mult = 1;
    G.flow = 0;
    G.elapsed = 0;
    G.speed = T.startSpeed;
    G.spawnAcc = 0;
    G.shake = 0;
    G.flash = 0;
    G.invuln = 0;
    G.timeScale = 1;
    G.overdrive.active = false;
    G.overdrive.t = 0;
    G.newBest = false;
    G.grazes = 0;
    for (var i = 0; i < particles.length; i++) particles[i].active = false;
    for (var j = 0; j < texts.length; j++) texts[j].active = false;
    E.reset(view);
  }

  function start() {
    resetRun();
    G.state = "playing";
    G.hardPaused = false;
    if (ui()) ui().hideOverlays();
    snd("start");
    if (NEON.Sound && NEON.Sound.startMusic) NEON.Sound.startMusic();
  }

  function gameOver() {
    G.state = "over";
    // clear the walls so they don't peek behind the game-over panel;
    // the explosion particles carry the crash moment instead
    for (var k = 0; k < E.obstacles.length; k++) E.obstacles[k].active = false;
    var final = Math.floor(G.score);
    G.newBest = final > Math.floor(G.best);
    if (G.newBest) {
      G.best = final;
      saveBest();
    }
    var pl = E.player;
    burst(pl.x, pl.y, P.player, 26, 320, 0.9, 3.2);
    burst(pl.x, pl.y, P.danger, 22, 260, 0.8, 3.0);
    addShake(15);
    snd(G.newBest ? "newbest" : "crash");
    if (NEON.Sound && NEON.Sound.stopMusic) NEON.Sound.stopMusic();
    if (ui())
      ui().showGameOver({
        score: final,
        best: Math.floor(G.best),
        newBest: G.newBest,
        grazes: G.grazes,
      });
  }

  function togglePause() {
    if (G.state !== "playing") return;
    G.hardPaused = !G.hardPaused;
    if (ui()) ui().setHardPause(G.hardPaused);
    snd("ui");
  }
  function setHidden(hidden) {
    if (hidden && G.state === "playing") {
      G.hardPaused = true;
      if (ui()) ui().setHardPause(true);
    }
  }

  function triggerOverdrive() {
    if (G.state !== "playing" || G.overdrive.active || G.flow < 1) return false;
    G.flow = 0;
    G.overdrive.active = true;
    G.overdrive.t = T.overdriveTime;
    G.timeScale = T.overdriveScale;
    E.player.shield = true;
    G.flash = 1;
    addShake(6);
    var view = V();
    floatText(view.w * 0.5, view.h * 0.42, "OVERDRIVE", P.overdrive, 30);
    snd("overdrive");
    return true;
  }

  // ---------------- simulation step (fixed dt from main) ----------------
  function step(dt) {
    if (G.state === "over") {
      // let the crash animate out, then settle to a freeze-frame
      if (G.shake > 0.1) G.shake -= G.shake * Math.min(1, dt * 11);
      else G.shake = 0;
      if (G.flash > 0) G.flash = Math.max(0, G.flash - dt * 2.2);
      updateParticles(dt);
      updateTexts(dt);
      return;
    }
    if (G.state !== "playing") return;

    G.flying = !G.hardPaused && IN.engaged();
    if (ui()) ui().setPhase(G.hardPaused ? "hard" : G.flying ? "fly" : "soft");
    if (!G.flying) return; // <-- THE "waits for me" pause: no advance while idle

    // real-time timers (overdrive length, flash) use raw dt
    if (G.overdrive.active) {
      G.overdrive.t -= dt;
      if (G.overdrive.t <= 0) {
        G.overdrive.active = false;
        G.timeScale = 1;
      }
    }
    if (G.flash > 0) G.flash = Math.max(0, G.flash - dt * 2.2);
    if (G.invuln > 0) G.invuln -= dt;
    if (G.shake > 0.1) G.shake -= G.shake * Math.min(1, dt * 11);
    else G.shake = 0;

    var sdt = dt * G.timeScale; // simulation dt (slow-mo aware)
    G.elapsed += sdt;

    // difficulty ramp
    var diff = clamp(G.elapsed / 75, 0, 1);
    G.speed = lerp(T.startSpeed, T.maxSpeed, diff);
    var travel = G.speed * sdt;

    // score from distance
    G.score += travel * T.distanceScore * effMult();

    // multiplier bleeds back toward 1
    if (G.mult > 1) G.mult = Math.max(1, G.mult - T.multiDecay * sdt);

    // steer + move player
    var view = V();
    E.player.update(sdt, IN.steerX(), IN.steerDir(), view);

    // spawn obstacles keeping a target vertical spacing (tighter = busier field)
    var spacing = lerp(300, 155, diff);
    var interval = spacing / G.speed;
    G.spawnAcc += sdt;
    if (G.spawnAcc >= interval) {
      G.spawnAcc -= interval;
      spawnOne(diff, view);
    }

    // move + evaluate obstacles
    E.advance(sdt, G.speed);
    var obs = E.obstacles;
    for (var i = 0; i < obs.length; i++) {
      var o = obs[i];
      if (!o.active || o.scored) continue;
      var r = E.evalObstacle(o, E.player, T.grazeRadius);
      if (r === "graze") onGraze(o);
      else if (r === "hit") onHit(o);
    }
    E.recycle(view);

    // occasional trail spark for juice while flying fast
    if (Math.random() < diff * 0.5) {
      emit(
        E.player.x + (Math.random() - 0.5) * 6,
        E.player.y + 14,
        P.trail,
        (Math.random() - 0.5) * 30,
        60 + Math.random() * 60,
        0.4,
        1.6
      );
    }

    updateParticles(sdt);
    updateTexts(sdt);
  }

  function effMult() {
    return G.mult * (G.overdrive.active ? T.overdriveScoreMult : 1);
  }

  function spawnOne(diff, view) {
    var gapW = lerp(T.gapMax, T.gapMin, diff) + (Math.random() * 30 - 15);
    gapW = clamp(gapW, T.gapMin - 10, T.gapMax);
    var th = T.wallThMin + Math.random() * (T.wallThMax - T.wallThMin);
    var variant = "gap";
    var roll = Math.random();
    if (diff > 0.5 && roll < 0.14) variant = "block";
    else if (diff > 0.3 && roll < 0.4) variant = "edge";
    E.spawn(view, { gapW: gapW, th: th, variant: variant });
  }

  function onGraze(o) {
    G.grazes++;
    G.mult = Math.min(T.multiMax, G.mult + T.multiPerGraze);
    G.flow = Math.min(1, G.flow + T.grazeFlow);
    G.score += T.grazeScore * effMult();
    // spark near the craft toward the wall it skimmed
    var pl = E.player;
    burst(pl.x, pl.y - 6, o.hue ? P.obstacleAlt : P.obstacle, 6, 150, 0.4, 1.8);
    addShake(2.2);
    snd("graze");
    if (G.mult >= 2)
      floatText(pl.x, pl.y - 26, "x" + G.mult.toFixed(1), P.flow, 16);
    // auto-overdrive when meter fills
    if (G.autoOverdrive && G.flow >= 1) triggerOverdrive();
  }

  function onHit(o) {
    if (G.invuln > 0) return;
    if (E.player.shield) {
      E.player.shield = false;
      G.invuln = 0.7;
      var pl = E.player;
      burst(pl.x, pl.y, P.shield, 18, 230, 0.6, 2.6);
      addShake(6);
      floatText(pl.x, pl.y - 24, "SHIELD!", P.shield, 18);
      snd("shield");
      return;
    }
    gameOver();
  }

  // ---------------- render (called by main) ----------------
  function render(gctx, fxctx, view) {
    // gameplay layer
    E.drawObstacles(gctx, view);
    if (G.state === "playing" || G.state === "over") {
      if (!(G.state === "over")) {
        E.drawPlayer(gctx, {
          shield: E.player.shield,
          overdrive: G.overdrive.active,
          invuln: G.invuln > 0,
        });
      }
    }
    // fx layer: particles + floating text
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      if (!p.active) continue;
      var a = clamp(p.life / p.max, 0, 1);
      fxctx.globalAlpha = a;
      fxctx.fillStyle = p.color;
      fxctx.beginPath();
      fxctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      fxctx.fill();
    }
    fxctx.globalAlpha = 1;
    for (var j = 0; j < texts.length; j++) {
      var t = texts[j];
      if (!t.active) continue;
      var ta = clamp(t.life / t.max, 0, 1);
      fxctx.globalAlpha = ta;
      fxctx.fillStyle = t.color;
      fxctx.font =
        "700 " + t.size + "px ui-monospace, 'SF Mono', Menlo, monospace";
      fxctx.textAlign = "center";
      fxctx.shadowColor = t.color;
      fxctx.shadowBlur = 12;
      fxctx.fillText(t.str, t.x, t.y);
      fxctx.shadowBlur = 0;
    }
    fxctx.globalAlpha = 1;

    // push live numbers to the HUD
    if (ui() && ui().updateHUD) {
      ui().updateHUD({
        score: Math.floor(G.score),
        best: Math.floor(G.best),
        mult: G.mult,
        flow: G.flow,
        overdrive: G.overdrive.active,
        shield: E.player.shield,
        state: G.state,
      });
    }
  }

  // state for the background layer
  function bgState() {
    var diff = clamp(G.elapsed / 75, 0, 1);
    var speed = 0;
    if (G.state === "playing") speed = G.flying ? G.speed : 0; // freeze when idle
    else if (G.state === "menu") speed = 120; // gentle ambient drift
    else if (G.state === "over") speed = 45;
    return {
      speed: speed,
      intensity: G.overdrive.active ? 1 : 0.15 + 0.4 * diff,
      shake: 0, // shake applied uniformly to fg layers in main
      flash: G.flash,
    };
  }

  NEON.Game = {
    init: init,
    resize: resize,
    step: step,
    render: render,
    start: start,
    togglePause: togglePause,
    triggerOverdrive: triggerOverdrive,
    setHidden: setHidden,
    bgState: bgState,
    getShake: function () {
      return G.shake;
    },
    getState: function () {
      return G.state;
    },
    isFlying: function () {
      return G.flying;
    },
    canOverdrive: function () {
      return G.flow >= 1 && !G.overdrive.active && G.state === "playing";
    },
    setAutoOverdrive: function (v) {
      G.autoOverdrive = !!v;
      try {
        localStorage.setItem("neon.autoOverdrive", v ? "1" : "0");
      } catch (e) {}
    },
    getAutoOverdrive: function () {
      return G.autoOverdrive;
    },
  };
})();
