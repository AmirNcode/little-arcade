/* DRAGON FURY — fighter.js
 * One fighter: physics, the state machine, frame-data driven attacks, and the
 * pose it should be drawn in. Deliberately knows nothing about the opponent
 * beyond a facing target — collisions and damage are resolved in game.js.
 * Attaches to window.INK.Fighter.
 */
(function () {
  "use strict";
  var INK = (window.INK = window.INK || {});
  var M = INK.moves,
    R = INK.rules,
    PH = INK.phys,
    A = INK.Art;

  /* Which pose pair an attack animates through, and which hurtbox it uses. */
  var MOVE_POSE = {
    punch: ["punchA", "punchB", "stand"],
    kick: ["kickA", "kickB", "stand"],
    cpunch: ["cpunchA", "cpunchB", "crouch"],
    sweep: ["sweepA", "sweepB", "crouch"],
    jpunch: ["jpunchA", "jpunchB", "air"],
    jkick: ["jkickA", "jkickB", "air"],
    fireball: ["fireA", "fireB", "stand"],
    spin: ["spinA", "spinB", "stand"],
    super: ["superA", "superB", "stand"],
    throw: ["grab", "grab", "stand"],
  };

  function create(def, side, x) {
    var f = {
      def: def,
      side: side, // 0 = player-left, 1 = right
      x: x,
      y: 0,
      vx: 0,
      vy: 0,
      facing: side === 0 ? 1 : -1,
      health: def.health,
      maxHealth: def.health,
      meter: 0,
      state: "idle",
      move: null,
      moveName: "",
      frame: 0,
      hitDone: false, // one connect per attack
      canCancel: false,
      hitstun: 0,
      blockstun: 0,
      crouching: false,
      blocking: false,
      onGround: true,
      combo: 0,
      comboTimer: 0,
      flash: 0,
      walkPhase: 0,
      breathe: Math.random() * 6.28,
      seed: 1 + side * 37,
      pose: A.poses.idle,
      wakeup: 0,
      throwT: 0,
      koT: 0,
      alpha: 1,
      dmgScaleTaken: 1,
      dmgScaleDealt: 1,
      lastMove: "",
      recovering: false,
    };
    return f;
  }

  function reset(f, x) {
    f.x = x;
    f.y = 0;
    f.vx = 0;
    f.vy = 0;
    f.health = f.maxHealth;
    f.state = "idle";
    f.move = null;
    f.moveName = "";
    f.frame = 0;
    f.hitstun = 0;
    f.blockstun = 0;
    f.crouching = false;
    f.blocking = false;
    f.onGround = true;
    f.combo = 0;
    f.comboTimer = 0;
    f.flash = 0;
    f.koT = 0;
    f.throwT = 0;
    f.alpha = 1;
    f.hitDone = false;
  }

  function moveTotal(mv) {
    return mv.startup + mv.active + mv.recovery;
  }
  function isAttacking(f) {
    return f.state === "attack";
  }
  function busy(f) {
    return (
      f.state === "attack" ||
      f.state === "hitstun" ||
      f.state === "blockstun" ||
      f.state === "thrown" ||
      f.state === "throwing" ||
      f.state === "ko" ||
      f.state === "win"
    );
  }
  function inActive(f) {
    if (f.state !== "attack" || !f.move) return false;
    return f.frame >= f.move.startup && f.frame < f.move.startup + f.move.active;
  }

  /* Start an attack if the current state allows it. */
  function startMove(f, name) {
    var mv = M[name];
    if (!mv) return false;
    f.state = "attack";
    f.move = mv;
    f.moveName = name;
    f.frame = 0;
    f.hitDone = false;
    f.canCancel = false;
    f.lastMove = name;
    return true;
  }

  /* A landed normal can be cancelled into a special — the combo engine. */
  function canCancelInto(f, name) {
    if (!f.canCancel) return false;
    return name === "fireball" || name === "spin" || name === "super";
  }

  /* -------------------------------------------------------------- update
   * `cmd` is the resolved intent for this frame (from a human or the AI):
   *   { fwd, back, up, down, punch, kick, sp1, sp2, throw, super }
   * All booleans except fwd/back which are also booleans (direction is
   * relative to facing, so the AI and player share one vocabulary).
   */
  function update(f, cmd, opts) {
    opts = opts || {};
    var def = f.def;
    f.flash = Math.max(0, f.flash - 0.14);
    if (f.comboTimer > 0) {
      f.comboTimer--;
      if (f.comboTimer === 0) f.combo = 0;
    }

    // ---- locked-out states first
    if (f.state === "ko") {
      f.koT++;
      applyGravity(f);
      f.pose = A.poses.ko;
      return;
    }
    if (f.state === "win") {
      f.pose = A.poses.win;
      f.vx *= 0.7;
      return;
    }
    if (f.state === "thrown") {
      f.throwT++;
      applyGravity(f);
      f.pose = A.poses.thrown;
      if (f.onGround && f.throwT > 6) {
        f.state = "hitstun";
        f.hitstun = 16;
      }
      return;
    }
    if (f.state === "hitstun") {
      f.hitstun--;
      applyGravity(f);
      f.vx *= 0.86;
      f.x += f.vx;
      f.pose = f.crouching ? A.poses.chit : A.poses.hit;
      if (f.hitstun <= 0 && f.onGround) {
        f.state = "idle";
        f.wakeup = 6;
        // the combo is over the moment they recover, so damage scaling
        // resets too — otherwise mashing decays your own damage to nothing
        f.combo = 0;
        f.comboTimer = 0;
      }
      return;
    }
    if (f.state === "blockstun") {
      f.blockstun--;
      f.vx *= 0.8;
      f.x += f.vx;
      applyGravity(f);
      f.pose = f.crouching ? A.poses.cblock : A.poses.block;
      if (f.blockstun <= 0) {
        f.state = "idle";
        f.combo = 0; // a successful block breaks the string
      }
      return;
    }

    // ---- attack in progress
    if (f.state === "attack") {
      runAttack(f, cmd);
      return;
    }

    // ---- free movement
    f.crouching = !!cmd.down && f.onGround;
    // block = holding away from the opponent, on the ground, not attacking
    f.blocking = !!cmd.back && f.onGround && !f.crouching ? true : !!cmd.back && f.crouching;
    if (f.wakeup > 0) f.wakeup--;

    if (f.onGround) {
      if (cmd.up) {
        f.vy = def.jump;
        f.onGround = false;
        f.y = 0.1;
        if (cmd.fwd) f.vx = def.walk * 1.15;
        else if (cmd.back) f.vx = -def.back * 1.05;
        else f.vx = 0;
        f.vx *= f.facing;
        if (opts.onJump) opts.onJump(f);
      } else if (f.crouching) {
        f.vx = 0;
      } else if (cmd.fwd) {
        f.vx = def.walk * f.facing;
        f.walkPhase += 0.19;
      } else if (cmd.back) {
        f.vx = -def.back * f.facing;
        f.walkPhase += 0.16;
      } else {
        f.vx = 0;
      }
    }

    // ---- attack inputs
    if (!busy(f)) {
      if (cmd.super && f.meter >= R.superCost && f.onGround) {
        f.meter = 0;
        startMove(f, "super");
        if (opts.onMove) opts.onMove(f, "super");
      } else if (cmd.throw && f.onGround && opts.canThrow) {
        f.state = "throwing";
        f.frame = 0;
        f.pose = A.poses.grab;
        if (opts.onThrow) opts.onThrow(f);
      } else if (cmd.sp2 && f.onGround) {
        startMove(f, "spin");
        if (opts.onMove) opts.onMove(f, "spin");
      } else if (cmd.sp1 && f.onGround) {
        startMove(f, "fireball");
        if (opts.onMove) opts.onMove(f, "fireball");
      } else if (cmd.punch) {
        startMove(f, !f.onGround ? "jpunch" : f.crouching ? "cpunch" : "punch");
        if (opts.onMove) opts.onMove(f, f.moveName);
      } else if (cmd.kick) {
        startMove(f, !f.onGround ? "jkick" : f.crouching ? "sweep" : "kick");
        if (opts.onMove) opts.onMove(f, f.moveName);
      }
    }

    // throw whiff resolves quickly
    if (f.state === "throwing") {
      f.frame++;
      f.pose = A.poses.grab;
      if (f.frame > 16) f.state = "idle";
      return;
    }

    f.x += f.vx;
    applyGravity(f);
    setIdlePose(f, cmd);
  }

  function applyGravity(f) {
    if (!f.onGround || f.y > 0) {
      f.y += f.vy;
      f.vy -= PH.gravity;
      f.x += f.vx;
      if (f.y <= 0) {
        f.y = 0;
        f.vy = 0;
        f.onGround = true;
        f.vx = 0;
      }
    }
  }

  function setIdlePose(f, cmd) {
    var P = A.poses;
    if (!f.onGround) {
      f.pose = f.vy > 0 ? P.jump : P.fall;
      return;
    }
    if (f.blocking) {
      f.pose = f.crouching ? P.cblock : P.block;
      return;
    }
    if (f.crouching) {
      f.pose = P.crouch;
      return;
    }
    if (cmd.fwd || cmd.back) {
      var t = (Math.sin(f.walkPhase) + 1) / 2;
      f.pose = cmd.fwd
        ? A.lerpPose(P.walkF1, P.walkF2, t)
        : A.lerpPose(P.walkB1, P.walkB2, t);
      return;
    }
    f.breathe += 0.045;
    f.pose = A.lerpPose(P.idle, P.idle2, (Math.sin(f.breathe) + 1) / 2);
  }

  /* Advance the current attack one frame and pick its pose. */
  function runAttack(f, cmd) {
    var mv = f.move,
      P = A.poses;
    var names = MOVE_POSE[f.moveName] || ["punchA", "punchB", "stand"];
    var total = moveTotal(mv);

    // forward drift on lunging moves (spin, super)
    if (mv.shift && f.frame >= mv.startup && f.frame < mv.startup + mv.active) {
      f.x += mv.shift * f.facing * 0.6;
    }
    if (!f.onGround) applyGravity(f);
    else f.x += f.vx * 0.25;

    // pose: ease into the windup, snap to the extension, ease back out
    if (f.frame < mv.startup) {
      var t0 = mv.startup <= 1 ? 1 : f.frame / mv.startup;
      f.pose = A.lerpPose(P.idle, P[names[0]], Math.min(1, t0 * 1.35));
    } else if (f.frame < mv.startup + mv.active) {
      var ta = (f.frame - mv.startup) / Math.max(1, mv.active);
      f.pose = A.lerpPose(P[names[0]], P[names[1]], Math.min(1, ta * 3.2));
    } else {
      var tr = (f.frame - mv.startup - mv.active) / Math.max(1, mv.recovery);
      f.pose = A.lerpPose(P[names[1]], P.idle, Math.min(1, tr * 1.1));
    }

    // cancel window: only after the move has actually connected
    f.canCancel =
      f.hitDone &&
      mv.cancel > 0 &&
      f.frame >= mv.startup &&
      f.frame < mv.startup + mv.active + mv.cancel;

    if (f.canCancel) {
      if (cmd.sp2 && f.moveName !== "spin") {
        startMove(f, "spin");
        return;
      }
      if (cmd.sp1 && f.moveName !== "fireball") {
        startMove(f, "fireball");
        return;
      }
      if (cmd.super && f.meter >= INK.rules.superCost) {
        f.meter = 0;
        startMove(f, "super");
        return;
      }
    }

    f.frame++;
    if (f.frame >= total) {
      f.state = "idle";
      f.move = null;
      f.moveName = "";
      f.canCancel = false;
    }
  }

  // ------------------------------------------------------------------ boxes
  /* All boxes are centre-anchored in fighter-local space; this puts them in
     world space, where y is height above the floor. */
  function worldBox(f, box, reachMult) {
    var s = f.def.size;
    var rm = reachMult == null ? 1 : reachMult;
    var cx = f.x + f.facing * box.ox * s * rm;
    var cy = f.y + box.oy * s;
    var w = box.w * s * rm,
      h = box.h * s;
    return { x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 };
  }

  function hurtBox(f) {
    var b = !f.onGround ? INK.hurt.air : f.crouching ? INK.hurt.crouch : INK.hurt.stand;
    return worldBox(f, b);
  }

  function hitBox(f) {
    if (!inActive(f) || !f.move || !f.move.box || f.hitDone) return null;
    return worldBox(f, f.move.box, f.def.reach);
  }

  function overlaps(a, b) {
    return a && b && a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
  }

  INK.Fighter = {
    create: create,
    reset: reset,
    update: update,
    startMove: startMove,
    moveTotal: moveTotal,
    isAttacking: isAttacking,
    inActive: inActive,
    busy: busy,
    hurtBox: hurtBox,
    hitBox: hitBox,
    worldBox: worldBox,
    overlaps: overlaps,
    applyGravity: applyGravity,
    MOVE_POSE: MOVE_POSE,
  };
})();
