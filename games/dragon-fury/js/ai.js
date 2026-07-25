/* DRAGON FURY — ai.js
 * The opponent's brain. It never reads the player's inputs — it watches a
 * DELAYED snapshot of the world (that delay is what a difficulty tier really
 * is) and decides from distance, threat and opportunity.
 *
 * SUPER EASY   sees the world half a second late and mostly wanders.
 * CHALLENGING  blocks, anti-airs, punishes whiffs, zones with fireballs.
 * IMPOSSIBLE   reacts in ~2 frames, blocks nearly everything, and punishes
 *              every mistake with a combo.
 * Attaches to window.INK.AI.
 */
(function () {
  "use strict";
  var INK = (window.INK = window.INK || {});
  var M = INK.moves,
    R = INK.rules;

  var NONE = {
    fwd: false, back: false, up: false, down: false,
    punch: false, kick: false, sp1: false, sp2: false,
    throw: false, super: false,
  };

  function blank() {
    return {
      fwd: false, back: false, up: false, down: false,
      punch: false, kick: false, sp1: false, sp2: false,
      throw: false, super: false,
    };
  }

  function create(diff) {
    return {
      d: diff,
      hist: [],
      t: 0,
      plan: null, // { cmd, frames }
      planT: 0,
      cool: 0, // frames until it may start a new attack
      blockHold: 0,
      lastDecision: 0,
      wantDist: 150,
      whiffSeen: false,
      comboWindow: 0,
      frustration: 0, // rises while it can't get in; makes it mix up
    };
  }

  /* Snapshot only what an observer could actually see. */
  function snap(f) {
    return {
      x: f.x, y: f.y, onGround: f.onGround,
      state: f.state, moveName: f.moveName, frame: f.frame,
      crouching: f.crouching, blocking: f.blocking,
      health: f.health, vy: f.vy,
    };
  }

  function delayed(brain) {
    var i = brain.hist.length - 1 - brain.d.reaction;
    if (i < 0) i = 0;
    return brain.hist[i] || brain.hist[brain.hist.length - 1];
  }

  /* Is that observed move going to hit around now? */
  function threatening(o, dist, selfReach) {
    if (!o || o.state !== "attack") return false;
    var mv = M[o.moveName];
    if (!mv) return false;
    // in startup or active, and close enough for the move to reach
    var reach = mv.box ? mv.box.ox + mv.box.w / 2 : 320;
    if (o.moveName === "fireball") reach = 700;
    return o.frame <= mv.startup + mv.active + 2 && dist < reach + 40;
  }

  function isLow(o) {
    return o && (o.moveName === "sweep" || o.moveName === "cpunch");
  }
  function isOverhead(o) {
    return o && (o.moveName === "jpunch" || o.moveName === "jkick");
  }

  /* Opponent stuck in recovery = free punish. */
  function whiffing(o) {
    if (!o || o.state !== "attack") return false;
    var mv = M[o.moveName];
    if (!mv) return false;
    return o.frame >= mv.startup + mv.active;
  }

  function think(brain, self, opp, projectiles) {
    var d = brain.d;
    brain.t++;
    brain.hist.push(snap(opp));
    if (brain.hist.length > 90) brain.hist.shift();

    var cmd = blank();
    if (self.state === "ko" || self.state === "win" || opp.state === "ko") return cmd;

    var o = delayed(brain);
    var dist = Math.abs(opp.x - self.x);
    var trueDist = dist;
    var toward = opp.x > self.x ? 1 : -1;
    var facingRight = self.facing > 0;
    // fwd/back are relative to facing
    function moveToward() {
      if ((toward > 0) === facingRight) cmd.fwd = true;
      else cmd.back = true;
    }
    function moveAway() {
      if ((toward > 0) === facingRight) cmd.back = true;
      else cmd.fwd = true;
    }
    function holdBlock() {
      // blocking is holding AWAY from the opponent
      if ((toward > 0) === facingRight) cmd.back = true;
      else cmd.fwd = true;
    }

    var CD = d.atkCooldown || 0; // difficulty's pacing knob
    if (brain.cool > 0) brain.cool--;
    if (brain.comboWindow > 0) brain.comboWindow--;
    if (brain.blockHold > 0) brain.blockHold--;

    // ---- cannot act while committed
    if (self.state === "hitstun" || self.state === "thrown" || self.state === "blockstun") {
      brain.frustration += 0.02;
      return cmd;
    }

    // ---------------------------------------------------------- 1. survival
    // Incoming projectile: block it, or (better) jump it and punish.
    var proj = null,
      projDist = 9999;
    for (var i = 0; i < projectiles.length; i++) {
      var p = projectiles[i];
      if (!p.active || p.owner === self.side) continue;
      var towardMe = (p.x < self.x && p.vx > 0) || (p.x > self.x && p.vx < 0);
      if (!towardMe) continue;
      var pd = Math.abs(p.x - self.x);
      if (pd < projDist) {
        projDist = pd;
        proj = p;
      }
    }
    if (proj && self.onGround) {
      var jumpWindow = projDist > 150 && projDist < 300;
      if (jumpWindow && Math.random() < d.spacing * 0.5) {
        cmd.up = true;
        moveToward();
        brain.cool = 8;
        return cmd;
      }
      if (projDist < 190 && Math.random() < d.blockChance) {
        holdBlock();
        return cmd;
      }
    }

    // Block an incoming attack — the single biggest difficulty lever.
    if (self.onGround && threatening(o, trueDist, 1)) {
      if (Math.random() < d.blockChance || brain.blockHold > 0) {
        brain.blockHold = 2;
        holdBlock();
        if (isLow(o)) cmd.down = true; // block low properly
        return cmd;
      }
    }

    // Anti-air: they're above us and coming down.
    if (!o.onGround && trueDist < 210 && self.onGround) {
      if (Math.random() < d.antiAir && brain.cool <= 0) {
        // spin beats jump-ins cleanly; kick is the cheaper option
        if (Math.random() < 0.6) cmd.sp2 = true;
        else cmd.kick = true;
        brain.cool = 16 + CD;
        return cmd;
      }
    }

    // -------------------------------------------------------- 2. punish
    if (whiffing(o) && trueDist < 150 && self.onGround && brain.cool <= 0) {
      if (Math.random() < d.punish) {
        // meter available and they're wide open -> super
        if (self.meter >= R.superCost && Math.random() < d.superUse) {
          cmd.super = true;
          brain.cool = 30 + CD;
          return cmd;
        }
        if (trueDist < 95) cmd.punch = true;
        else cmd.kick = true;
        brain.comboWindow = 14;
        brain.cool = 12 + CD;
        return cmd;
      }
    }

    // Combo continuation: cancel the normal we just landed into a special.
    if (brain.comboWindow > 0 && self.canCancel && Math.random() < d.comboFollow) {
      if (self.meter >= R.superCost && Math.random() < d.superUse * 0.5) cmd.super = true;
      else cmd.sp2 = true;
      brain.comboWindow = 0;
      return cmd;
    }

    // Wake-up reversal after being knocked down.
    if (self.wakeup > 0 && trueDist < 130 && Math.random() < d.wakeupReversal) {
      cmd.sp2 = true;
      brain.cool = 24 + CD;
      return cmd;
    }

    // -------------------------------------------------------- 3. offence
    // They're turtling in our face -> throw them.
    if (o.blocking && trueDist < R.throwRange + 14 && self.onGround) {
      if (Math.random() < d.throwChance) {
        cmd.throw = true;
        brain.cool = 20 + CD;
        return cmd;
      }
    }

    var wantsAttack = Math.random() < d.aggression;

    if (self.onGround && brain.cool <= 0 && wantsAttack) {
      if (trueDist < 92) {
        // point blank: fast normals, mix in a low
        if (Math.random() < 0.35) {
          cmd.down = true;
          cmd.kick = true; // sweep
        } else if (Math.random() < 0.6) {
          cmd.punch = true;
          brain.comboWindow = 14;
        } else {
          cmd.kick = true;
        }
        brain.cool = (10 + ((1 - d.aggression) * 22) | 0) + CD;
        return cmd;
      }
      if (trueDist < 170) {
        // just outside jab range: kick, or dash in with spin
        if (Math.random() < 0.45) {
          cmd.sp2 = true;
          brain.cool = 26 + CD;
        } else {
          cmd.kick = true;
          brain.cool = 14 + CD;
        }
        return cmd;
      }
      if (trueDist > 260 && Math.random() < d.fireballUse) {
        cmd.sp1 = true; // zone them out
        brain.cool = 30 + CD;
        return cmd;
      }
    }

    // -------------------------------------------------------- 4. spacing
    // Hold a preferred range, drift in and out, occasionally jump in.
    if (Math.random() < d.idleFidget * 0.08) {
      brain.wantDist = 90 + Math.random() * 220;
    }
    var target = brain.wantDist * (1 - d.spacing) + 130 * d.spacing;

    if (d.spacing > 0.5 && trueDist > 300 && Math.random() < 0.02 + brain.frustration * 0.01) {
      // commit to a jump-in when zoning stalls out
      cmd.up = true;
      moveToward();
      brain.frustration = 0;
      return cmd;
    }

    if (trueDist > target + 26) {
      moveToward();
      brain.frustration += 0.005;
    } else if (trueDist < target - 34) {
      moveAway();
    } else if (Math.random() < d.idleFidget * 0.2) {
      if (Math.random() < 0.5) moveToward();
      else moveAway();
    }

    // easy mode occasionally just crouches around doing nothing
    if (d.key === "easy" && Math.random() < 0.01) cmd.down = true;

    return cmd;
  }

  INK.AI = { create: create, think: think, blank: blank, NONE: NONE };
})();
