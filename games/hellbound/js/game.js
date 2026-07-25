/* HELLBOUND — game.js
 * The rules: state machine, wave director, the shotgun, scoring and the
 * frame composition (world -> sprites -> weapon -> tint).
 * Attaches to window.HELL.Game.
 */
(function () {
  "use strict";
  var HELL = (window.HELL = window.HELL || {});
  var cfg = HELL.cfg,
    pal = HELL.pal,
    clamp = HELL.clamp;

  function E() {
    return HELL.Ents;
  }
  function R() {
    return HELL.Raycast;
  }
  function A() {
    return HELL.ArtSprites;
  }
  function snd(n, o) {
    if (HELL.Sound && HELL.Sound.play) HELL.Sound.play(n, o);
  }
  function ui() {
    return HELL.HUD;
  }

  var G = {
    state: "menu", // menu | playing | dead | paused
    score: 0,
    best: 0,
    kills: 0,
    wave: 0,
    remaining: 0, // still to spawn this wave
    phase: "breather", // breather | fighting
    phaseT: 0,
    spawnT: 0,
    light: 0, // muzzle-flash light boost
    shake: 0,
    weapon: "idle", // idle | fire | pump
    weaponT: 0,
    fireCooldown: 0,
    newBest: false,
    banner: "",
    bannerT: 0,
  };

  var sprites = [];

  // ------------------------------------------------------------ persistence
  function loadBest() {
    try {
      G.best = parseInt(localStorage.getItem("hell.best") || "0", 10) || 0;
    } catch (e) {
      G.best = 0;
    }
  }
  function saveBest() {
    try {
      localStorage.setItem("hell.best", String(Math.floor(G.best)));
      if (window.parent && window.parent !== window)
        window.parent.postMessage({ type: "arcade:score" }, "*");
    } catch (e) {}
  }

  // ------------------------------------------------------------- lifecycle
  function init() {
    loadBest();
    G.state = "menu";
    E().resetAll();
    if (ui()) ui().showMenu(G.best);
  }

  function start() {
    E().resetAll();
    G.score = 0;
    G.kills = 0;
    G.wave = 0;
    G.remaining = 0;
    G.phase = "breather";
    G.phaseT = 1.4; // brief beat before wave 1
    G.spawnT = 0;
    G.light = 0;
    G.shake = 0;
    G.weapon = "idle";
    G.weaponT = 0;
    G.fireCooldown = 0;
    G.newBest = false;
    G.state = "playing";
    banner("HOLD THE ARENA", 1.6);
    if (ui()) ui().hideOverlays();
    if (HELL.Sound && HELL.Sound.startAmbience) HELL.Sound.startAmbience();
  }

  function gameOver() {
    G.state = "dead";
    var final = Math.floor(G.score);
    G.newBest = final > Math.floor(G.best);
    if (G.newBest) {
      G.best = final;
      saveBest();
    }
    if (HELL.Sound && HELL.Sound.stopAmbience) HELL.Sound.stopAmbience();
    if (ui())
      ui().showGameOver({
        score: final,
        best: Math.floor(G.best),
        wave: G.wave,
        kills: G.kills,
        newBest: G.newBest,
      });
  }

  function togglePause() {
    if (G.state === "playing") {
      G.state = "paused";
      if (ui()) ui().showPause();
    } else if (G.state === "paused") {
      G.state = "playing";
      if (ui()) ui().hideOverlays();
    }
  }

  function banner(text, time) {
    G.banner = text;
    G.bannerT = time;
  }

  // ----------------------------------------------------------- wave director
  function waveSize(n) {
    return Math.round(cfg.waveBase + cfg.waveGrowth * (n - 1));
  }

  function startWave(n) {
    G.wave = n;
    G.remaining = waveSize(n);
    G.phase = "fighting";
    G.spawnT = 0;
    banner("WAVE " + n, 1.5);
    snd("wave_start");
    if (ui()) ui().flashWave();
  }

  /* Pick a spawn point far enough from the player that it isn't a cheap shot. */
  function pickSpawn() {
    var L = HELL.Level,
      p = E().player;
    var best = null,
      bestD = -1;
    var tries = 0;
    while (tries++ < 14) {
      var s = L.spawns[(Math.random() * L.spawns.length) | 0];
      var d = E().dist2(s[0], s[1], p.x, p.y);
      if (d > 30) return s; // comfortably away
      if (d > bestD) {
        bestD = d;
        best = s;
      }
    }
    return best || L.spawns[0];
  }

  function updateWaves(dt) {
    if (G.phase === "breather") {
      G.phaseT -= dt;
      if (G.phaseT <= 0) startWave(G.wave + 1);
      return;
    }
    // fighting: trickle demons in up to the alive cap
    if (G.remaining > 0) {
      G.spawnT -= dt;
      if (G.spawnT <= 0 && E().aliveImps() < cfg.waveMaxAlive) {
        var s = pickSpawn();
        var hp = 1 + (G.wave - 1) * 0.13;
        var sp = Math.min(1.75, 1 + (G.wave - 1) * 0.05);
        E().spawnImp(s[0], s[1], hp, sp);
        G.remaining--;
        G.spawnT = Math.max(0.25, 1.15 - G.wave * 0.05);
      }
    } else if (E().aliveImps() === 0) {
      // wave cleared
      G.score += 120 * G.wave;
      snd("wave_clear");
      banner("WAVE " + G.wave + " CLEARED", 1.8);
      G.phase = "breather";
      G.phaseT = cfg.breather;
      restock();
    }
  }

  // ---------------------------------------------------------------- shooting
  function fire() {
    var p = E().player;
    if (G.state !== "playing" || p.dead) return;
    if (G.fireCooldown > 0) return;
    if (p.shells <= 0) {
      snd("empty");
      G.fireCooldown = 0.35;
      return;
    }
    p.shells--;
    G.fireCooldown = cfg.fireDelay;
    G.weapon = "fire";
    G.weaponT = 0;
    G.light = 0.85;
    G.shake = 3.4;
    p.kick = cfg.kick;
    snd("shotgun");

    var baseAng = p.angle();
    var hitAny = false;
    for (var i = 0; i < cfg.pellets; i++) {
      var ang = baseAng + (Math.random() - 0.5) * 2 * cfg.spread;
      if (castPellet(p.x, p.y, ang)) hitAny = true;
    }
    if (!hitAny) G.score += 0;
  }

  /* March a pellet forward; first imp or wall wins. */
  function castPellet(x, y, ang) {
    var dx = Math.cos(ang),
      dy = Math.sin(ang);
    var step = 0.12;
    var imps = E().imps;
    var cx = x,
      cy = y;
    for (var t = 0; t < cfg.range; t += step) {
      cx += dx * step;
      cy += dy * step;
      if (HELL.Level.solid(cx, cy)) {
        E().spawnBlood(cx - dx * 0.08, cy - dy * 0.08, 0.5, 2, true);
        return false;
      }
      for (var i = 0; i < imps.length; i++) {
        var im = imps[i];
        if (!im.active || im.state === "dead" || im.state === "dying") continue;
        var ddx = im.x - cx,
          ddy = im.y - cy;
        if (ddx * ddx + ddy * ddy < cfg.impRadius * cfg.impRadius) {
          var killed = E().hurtImp(im, cfg.damage);
          E().spawnBlood(cx, cy, 0.55, killed ? 7 : 3);
          if (killed) {
            G.kills++;
            G.score += 100 + G.wave * 10;
            maybeDrop(im.x, im.y);
          } else {
            G.score += 5;
          }
          return true;
        }
      }
    }
    return false;
  }

  /* Between waves the arena restocks near you, so a run can never dead-end
     with an empty shotgun. Health only appears when you actually need it. */
  function restock() {
    var p = E().player;
    var spots = [
      [1.4, 0], [-1.4, 0], [0, 1.4], [0, -1.4],
      [1.1, 1.1], [-1.1, -1.1],
    ];
    var placed = 0;
    function drop(kind) {
      for (var i = 0; i < spots.length && placed < 6; i++) {
        var sx = p.x + spots[(i + placed) % spots.length][0];
        var sy = p.y + spots[(i + placed) % spots.length][1];
        if (!HELL.Level.blocked(sx, sy, 0.25)) {
          E().spawnPickup(sx, sy, kind);
          placed++;
          return true;
        }
      }
      return false;
    }
    var ammoBoxes = p.shells < 14 ? 3 : p.shells < 30 ? 2 : 1;
    for (var a = 0; a < ammoBoxes; a++) drop("shells");
    if (p.health < 70) drop("health");
    if (p.health < 35) drop("health");
  }

  function maybeDrop(x, y) {
    var r = Math.random();
    var p = E().player;
    // bias drops toward whatever the player is short of
    var needHealth = p.health < 55;
    var needAmmo = p.shells < 12;
    if (needAmmo && r < 0.75) E().spawnPickup(x, y, "shells");
    else if (needHealth && r < 0.55) E().spawnPickup(x, y, "health");
    else if (r < cfg.ammoDropChance) E().spawnPickup(x, y, "shells");
    else if (r < cfg.ammoDropChance + cfg.healthDropChance)
      E().spawnPickup(x, y, "health");
  }

  // ------------------------------------------------------------------ step
  function step(dt, input) {
    var p = E().player;

    if (G.state === "playing") {
      // ---- input
      var fwd = (input.fwd || 0),
        strafe = (input.strafe || 0);
      if (input.turn) p.rotate(input.turn);
      E().updatePlayer(dt, fwd, strafe, input.run);
      if (input.fire) fire();

      // ---- world
      updateWaves(dt);
      E().updateImps(dt, function (x, y, ang) {
        E().spawnFireball(x, y, ang);
      });
      E().updateFireballs(dt, function (x, y, hitPlayer) {
        E().spawnBlood(x, y, 0.5, hitPlayer ? 5 : 3, true);
        if (hitPlayer) G.shake = Math.max(G.shake, 4.5);
      });
      E().updatePickups(dt);
      E().updateParticles(dt);

      for (var i = 0; i < E().imps.length; i++)
        if (E().imps[i].pain > 0) E().imps[i].pain -= dt;

      if (p.dead) gameOver();
    } else if (G.state === "dead") {
      E().updateParticles(dt);
      E().updateFireballs(dt, function () {});
    }

    // ---- timers that always run
    G.fireCooldown = Math.max(0, G.fireCooldown - dt);
    G.light = Math.max(0, G.light - dt * 3.4);
    G.shake = G.shake > 0.15 ? G.shake - G.shake * Math.min(1, dt * 9) : 0;
    G.bannerT = Math.max(0, G.bannerT - dt);

    // weapon animation: fire -> pump -> idle
    G.weaponT += dt;
    if (G.weapon === "fire" && G.weaponT > 0.13) {
      G.weapon = "pump";
      G.weaponT = 0;
      snd("pump");
    } else if (G.weapon === "pump" && G.weaponT > 0.34) {
      G.weapon = "idle";
      G.weaponT = 0;
    }
  }

  // ---------------------------------------------------------------- render
  function render() {
    var p = E().player,
      rc = R();
    if (!rc) return;
    var d = rc.dims();

    // horizon shifts with view bob and recoil kick
    rc.setHorizon((p.bobY | 0) - (p.kick | 0) + (p.dead ? 26 : 0));

    rc.drawWorld(p, G.light);
    E().collectSprites(sprites);
    rc.drawSprites(p, sprites, G.light);

    drawWeapon(rc, d, p);

    // full-screen washes
    if (p.hurtFlash > 0) rc.tint(190, 20, 20, p.hurtFlash * 0.5);
    if (p.pickFlash > 0) rc.tint(230, 210, 120, p.pickFlash * 0.32);
    if (G.light > 0.02) rc.tint(255, 190, 110, G.light * 0.12);
    if (G.state === "dead") rc.tint(120, 0, 0, 0.35);

    var sx = 0,
      sy = 0;
    if (G.shake > 0.15) {
      sx = (Math.random() * 2 - 1) * G.shake * 0.4;
      sy = (Math.random() * 2 - 1) * G.shake * 0.4;
    }
    rc.present(sx, sy);

    if (ui() && ui().update)
      ui().update({
        health: Math.max(0, Math.round(p.health)),
        shells: p.shells,
        score: Math.floor(G.score),
        best: Math.floor(G.best),
        wave: G.wave,
        kills: G.kills,
        banner: G.bannerT > 0 ? G.banner : "",
        state: G.state,
        remaining: G.remaining + E().aliveImps(),
      });
  }

  function drawWeapon(rc, d, p) {
    var art = A();
    if (!art || !art.weapon) return;
    var img;
    if (G.weapon === "fire")
      img = art.weapon.fire[G.weaponT > 0.065 ? 1 : 0];
    else if (G.weapon === "pump")
      img = art.weapon.pump[G.weaponT > 0.17 ? 1 : 0];
    else img = art.weapon.idle;
    if (!img) return;

    var scale = Math.max(1, Math.round(d.w / 320));
    var w = img.w * scale;
    var ox = ((d.w - w) / 2) | 0;
    var sway = Math.sin(p.bob * 0.5) * 3;
    var oy =
      d.h - img.h * scale + (p.bobY * 0.8) + (G.weapon === "fire" ? 5 : 0) +
      (p.dead ? 60 : 0);
    rc.blit(img, (ox + sway) | 0, oy | 0, scale);
  }

  HELL.Game = {
    init: init,
    start: start,
    step: step,
    render: render,
    togglePause: togglePause,
    fire: fire,
    getState: function () {
      return G.state;
    },
    isPlaying: function () {
      return G.state === "playing";
    },
    data: G,
  };
})();
