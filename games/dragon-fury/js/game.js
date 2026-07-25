/* DRAGON FURY — game.js
 * The match: round flow, hit resolution, throws, projectiles, hitstop, camera
 * and the draw order. The sim runs at a fixed 60Hz in a logical 960x540 view
 * so spacing and frame data mean the same thing on every screen.
 * Attaches to window.INK.Game.
 */
(function () {
  "use strict";
  var INK = (window.INK = window.INK || {});
  var F = INK.Fighter,
    A = INK.Art,
    R = INK.rules,
    PH = INK.phys,
    M = INK.moves,
    pal = INK.pal;

  var VIEW_W = 960,
    VIEW_H = 540,
    FLOOR_Y = 468;

  function snd(n, o) {
    if (INK.Sound && INK.Sound.play) INK.Sound.play(n, o);
  }
  function hud() {
    return INK.HUD;
  }

  var G = {
    state: "menu", // menu | select | intro | fight | roundover | matchover
    p1: null,
    p2: null,
    brain: null,
    diff: INK.difficulties.hard,
    round: 1,
    wins: [0, 0],
    timer: R.roundSeconds * 60,
    phaseT: 0,
    hitstop: 0,
    shake: 0,
    flash: 0,
    intensity: 0,
    camX: 0,
    slow: 0, // KO slow-motion frames
    banner: "",
    bannerT: 0,
    lastWinner: -1,
    matchWinner: -1,
    timerBeep: -1,
  };

  var projectiles = [];
  var fx = [];

  // ------------------------------------------------------------------ setup
  function init() {
    G.state = "menu";
    if (hud()) hud().showMenu();
  }

  function startMatch(p1Id, p2Id, diffKey) {
    G.diff = INK.difficulties[diffKey] || INK.difficulties.hard;
    var d1 = INK.fighterById(p1Id),
      d2 = INK.fighterById(p2Id);
    G.p1 = F.create(d1, 0, PH.stageW / 2 - 150);
    G.p2 = F.create(d2, 1, PH.stageW / 2 + 150);
    /* A difficulty tier has to mean the same thing in every matchup. Picking
       the heavyweight against a lightweight CPU otherwise wins on raw stats no
       matter how well the CPU plays, so first equalise the two fighters' power
       (health x damage), then apply the tier on top of that. Speed and reach
       are left alone — those are the character's identity. */
    var pPow = G.p1.maxHealth * d1.dmg;
    var cPow = G.p2.maxHealth * d2.dmg;
    var comp = INK.clamp(Math.sqrt(pPow / cPow), 0.7, 1.5);
    G.p2.maxHealth = Math.round(G.p2.maxHealth * comp);
    G.p2.health = G.p2.maxHealth;

    // dmgDealt / dmgTaken are written from the CPU's point of view:
    // how hard it hits us, and how much punishment it soaks.
    G.p1.dmgScaleTaken = G.diff.dmgDealt * comp;
    G.p2.dmgScaleTaken = G.diff.dmgTaken;
    G.brain = INK.AI.create(G.diff);
    G.wins = [0, 0];
    G.round = 1;
    G.matchWinner = -1;
    startRound();
    if (INK.Sound && INK.Sound.startMusic) INK.Sound.startMusic();
  }

  function startRound() {
    F.reset(G.p1, PH.stageW / 2 - 150);
    F.reset(G.p2, PH.stageW / 2 + 150);
    G.p1.meter = G.p1.meter || 0;
    projectiles.length = 0;
    fx.length = 0;
    G.timer = R.roundSeconds * 60;
    G.state = "intro";
    G.phaseT = 90;
    G.hitstop = 0;
    G.shake = 0;
    G.flash = 0;
    G.slow = 0;
    G.timerBeep = -1;
    banner("ROUND " + G.round, 70);
    snd("roundStart");
    if (hud()) hud().hideOverlays();
  }

  function banner(text, frames) {
    G.banner = text;
    G.bannerT = frames;
  }

  // ------------------------------------------------------------------- step
  function step(input) {
    if (G.state === "menu" || G.state === "select") return;

    if (G.bannerT > 0) G.bannerT--;
    if (G.shake > 0.2) G.shake *= 0.86;
    else G.shake = 0;
    if (G.flash > 0) G.flash = Math.max(0, G.flash - 0.07);
    G.intensity = Math.max(0, G.intensity - 0.02);

    if (G.state === "intro") {
      G.phaseT--;
      idleBoth();
      if (G.phaseT <= 0) {
        G.state = "fight";
        banner("FIGHT!", 50);
      }
      updateFX();
      return;
    }

    if (G.state === "roundover" || G.state === "matchover") {
      G.phaseT--;
      // let bodies settle and FX play out
      var c1 = INK.AI.blank(),
        c2 = INK.AI.blank();
      F.update(G.p1, c1, {});
      F.update(G.p2, c2, {});
      faceEachOther();
      updateProjectiles();
      updateFX();
      updateCamera();
      if (G.phaseT <= 0) {
        if (G.state === "roundover") nextRound();
        else if (hud()) hud().showMatchOver(G.matchWinner, G.wins);
      }
      return;
    }

    // ---- hitstop: everything freezes for a few frames on a clean connect
    if (G.hitstop > 0) {
      G.hitstop--;
      updateFX();
      return;
    }
    // ---- KO slow motion
    if (G.slow > 0) {
      G.slow--;
      if (G.slow % 3 !== 0) {
        updateFX();
        return;
      }
    }

    // ---- timer
    G.timer--;
    var secs = Math.ceil(G.timer / 60);
    if (secs <= 10 && secs !== G.timerBeep && secs > 0) {
      G.timerBeep = secs;
      snd("timerLow");
    }
    if (G.timer <= 0) {
      timeOut();
      return;
    }

    // ---- intents
    var c1 = input;
    var c2 = INK.AI.think(G.brain, G.p2, G.p1, projectiles);

    var opts1 = makeOpts(G.p1, G.p2);
    var opts2 = makeOpts(G.p2, G.p1);

    F.update(G.p1, c1, opts1);
    F.update(G.p2, c2, opts2);

    faceEachOther();
    resolvePush();
    resolveHits();
    resolveThrows();
    updateProjectiles();
    clampToStage();
    updateFX();
    updateCamera();
    checkKO();
  }

  function idleBoth() {
    var c = INK.AI.blank();
    F.update(G.p1, c, {});
    F.update(G.p2, c, {});
    faceEachOther();
    updateCamera();
  }

  function makeOpts(self, other) {
    var dist = Math.abs(other.x - self.x);
    return {
      canThrow: dist < R.throwRange && other.onGround && other.state !== "thrown",
      onJump: function () {
        snd("jump", { vol: 0.5 });
      },
      onMove: function (f, name) {
        if (name === "fireball") return; // sound fires when the bolt spawns
        if (name === "spin") snd("spin");
        else if (name === "super") {
          snd("super");
          G.flash = 0.55;
          G.intensity = 1;
          G.shake = 9;
        } else snd("swing", { vol: 0.35 });
      },
      onThrow: function () {
        snd("throwGrab");
      },
    };
  }

  function faceEachOther() {
    // fighters only turn around when they're free to
    if (!F.busy(G.p1)) G.p1.facing = G.p2.x >= G.p1.x ? 1 : -1;
    if (!F.busy(G.p2)) G.p2.facing = G.p1.x >= G.p2.x ? 1 : -1;
  }

  /* Keep bodies from occupying the same space. */
  function resolvePush() {
    var a = G.p1,
      b = G.p2;
    var d = b.x - a.x;
    var min = R.pushboxW * ((a.def.size + b.def.size) / 2);
    if (Math.abs(d) < min) {
      var push = (min - Math.abs(d)) / 2;
      var s = d >= 0 ? 1 : -1;
      a.x -= push * s;
      b.x += push * s;
    }
  }

  function clampToStage() {
    var lo = PH.wallPad,
      hi = PH.stageW - PH.wallPad;
    if (G.p1.x < lo) G.p1.x = lo;
    if (G.p1.x > hi) G.p1.x = hi;
    if (G.p2.x < lo) G.p2.x = lo;
    if (G.p2.x > hi) G.p2.x = hi;
  }

  // ------------------------------------------------------------ hit resolve
  function resolveHits() {
    tryHit(G.p1, G.p2);
    tryHit(G.p2, G.p1);
  }

  function tryHit(att, def) {
    var hb = F.hitBox(att);
    if (!hb) return;
    if (def.state === "ko" || def.state === "thrown") return;
    var body = F.hurtBox(def);
    if (!F.overlaps(hb, body)) return;

    att.hitDone = true;
    var mv = att.move;
    connect(att, def, mv, att.moveName);
  }

  /* One resolved hit: block check, damage, stun, knockback, FX. */
  function connect(att, def, mv, name, isProjectile) {
    var blocked = false;
    if (def.blocking && def.onGround && def.state !== "attack") {
      // must block low attacks crouching, overheads standing
      if (mv.type === "low" && !def.crouching) blocked = false;
      else if (mv.type === "overhead" && def.crouching) blocked = false;
      else blocked = true;
    }

    var contactX = (Math.max(att.x, def.x) + Math.min(att.x, def.x)) / 2;
    var contactY = def.y + 96 * def.def.size;

    if (blocked) {
      var chip = mv.chip ? Math.max(1, mv.dmg * R.chipMult) : 0;
      def.health -= chip * def.dmgScaleTaken;
      def.state = "blockstun";
      def.blockstun = mv.blockstun;
      def.vx = mv.kb * 0.45 * att.facing;
      def.meter = Math.min(R.maxMeter, def.meter + R.meterOnBlock);
      att.meter = Math.min(R.maxMeter, att.meter + 1);
      G.hitstop = R.blockStop;
      G.shake = Math.max(G.shake, 2);
      snd("block");
      pushFX(contactX, contactY, "block", def.def.accent);
      return;
    }

    // combo scaling: later hits in a string do less
    var scale = Math.max(R.minScaling, Math.pow(R.comboScaling, def.combo));
    var dmg = mv.dmg * att.def.dmg * scale * def.dmgScaleTaken;
    def.health -= dmg;
    def.combo++;
    def.comboTimer = 60;

    def.state = "hitstun";
    def.hitstun = mv.hitstun;
    def.vx = mv.kb * att.facing * 0.55;
    if (mv.lift) {
      def.vy = mv.lift;
      def.onGround = false;
      def.y = Math.max(def.y, 1);
    }
    if (mv.knockdown) {
      def.vy = Math.max(def.vy, 6);
      def.onGround = false;
      def.y = Math.max(def.y, 1);
      def.hitstun += 10;
    }
    def.flash = 1;

    att.meter = Math.min(R.maxMeter, att.meter + R.meterOnHitDealt * mv.meterGain);
    def.meter = Math.min(R.maxMeter, def.meter + R.meterOnHitTaken);

    G.hitstop = R.hitStop + (name === "super" ? 6 : 0);
    G.shake = Math.max(G.shake, name === "super" ? 10 : 4 + mv.dmg * 0.18);
    snd(isProjectile ? "fireballHit" : mv.sfx === "kick" ? "kick" : "punch");
    snd("hurt", { vol: 0.5 });
    pushFX(contactX, contactY, "hit", att.def.accent, mv.dmg);
  }

  // ---------------------------------------------------------------- throws
  function resolveThrows() {
    tryThrow(G.p1, G.p2);
    tryThrow(G.p2, G.p1);
  }
  function tryThrow(att, def) {
    if (att.state !== "throwing" || att.frame !== 3) return;
    var dist = Math.abs(def.x - att.x);
    if (dist > R.throwRange || !def.onGround) return;
    if (def.state === "ko" || def.state === "thrown") return;
    // throws beat blocking — that's the point of them
    def.state = "thrown";
    def.throwT = 0;
    def.health -= R.throwDamage * att.def.dmg * def.dmgScaleTaken;
    def.vx = 7 * att.facing;
    def.vy = 9;
    def.onGround = false;
    def.y = 1;
    def.combo = 0;
    att.meter = Math.min(R.maxMeter, att.meter + 8);
    att.state = "idle";
    G.hitstop = 6;
    G.shake = 7;
    snd("throwLand");
    pushFX(def.x, def.y + 70, "hit", att.def.accent, 16);
  }

  // ----------------------------------------------------------- projectiles
  function updateProjectiles() {
    // spawn on the fireball's active frame
    [G.p1, G.p2].forEach(function (f) {
      if (
        f.state === "attack" &&
        f.moveName === "fireball" &&
        f.frame === f.move.startup &&
        !f.hitDone
      ) {
        f.hitDone = true; // the move itself has no hitbox; the bolt carries it
        spawnProjectile(f);
      }
    });

    for (var i = 0; i < projectiles.length; i++) {
      var p = projectiles[i];
      if (!p.active) continue;
      p.x += p.vx;
      p.t++;
      if (p.t > INK.projectile.life) {
        p.active = false;
        continue;
      }
      if (p.x < 20 || p.x > PH.stageW - 20) {
        p.active = false;
        pushFX(p.x, p.y, "hit", p.accent, 6);
        continue;
      }
      // projectiles cancel each other out
      for (var j = 0; j < projectiles.length; j++) {
        var q = projectiles[j];
        if (q === p || !q.active || q.owner === p.owner) continue;
        if (Math.abs(q.x - p.x) < 34) {
          p.active = false;
          q.active = false;
          pushFX((p.x + q.x) / 2, p.y, "hit", pal.seal, 10);
          snd("fireballHit");
        }
      }
      if (!p.active) continue;

      var target = p.owner === 0 ? G.p2 : G.p1;
      if (target.state === "ko" || target.state === "thrown") continue;
      var box = {
        x0: p.x - INK.projectile.w / 2,
        x1: p.x + INK.projectile.w / 2,
        y0: p.y - INK.projectile.h / 2,
        y1: p.y + INK.projectile.h / 2,
      };
      if (F.overlaps(box, F.hurtBox(target))) {
        p.active = false;
        var owner = p.owner === 0 ? G.p1 : G.p2;
        connect(owner, target, M.fireball, "fireball", true);
      }
    }
  }

  function spawnProjectile(f) {
    var p = null;
    for (var i = 0; i < projectiles.length; i++)
      if (!projectiles[i].active) {
        p = projectiles[i];
        break;
      }
    if (!p) {
      p = {};
      projectiles.push(p);
    }
    p.active = true;
    p.owner = f.side;
    p.x = f.x + f.facing * 52 * f.def.size;
    p.y = INK.projectile.oy * f.def.size;
    p.vx = INK.projectile.speed * f.facing * (f.def.id === "tengu" ? 1.22 : f.def.id === "oni" ? 0.82 : 1);
    p.t = 0;
    p.accent = f.def.accent;
    snd("fireball");
  }

  // ------------------------------------------------------------------- FX
  function pushFX(x, y, kind, accent, power) {
    fx.push({
      x: x,
      y: y,
      kind: kind,
      accent: accent,
      t: 0,
      life: kind === "block" ? 14 : 20,
      r: kind === "block" ? 12 : 14 + (power || 8) * 0.7,
      seed: Math.random() * 100,
    });
    if (fx.length > 26) fx.shift();
  }
  function updateFX() {
    for (var i = fx.length - 1; i >= 0; i--) {
      fx[i].t++;
      if (fx[i].t > fx[i].life) fx.splice(i, 1);
    }
  }

  // ---------------------------------------------------------------- camera
  function updateCamera() {
    var mid = (G.p1.x + G.p2.x) / 2;
    var target = INK.clamp(mid - VIEW_W / 2, 0, PH.stageW - VIEW_W);
    G.camX += (target - G.camX) * 0.12;
  }

  // ------------------------------------------------------------ round flow
  function checkKO() {
    if (G.state !== "fight") return;
    var d1 = G.p1.health <= 0,
      d2 = G.p2.health <= 0;
    if (!d1 && !d2) return;
    if (d1) {
      G.p1.health = 0;
      G.p1.state = "ko";
    }
    if (d2) {
      G.p2.health = 0;
      G.p2.state = "ko";
    }
    var winner = d1 && d2 ? -1 : d1 ? 1 : 0;
    endRound(winner, true);
  }

  function timeOut() {
    var winner =
      G.p1.health > G.p2.health ? 0 : G.p2.health > G.p1.health ? 1 : -1;
    if (winner === 0) G.p2.state = "ko";
    else if (winner === 1) G.p1.state = "ko";
    endRound(winner, false);
  }

  function endRound(winner, byKO) {
    G.lastWinner = winner;
    if (winner === -1) {
      G.wins[0]++;
      G.wins[1]++;
    } else {
      G.wins[winner]++;
      var w = winner === 0 ? G.p1 : G.p2;
      if (w.state !== "ko") w.state = "win";
    }
    G.slow = byKO ? R.koFreeze : 0;
    G.shake = 12;
    G.flash = 0.5;
    G.intensity = 1;
    snd(byKO ? "ko" : "roundWin");

    var done =
      G.wins[0] >= R.roundsToWin || G.wins[1] >= R.roundsToWin;
    if (done) {
      G.matchWinner =
        G.wins[0] > G.wins[1] ? 0 : G.wins[1] > G.wins[0] ? 1 : -1;
      G.state = "matchover";
      G.phaseT = 150;
      banner(G.matchWinner === 0 ? "YOU WIN" : G.matchWinner === 1 ? "YOU LOSE" : "DRAW", 150);
      if (G.matchWinner === 0) snd("matchWin");
      if (INK.Sound && INK.Sound.stopMusic) INK.Sound.stopMusic();
      saveRecord(G.matchWinner === 0);
    } else {
      G.state = "roundover";
      G.phaseT = 130;
      banner(
        winner === -1 ? "DRAW" : winner === 0 ? "YOU WIN THE ROUND" : "ROUND LOST",
        130
      );
    }
  }

  function nextRound() {
    G.round++;
    startRound();
  }

  /* Wins are the arcade tile's "high score" for this cabinet. */
  function saveRecord(playerWon) {
    try {
      var k = "dragon.wins";
      var n = parseInt(localStorage.getItem(k) || "0", 10) || 0;
      if (playerWon) {
        n++;
        localStorage.setItem(k, String(n));
        if (window.parent && window.parent !== window)
          window.parent.postMessage({ type: "arcade:score" }, "*");
      }
    } catch (e) {}
  }

  // ---------------------------------------------------------------- render
  function render(ctx, w, h) {
    var scale = Math.min(w / VIEW_W, h / VIEW_H);
    var ox = (w - VIEW_W * scale) / 2,
      oy = (h - VIEW_H * scale) / 2;

    ctx.save();
    ctx.fillStyle = pal.ink;
    ctx.fillRect(0, 0, w, h);
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    // clip to the logical view so nothing bleeds into the letterbox
    ctx.beginPath();
    ctx.rect(0, 0, VIEW_W, VIEW_H);
    ctx.clip();

    var sx = 0,
      sy = 0;
    if (G.shake > 0.2) {
      sx = (Math.random() * 2 - 1) * G.shake;
      sy = (Math.random() * 2 - 1) * G.shake * 0.6;
    }
    ctx.translate(sx, sy);

    drawBackdrop(ctx);

    if (G.p1 && G.p2) {
      // shadows ground the fighters
      drawShadow(ctx, G.p1);
      drawShadow(ctx, G.p2);

      // the airborne fighter draws in front
      var order = G.p1.y >= G.p2.y ? [G.p2, G.p1] : [G.p1, G.p2];
      A.drawFighter(ctx, order[0], G.camX, FLOOR_Y);
      A.drawFighter(ctx, order[1], G.camX, FLOOR_Y);

      // spin trails
      [G.p1, G.p2].forEach(function (f) {
        if (f.state === "attack" && f.moveName === "spin" && F.inActive(f))
          A.drawSpinArc(ctx, f.x - G.camX, FLOOR_Y - f.y - 70 * f.def.size, f.facing, f.frame, f.def.accent);
        if (f.state === "attack" && f.moveName === "super" && f.frame >= f.move.startup)
          A.drawSuperWave(ctx, f.x - G.camX, FLOOR_Y - f.y - 60 * f.def.size, f.facing, f.frame - f.move.startup, f.def.accent);
      });
    }

    // projectiles
    for (var i = 0; i < projectiles.length; i++) {
      var p = projectiles[i];
      if (!p.active) continue;
      A.drawProjectile(ctx, p.x - G.camX, FLOOR_Y - p.y, p.vx > 0 ? 1 : -1, p.t, p.accent);
    }

    // impacts
    for (var j = 0; j < fx.length; j++) {
      var e = fx[j];
      var k = 1 - e.t / e.life;
      ctx.globalAlpha = Math.max(0, k);
      if (e.kind === "block") {
        A.splat(ctx, e.x - G.camX, FLOOR_Y - e.y, e.r * (0.6 + (1 - k) * 0.5), e.seed, pal.inkWash, 0.7);
      } else {
        A.splat(ctx, e.x - G.camX, FLOOR_Y - e.y, e.r * (0.5 + (1 - k) * 0.9), e.seed, pal.ink, 1.1);
        ctx.globalAlpha = Math.max(0, k) * 0.8;
        A.splat(ctx, e.x - G.camX, FLOOR_Y - e.y, e.r * 0.5, e.seed + 4, e.accent || pal.seal, 0.8);
      }
      ctx.globalAlpha = 1;
    }

    if (stageOK && INK.Stage && INK.Stage.drawFore) {
      try {
        INK.Stage.drawFore(ctx, G.camX, FLOOR_Y);
      } catch (e) {
        stageFailed(e);
      }
    }

    if (G.flash > 0) {
      ctx.globalAlpha = G.flash;
      ctx.fillStyle = pal.paper;
      ctx.fillRect(-40, -40, VIEW_W + 80, VIEW_H + 80);
      ctx.globalAlpha = 1;
    }

    ctx.restore();

    if (hud() && hud().update)
      hud().update({
        state: G.state,
        p1: G.p1,
        p2: G.p2,
        timer: Math.max(0, Math.ceil(G.timer / 60)),
        wins: G.wins,
        banner: G.bannerT > 0 ? G.banner : "",
        round: G.round,
      });
  }

  /* The stage is an independent module and may be missing or broken; the match
     must still be playable, so a failure downgrades to a built-in backdrop
     instead of taking the whole frame down. */
  var stageOK = true;
  function stageFailed(e) {
    if (stageOK) console.error("stage disabled:", e);
    stageOK = false;
  }

  function drawBackdrop(ctx) {
    if (stageOK && INK.Stage && INK.Stage.drawBack) {
      try {
        INK.Stage.drawBack(ctx, G.camX, FLOOR_Y);
        return;
      } catch (e) {
        stageFailed(e);
      }
    }
    // fallback: dusk sky over a plain terrace
    var sky = ctx.createLinearGradient(0, -20, 0, FLOOR_Y);
    sky.addColorStop(0, "#20204e");
    sky.addColorStop(0.55, "#5b4a86");
    sky.addColorStop(0.86, "#e08a4e");
    sky.addColorStop(1, "#ffc93c");
    ctx.fillStyle = sky;
    ctx.fillRect(-40, -40, VIEW_W + 80, FLOOR_Y + 40);
    ctx.fillStyle = "#3a2f5c";
    ctx.fillRect(-40, FLOOR_Y - 34, VIEW_W + 80, 34);
    ctx.fillStyle = "#6b5a8f";
    ctx.fillRect(-40, FLOOR_Y, VIEW_W + 80, VIEW_H - FLOOR_Y + 40);
    ctx.fillStyle = pal.line;
    ctx.fillRect(-40, FLOOR_Y - 3, VIEW_W + 80, 5);
  }

  function drawShadow(ctx, f) {
    var sx = f.x - G.camX;
    var shrink = 1 - Math.min(0.55, f.y / 260);
    ctx.globalAlpha = 0.18 * shrink;
    ctx.fillStyle = pal.ink;
    ctx.beginPath();
    ctx.ellipse(sx, FLOOR_Y + 4, 34 * f.def.size * shrink, 8 * shrink, 0, 0, 6.3);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  INK.Game = {
    init: init,
    startMatch: startMatch,
    step: step,
    render: render,
    data: G,
    projectiles: projectiles,
    VIEW_W: VIEW_W,
    VIEW_H: VIEW_H,
    FLOOR_Y: FLOOR_Y,
    getState: function () {
      return G.state;
    },
    setState: function (s) {
      G.state = s;
    },
  };
})();
