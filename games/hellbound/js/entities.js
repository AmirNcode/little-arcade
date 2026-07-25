/* HELLBOUND — entities.js
 * The things in the arena: the player, imps (chase / hurl fireballs / die),
 * fireballs, pickups and blood. Owns movement, collision and AI.
 * Scoring, waves and shooting live in game.js.
 * Attaches to window.HELL.Ents.
 */
(function () {
  "use strict";
  var HELL = (window.HELL = window.HELL || {});
  var cfg = HELL.cfg,
    px = HELL.px,
    clamp = HELL.clamp;

  function L() {
    return HELL.Level;
  }
  function S() {
    return HELL.ArtSprites;
  }
  function snd(n, o) {
    if (HELL.Sound && HELL.Sound.play) HELL.Sound.play(n, o);
  }

  // ------------------------------------------------------------- utilities
  function dist2(ax, ay, bx, by) {
    var dx = ax - bx,
      dy = ay - by;
    return dx * dx + dy * dy;
  }

  /* Can a see b? Steps along the segment looking for solid tiles. */
  function lineOfSight(ax, ay, bx, by) {
    var dx = bx - ax,
      dy = by - ay;
    var d = Math.sqrt(dx * dx + dy * dy);
    if (d < 0.001) return true;
    var steps = Math.ceil(d / 0.18);
    var sx = dx / steps,
      sy = dy / steps;
    var x = ax,
      y = ay;
    for (var i = 0; i < steps; i++) {
      x += sx;
      y += sy;
      if (L().solid(x, y)) return false;
    }
    return true;
  }

  /* Move a circle through the grid, sliding along walls instead of sticking. */
  function moveSlide(e, nx, ny, r) {
    if (!L().blocked(nx, e.y, r)) e.x = nx;
    if (!L().blocked(e.x, ny, r)) e.y = ny;
  }

  // ---------------------------------------------------------------- player
  var player = {
    x: 0,
    y: 0,
    dirX: 0,
    dirY: -1,
    planeX: 0,
    planeY: 0,
    health: cfg.maxHealth,
    shells: cfg.startShells,
    bob: 0,
    bobY: 0,
    dead: false,
    hurtFlash: 0,
    pickFlash: 0,
    kick: 0,
    reset: function () {
      var st = L().playerStart;
      this.x = st.x;
      this.y = st.y;
      this.setAngle(Math.atan2(st.dirY, st.dirX));
      this.health = cfg.maxHealth;
      this.shells = cfg.startShells;
      this.dead = false;
      this.bob = 0;
      this.bobY = 0;
      this.hurtFlash = 0;
      this.pickFlash = 0;
      this.kick = 0;
    },
    setAngle: function (a) {
      this.dirX = Math.cos(a);
      this.dirY = Math.sin(a);
      // camera plane is perpendicular to dir; length sets the FOV
      var fovScale = Math.tan(cfg.fov / 2);
      this.planeX = -this.dirY * fovScale;
      this.planeY = this.dirX * fovScale;
    },
    angle: function () {
      return Math.atan2(this.dirY, this.dirX);
    },
    rotate: function (a) {
      this.setAngle(this.angle() + a);
    },
    hurt: function (amount) {
      if (this.dead) return;
      this.health -= amount;
      this.hurtFlash = Math.min(1, this.hurtFlash + 0.55);
      if (this.health <= 0) {
        this.health = 0;
        this.dead = true;
        snd("player_death");
      } else {
        snd("player_hurt");
      }
    },
    heal: function (n) {
      this.health = Math.min(cfg.maxHealth, this.health + n);
      this.pickFlash = 0.5;
    },
    addShells: function (n) {
      this.shells = Math.min(cfg.maxShells, this.shells + n);
      this.pickFlash = 0.4;
    },
  };

  /* fwd/strafe are -1..1; run doubles speed. */
  function updatePlayer(dt, fwd, strafe, run) {
    if (player.dead) {
      player.hurtFlash = Math.max(0, player.hurtFlash - dt * 0.6);
      return;
    }
    var mult = run ? cfg.runMult : 1;
    var vx = 0,
      vy = 0;
    if (fwd) {
      vx += player.dirX * fwd * cfg.moveSpeed * mult;
      vy += player.dirY * fwd * cfg.moveSpeed * mult;
    }
    if (strafe) {
      // strafe along the camera plane (normalised)
      var pl = Math.hypot(player.planeX, player.planeY) || 1;
      vx += (player.planeX / pl) * strafe * cfg.strafeSpeed * mult;
      vy += (player.planeY / pl) * strafe * cfg.strafeSpeed * mult;
    }
    var moving = vx !== 0 || vy !== 0;
    if (moving) moveSlide(player, player.x + vx * dt, player.y + vy * dt, cfg.playerRadius);

    // view bob
    var speed = Math.hypot(vx, vy);
    if (moving) {
      player.bob += dt * cfg.bobFreq * (speed / cfg.moveSpeed);
      player.bobY = Math.sin(player.bob) * cfg.bobAmp;
    } else {
      player.bobY *= Math.max(0, 1 - dt * 6);
    }
    player.hurtFlash = Math.max(0, player.hurtFlash - dt * 1.7);
    player.pickFlash = Math.max(0, player.pickFlash - dt * 1.9);
    player.kick = Math.max(0, player.kick - dt * 26);
  }

  // ------------------------------------------------------------------ imps
  var imps = [];

  function spawnImp(x, y, hpMult, speedMult) {
    var im = null;
    for (var i = 0; i < imps.length; i++)
      if (!imps[i].active) {
        im = imps[i];
        break;
      }
    if (!im) {
      im = {};
      imps.push(im);
    }
    im.active = true;
    im.x = x;
    im.y = y;
    im.health = cfg.impHealth * (hpMult || 1);
    im.maxHealth = im.health;
    im.speed = cfg.impSpeed * (speedMult || 1);
    // Summoned to hunt: they close on the player from the moment they appear
    // (an idle-until-seen demon just stands in a corner forever).
    im.state = "chase"; // chase | wind | dying | dead
    im.anim = Math.random() * 4;
    im.cooldown = 0.7 + Math.random() * 1.4;
    im.wind = 0;
    im.flash = 0;
    im.dieT = 0;
    im.sawPlayer = false;
    im.pain = 0;
    return im;
  }

  function aliveImps() {
    var n = 0;
    for (var i = 0; i < imps.length; i++)
      if (imps[i].active && imps[i].state !== "dead" && imps[i].state !== "dying")
        n++;
    return n;
  }

  function updateImps(dt, onFireball) {
    for (var i = 0; i < imps.length; i++) {
      var im = imps[i];
      if (!im.active) continue;
      im.flash = Math.max(0, im.flash - dt * 5);

      if (im.state === "dying") {
        im.dieT += dt;
        if (im.dieT > 0.62) im.state = "dead";
        continue;
      }
      if (im.state === "dead") continue;
      if (player.dead) continue;

      var d2 = dist2(im.x, im.y, player.x, player.y);
      var d = Math.sqrt(d2);
      var los = lineOfSight(im.x, im.y, player.x, player.y);

      // growl the first time it actually lays eyes on you
      if (!im.sawPlayer && los && d < 16) {
        im.sawPlayer = true;
        snd("imp_sight");
      }

      im.cooldown -= dt;

      // wind-up then hurl a fireball
      if (im.state === "wind") {
        im.wind -= dt;
        if (im.wind <= 0) {
          im.state = "chase";
          if (los) {
            var a = Math.atan2(player.y - im.y, player.x - im.x);
            onFireball(im.x, im.y, a);
            snd("imp_attack");
          }
          im.cooldown = cfg.impAttackCooldown * (0.75 + Math.random() * 0.6);
        }
        continue;
      }

      // melee when right on top of the player
      if (d < 0.95) {
        if (im.cooldown <= 0) {
          player.hurt(cfg.impMeleeDamage);
          im.cooldown = 1.15;
        }
      } else if (los && d < cfg.impAttackRange && im.cooldown <= 0 && d > 1.6) {
        im.state = "wind";
        im.wind = 0.42;
        continue;
      }

      // chase: head for the player, with a small sidestep so they don't stack
      if (d > 0.8) {
        var ang = Math.atan2(player.y - im.y, player.x - im.x);
        if (!los) ang += Math.sin(im.anim * 0.7) * 0.5; // grope around cover
        var vx = Math.cos(ang) * im.speed;
        var vy = Math.sin(ang) * im.speed;
        // separation from other imps
        for (var j = 0; j < imps.length; j++) {
          var o = imps[j];
          if (o === im || !o.active || o.state === "dead" || o.state === "dying")
            continue;
          var dd = dist2(im.x, im.y, o.x, o.y);
          if (dd < 0.55 && dd > 0.0001) {
            var inv = 1 / Math.sqrt(dd);
            vx += (im.x - o.x) * inv * im.speed * 0.65;
            vy += (im.y - o.y) * inv * im.speed * 0.65;
          }
        }
        moveSlide(im, im.x + vx * dt, im.y + vy * dt, cfg.impRadius);
        im.anim += dt * 6.5;
      }
    }
  }

  function hurtImp(im, dmg) {
    if (!im.active || im.state === "dying" || im.state === "dead") return false;
    im.health -= dmg;
    im.flash = 1;
    im.sawPlayer = true;
    if (im.state === "idle") im.state = "chase";
    if (im.health <= 0) {
      im.state = "dying";
      im.dieT = 0;
      snd("imp_death");
      return true; // killed
    }
    if (im.pain <= 0) {
      snd("imp_hurt");
      im.pain = 0.25;
    }
    return false;
  }

  // ------------------------------------------------------------- fireballs
  var fireballs = [];
  function spawnFireball(x, y, ang) {
    var f = null;
    for (var i = 0; i < fireballs.length; i++)
      if (!fireballs[i].active) {
        f = fireballs[i];
        break;
      }
    if (!f) {
      f = {};
      fireballs.push(f);
    }
    f.active = true;
    f.x = x;
    f.y = y;
    f.vx = Math.cos(ang) * cfg.fireballSpeed;
    f.vy = Math.sin(ang) * cfg.fireballSpeed;
    f.life = 4;
    f.anim = 0;
    return f;
  }

  function updateFireballs(dt, onHit) {
    for (var i = 0; i < fireballs.length; i++) {
      var f = fireballs[i];
      if (!f.active) continue;
      f.life -= dt;
      f.anim += dt * 14;
      if (f.life <= 0) {
        f.active = false;
        continue;
      }
      var nx = f.x + f.vx * dt,
        ny = f.y + f.vy * dt;
      if (L().solid(nx, ny)) {
        f.active = false;
        snd("fireball_hit");
        if (onHit) onHit(f.x, f.y, false);
        continue;
      }
      f.x = nx;
      f.y = ny;
      if (!player.dead && dist2(f.x, f.y, player.x, player.y) < 0.16) {
        f.active = false;
        player.hurt(cfg.impDamage);
        snd("fireball_hit");
        if (onHit) onHit(f.x, f.y, true);
      }
    }
  }

  // --------------------------------------------------------------- pickups
  var pickups = [];
  function spawnPickup(x, y, kind) {
    var p = null;
    for (var i = 0; i < pickups.length; i++)
      if (!pickups[i].active) {
        p = pickups[i];
        break;
      }
    if (!p) {
      p = {};
      pickups.push(p);
    }
    p.active = true;
    p.x = x;
    p.y = y;
    p.kind = kind; // 'health' | 'shells'
    p.bob = Math.random() * 6.28;
    p.life = 32;
    return p;
  }

  function updatePickups(dt) {
    for (var i = 0; i < pickups.length; i++) {
      var p = pickups[i];
      if (!p.active) continue;
      p.bob += dt * 3;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      if (!player.dead && dist2(p.x, p.y, player.x, player.y) < 0.36) {
        p.active = false;
        if (p.kind === "health") player.heal(25);
        else player.addShells(10);
        snd("pickup");
      }
    }
  }

  // ------------------------------------------------------------------ gore
  var bloodImg = null,
    bloodImg2 = null;
  function makeBlood() {
    var pal = HELL.pal;
    bloodImg = px.make(4, 4);
    px.fill(bloodImg, pal.blood[0], pal.blood[1], pal.blood[2], 255);
    bloodImg2 = px.make(4, 4);
    px.fill(bloodImg2, pal.bloodDark[0], pal.bloodDark[1], pal.bloodDark[2], 255);
  }

  var particles = [];
  function spawnBlood(x, y, z, n, colorAlt) {
    for (var i = 0; i < n; i++) {
      var p = null;
      for (var j = 0; j < particles.length; j++)
        if (!particles[j].active) {
          p = particles[j];
          break;
        }
      if (!p) {
        if (particles.length > 140) return;
        p = {};
        particles.push(p);
      }
      var a = Math.random() * Math.PI * 2;
      var s = 0.6 + Math.random() * 1.9;
      p.active = true;
      p.x = x;
      p.y = y;
      p.z = z;
      p.vx = Math.cos(a) * s;
      p.vy = Math.sin(a) * s;
      p.vz = 0.6 + Math.random() * 2.2;
      p.life = 0.5 + Math.random() * 0.5;
      p.alt = !!colorAlt;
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
      p.z += p.vz * dt;
      p.vz -= 7 * dt;
      p.vx *= 1 - dt * 1.6;
      p.vy *= 1 - dt * 1.6;
      if (p.z < 0.04) {
        p.z = 0.04;
        p.vz = 0;
        p.vx *= 0.7;
        p.vy *= 0.7;
      }
    }
  }

  // ------------------------------------------------ sprite list for the renderer
  function collectSprites(out) {
    out.length = 0;
    var A = S();
    if (!A) return out;
    var i, e;

    for (i = 0; i < imps.length; i++) {
      e = imps[i];
      if (!e.active) continue;
      var img;
      if (e.state === "dying" || e.state === "dead") {
        var fr = e.state === "dead" ? 4 : Math.min(4, (e.dieT / 0.62) * 5) | 0;
        img = A.imp.die[Math.min(fr, A.imp.die.length - 1)];
      } else if (e.state === "wind") {
        img = A.imp.attack[e.wind > 0.21 ? 0 : 1];
      } else {
        img = A.imp.walk[(e.anim | 0) % A.imp.walk.length];
      }
      out.push({
        x: e.x,
        y: e.y,
        img: img,
        scale: 0.86,
        vMove: 0.5 - 0.43,
        flash: e.flash * 0.8,
      });
    }

    for (i = 0; i < fireballs.length; i++) {
      e = fireballs[i];
      if (!e.active) continue;
      out.push({
        x: e.x,
        y: e.y,
        img: A.fireball[(e.anim | 0) % A.fireball.length],
        scale: 0.26,
        vMove: 0.14,
      });
    }

    for (i = 0; i < pickups.length; i++) {
      e = pickups[i];
      if (!e.active) continue;
      var blink = e.life < 5 && ((e.life * 6) | 0) % 2 === 0;
      if (blink) continue;
      out.push({
        x: e.x,
        y: e.y,
        img: e.kind === "health" ? A.pickups.health[0] : A.pickups.shells[0],
        scale: 0.3,
        vMove: 0.5 - 0.15 + Math.sin(e.bob) * 0.015,
      });
    }

    if (!bloodImg) makeBlood();
    for (i = 0; i < particles.length; i++) {
      e = particles[i];
      if (!e.active) continue;
      out.push({
        x: e.x,
        y: e.y,
        img: e.alt ? bloodImg2 : bloodImg,
        scale: 0.055,
        vMove: 0.5 - 0.03 - e.z * 0.5,
        alpha: Math.min(1, e.life * 2.4),
      });
    }
    return out;
  }

  function resetAll() {
    for (var i = 0; i < imps.length; i++) imps[i].active = false;
    for (var j = 0; j < fireballs.length; j++) fireballs[j].active = false;
    for (var k = 0; k < pickups.length; k++) pickups[k].active = false;
    for (var m = 0; m < particles.length; m++) particles[m].active = false;
    player.reset();
  }

  HELL.Ents = {
    player: player,
    imps: imps,
    fireballs: fireballs,
    pickups: pickups,
    particles: particles,
    updatePlayer: updatePlayer,
    updateImps: updateImps,
    updateFireballs: updateFireballs,
    updatePickups: updatePickups,
    updateParticles: updateParticles,
    spawnImp: spawnImp,
    spawnFireball: spawnFireball,
    spawnPickup: spawnPickup,
    spawnBlood: spawnBlood,
    hurtImp: hurtImp,
    aliveImps: aliveImps,
    lineOfSight: lineOfSight,
    collectSprites: collectSprites,
    resetAll: resetAll,
    dist2: dist2,
  };
})();
