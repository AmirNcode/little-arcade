/* INK FURY — art.js
 * The brush. Fighters are drawn as skeletons posed by angle data and inked
 * with tapered, wobbling brush strokes — so four bodies with different
 * proportions and one pose library give us every animation, with no sprites.
 *
 * Angle convention (all degrees):
 *   limbs   0 = straight down, + rotates FORWARD (90 = horizontal forward)
 *   torso   0 = straight up,   + leans forward
 * The renderer works in a facing-right local space and mirrors via transform.
 * Attaches to window.INK.Art.
 */
(function () {
  "use strict";
  var INK = (window.INK = window.INK || {});
  var pal = INK.pal;

  var D = Math.PI / 180;

  // -------------------------------------------------------------- geometry
  /* Canvas y grows downward, so a limb hanging "down" ADDS to y and the
     torso standing "up" SUBTRACTS. Getting this backwards draws the whole
     roster on its head. */
  function limb(p, deg, len) {
    var a = deg * D;
    return { x: p.x + Math.sin(a) * len, y: p.y + Math.cos(a) * len };
  }
  function up(p, deg, len) {
    var a = deg * D;
    return { x: p.x + Math.sin(a) * len, y: p.y - Math.cos(a) * len };
  }

  /* Deterministic wobble so strokes look hand-painted but don't boil between
     frames (a per-call random would shimmer horribly at 60fps). */
  function wob(seed, i) {
    var s = Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  }

  /* A tapered brush stroke from a to b: filled polygon whose half-width runs
     w0 -> w1, bowed slightly so nothing reads as a straight CAD line. */
  function stroke(ctx, a, b, w0, w1, seed, color) {
    var dx = b.x - a.x,
      dy = b.y - a.y;
    var len = Math.hypot(dx, dy) || 1;
    var nx = -dy / len,
      ny = dx / len; // normal
    var bow = wob(seed, 1) * Math.min(6, len * 0.09);
    var mx = (a.x + b.x) / 2 + nx * bow,
      my = (a.y + b.y) / 2 + ny * bow;
    var wm = (w0 + w1) * 0.5 * (1 + wob(seed, 2) * 0.12);

    ctx.beginPath();
    // one side, out along the bow, then back down the other
    ctx.moveTo(a.x + nx * w0, a.y + ny * w0);
    ctx.quadraticCurveTo(mx + nx * wm, my + ny * wm, b.x + nx * w1, b.y + ny * w1);
    ctx.lineTo(b.x - nx * w1, b.y - ny * w1);
    ctx.quadraticCurveTo(mx - nx * wm, my - ny * wm, a.x - nx * w0, a.y - ny * w0);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  /* An ink blob — the head, fists, impact cores. Irregular on purpose. */
  function blob(ctx, x, y, r, seed, color, squash) {
    squash = squash || 1;
    ctx.beginPath();
    var N = 11;
    for (var i = 0; i <= N; i++) {
      var t = (i / N) * Math.PI * 2;
      var rr = r * (1 + wob(seed, i) * 0.13);
      var px = x + Math.cos(t) * rr,
        py = y + Math.sin(t) * rr * squash;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }

  /* Dry-brush: knock a few paper-coloured nicks out of a stroke so the ink
     looks like it skipped. Cheap and does a lot of the "painted" work. */
  function dryBrush(ctx, a, b, w, seed) {
    var n = 2;
    for (var i = 0; i < n; i++) {
      var t = 0.25 + 0.5 * ((wob(seed, 20 + i) + 1) / 2);
      var x = a.x + (b.x - a.x) * t,
        y = a.y + (b.y - a.y) * t;
      ctx.globalAlpha = 0.5;
      blob(ctx, x + wob(seed, 30 + i) * w, y + wob(seed, 40 + i) * w, w * 0.34, seed + i, pal.paper);
      ctx.globalAlpha = 1;
    }
  }

  // ------------------------------------------------------------ pose library
  /* Each pose: hip height factor, torso lean, head tilt, and absolute angles
     for [upper, fore] arms and [thigh, shin] legs. F = side facing the
     opponent, B = far side. Authored to read clearly in silhouette. */
  function P(o) {
    return {
      hip: o.hip == null ? 1 : o.hip,
      torso: o.torso || 0,
      head: o.head || 0,
      aF: o.aF || [30, 100],
      aB: o.aB || [12, 62],
      lF: o.lF || [20, 6],
      lB: o.lB || [-22, -8],
      rot: o.rot || 0, // whole-body rotation (spin, throws, KO)
      lift: o.lift || 0, // raise the whole body off the floor
    };
  }

  var poses = {
    idle: P({ hip: 0.97, torso: 7, aF: [32, 104], aB: [10, 64], lF: [19, 5], lB: [-21, -7] }),
    idle2: P({ hip: 0.99, torso: 5, aF: [29, 100], aB: [8, 60], lF: [18, 4], lB: [-20, -6] }),

    walkF1: P({ hip: 0.95, torso: 9, aF: [36, 100], aB: [4, 58], lF: [34, 16], lB: [-30, -4] }),
    walkF2: P({ hip: 0.99, torso: 6, aF: [30, 102], aB: [14, 64], lF: [10, -2], lB: [-12, -14] }),
    walkB1: P({ hip: 0.95, torso: 3, aF: [28, 106], aB: [10, 62], lF: [8, -4], lB: [-36, -18] }),
    walkB2: P({ hip: 0.99, torso: 6, aF: [32, 102], aB: [12, 60], lF: [26, 12], lB: [-14, -2] }),

    crouch: P({ hip: 0.58, torso: 16, aF: [40, 96], aB: [18, 70], lF: [48, -30], lB: [-46, 26] }),
    jump: P({ hip: 0.92, torso: 10, aF: [52, 120], aB: [-18, 40], lF: [46, -34], lB: [-24, -46] }),
    fall: P({ hip: 0.94, torso: 4, aF: [44, 112], aB: [-10, 48], lF: [30, -10], lB: [-34, -22] }),

    // --- normals: windup (a) then extension (b)
    punchA: P({ hip: 0.96, torso: -2, aF: [8, 48], aB: [16, 74], lF: [16, 4], lB: [-22, -8] }),
    punchB: P({ hip: 0.95, torso: 15, aF: [88, 90], aB: [-24, 34], lF: [24, 8], lB: [-26, -10] }),
    kickA: P({ hip: 0.9, torso: -8, aF: [24, 92], aB: [6, 58], lF: [40, -26], lB: [-18, -6] }),
    kickB: P({ hip: 0.88, torso: -16, aF: [10, 70], aB: [-30, 30], lF: [86, 96], lB: [-16, -4] }),

    cpunchA: P({ hip: 0.58, torso: 14, aF: [10, 46], aB: [20, 72], lF: [48, -30], lB: [-46, 26] }),
    cpunchB: P({ hip: 0.56, torso: 22, aF: [84, 88], aB: [-16, 40], lF: [50, -32], lB: [-48, 28] }),
    sweepA: P({ hip: 0.54, torso: 10, aF: [30, 90], aB: [16, 66], lF: [40, -20], lB: [-50, 30] }),
    sweepB: P({ hip: 0.4, torso: 4, aF: [4, 40], aB: [40, 96], lF: [96, 100], lB: [-58, 40] }),

    jpunchA: P({ hip: 0.92, torso: 8, aF: [20, 70], aB: [-10, 40], lF: [40, -30], lB: [-26, -40] }),
    jpunchB: P({ hip: 0.92, torso: 22, aF: [80, 86], aB: [-30, 26], lF: [38, -28], lB: [-24, -38] }),
    jkickA: P({ hip: 0.92, torso: 0, aF: [30, 96], aB: [-6, 44], lF: [44, -20], lB: [-30, -34] }),
    jkickB: P({ hip: 0.92, torso: -6, aF: [16, 74], aB: [-22, 32], lF: [78, 88], lB: [-34, -30] }),

    // --- specials
    fireA: P({ hip: 0.9, torso: -10, aF: [-14, 44], aB: [-20, 52], lF: [24, 6], lB: [-30, -12] }),
    fireB: P({ hip: 0.88, torso: 18, aF: [86, 92], aB: [78, 88], lF: [30, 10], lB: [-34, -14] }),
    spinA: P({ hip: 0.86, torso: -14, aF: [40, 110], aB: [-30, 30], lF: [36, -18], lB: [-30, -12] }),
    spinB: P({ hip: 0.9, torso: 30, aF: [96, 96], aB: [-96, -80], lF: [70, 78], lB: [-60, -40], rot: 0 }),
    superA: P({ hip: 0.72, torso: -18, aF: [-20, 30], aB: [-26, 36], lF: [40, -14], lB: [-40, -18] }),
    superB: P({ hip: 0.84, torso: 26, aF: [92, 96], aB: [84, 90], lF: [46, 18], lB: [-44, -18] }),

    // --- reactions
    block: P({ hip: 0.94, torso: -6, aF: [46, 128], aB: [40, 118], lF: [14, 2], lB: [-26, -10] }),
    cblock: P({ hip: 0.58, torso: 4, aF: [52, 126], aB: [46, 120], lF: [48, -30], lB: [-46, 26] }),
    hit: P({ hip: 0.93, torso: -26, aF: [-30, 26], aB: [-40, 18], lF: [10, -4], lB: [-30, -14] }),
    chit: P({ hip: 0.58, torso: -16, aF: [-26, 30], aB: [-34, 22], lF: [46, -28], lB: [-44, 24] }),
    grab: P({ hip: 0.95, torso: 12, aF: [80, 84], aB: [72, 80], lF: [20, 6], lB: [-24, -8] }),
    thrown: P({ hip: 0.9, torso: 0, aF: [-60, -20], aB: [-70, -30], lF: [50, 20], lB: [20, -20], rot: -40 }),
    ko: P({ hip: 0.5, torso: -40, aF: [-70, -30], aB: [-80, -20], lF: [70, 30], lB: [40, 0], rot: -72, lift: 0 }),
    win: P({ hip: 0.98, torso: -4, aF: [150, 160], aB: [20, 70], lF: [16, 4], lB: [-20, -6] }),
  };

  function lerpPose(a, b, t) {
    if (t <= 0) return a;
    if (t >= 1) return b;
    var o = {};
    o.hip = a.hip + (b.hip - a.hip) * t;
    o.torso = a.torso + (b.torso - a.torso) * t;
    o.head = a.head + (b.head - a.head) * t;
    o.rot = a.rot + (b.rot - a.rot) * t;
    o.lift = a.lift + (b.lift - a.lift) * t;
    o.aF = [a.aF[0] + (b.aF[0] - a.aF[0]) * t, a.aF[1] + (b.aF[1] - a.aF[1]) * t];
    o.aB = [a.aB[0] + (b.aB[0] - a.aB[0]) * t, a.aB[1] + (b.aB[1] - a.aB[1]) * t];
    o.lF = [a.lF[0] + (b.lF[0] - a.lF[0]) * t, a.lF[1] + (b.lF[1] - a.lF[1]) * t];
    o.lB = [a.lB[0] + (b.lB[0] - a.lB[0]) * t, a.lB[1] + (b.lB[1] - a.lB[1]) * t];
    return o;
  }

  // -------------------------------------------------------- the fighter body
  /* Draws one fighter. `f` needs: x, y (height off floor), facing, pose,
     def (roster entry), plus optional flash/alpha. floorY is canvas-space. */
  function drawFighter(ctx, f, camX, floorY) {
    var def = f.def,
      b = def.build,
      s = def.size;
    var pose = f.pose || poses.idle;
    var seed = f.seed || 1;

    var legLen = 78 * s,
      torsoLen = b.torso * s,
      headR = b.head * s;
    var thigh = legLen * 0.52,
      shin = legLen * 0.5;
    var uArm = 30 * s,
      fArm = 29 * s;
    var lw = b.limb * s; // base stroke half-width

    var screenX = f.x - camX;
    var baseY = floorY - f.y - pose.lift * s;

    ctx.save();
    ctx.translate(screenX, baseY);
    ctx.scale(f.facing, 1);
    if (pose.rot) ctx.rotate(-pose.rot * D);
    if (f.alpha != null) ctx.globalAlpha = f.alpha;

    var ink = f.flash > 0 ? pal.seal : pal.ink;
    var soft = f.flash > 0 ? pal.sealDeep : pal.inkSoft;

    // hips sit at hip height; everything hangs off that
    var hipY = -legLen * pose.hip;
    var hip = { x: 0, y: hipY };
    var chest = up(hip, pose.torso, torsoLen);
    var neck = up(hip, pose.torso, torsoLen * 1.06);
    var headC = up(neck, pose.torso + pose.head, headR * 1.15);

    // ---- back limbs first (depth)
    drawArm(ctx, chest, pose.aB, uArm, fArm, lw * 0.82, soft, seed + 7);
    drawLeg(ctx, hip, pose.lB, thigh, shin, lw * 0.95, soft, seed + 11);

    // ---- torso: one confident wedge stroke, wide at the chest
    stroke(ctx, hip, chest, lw * 1.55, lw * 1.9, seed + 3, ink);
    dryBrush(ctx, hip, chest, lw * 1.4, seed + 3);
    // belt / sash in the fighter's accent colour
    var sash = up(hip, pose.torso, torsoLen * 0.16);
    stroke(ctx, hip, sash, lw * 1.7, lw * 1.5, seed + 31, def.accent);

    // ---- front limbs
    drawLeg(ctx, hip, pose.lF, thigh, shin, lw, ink, seed + 13);
    drawArm(ctx, chest, pose.aF, uArm, fArm, lw * 0.9, ink, seed + 5);

    // ---- head
    drawHead(ctx, headC, headR, b, ink, def, seed, pose.torso + pose.head);

    ctx.restore();
  }

  function drawArm(ctx, sh, ang, uLen, fLen, w, color, seed) {
    var elbow = limb(sh, ang[0], uLen);
    var hand = limb(elbow, ang[1], fLen);
    stroke(ctx, sh, elbow, w * 1.05, w * 0.85, seed, color);
    stroke(ctx, elbow, hand, w * 0.85, w * 0.6, seed + 1, color);
    blob(ctx, hand.x, hand.y, w * 1.05, seed + 2, color); // fist
  }

  function drawLeg(ctx, hip, ang, tLen, sLen, w, color, seed) {
    var knee = limb(hip, ang[0], tLen);
    var foot = limb(knee, ang[1], sLen);
    stroke(ctx, hip, knee, w * 1.25, w * 0.95, seed, color);
    stroke(ctx, knee, foot, w * 0.95, w * 0.7, seed + 1, color);
    // foot: a short flick forward
    var toe = { x: foot.x + w * 1.5, y: foot.y + w * 0.15 };
    stroke(ctx, foot, toe, w * 0.7, w * 0.3, seed + 2, color);
  }

  function drawHead(ctx, c, r, b, ink, def, seed, tilt) {
    blob(ctx, c.x, c.y, r, seed + 21, ink, 1.06);

    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(-tilt * D * 0.4);

    // hair / headgear — the main silhouette tell between fighters
    if (b.hair === "topknot") {
      blob(ctx, -r * 0.15, -r * 1.15, r * 0.42, seed + 22, ink);
      stroke(ctx, { x: -r * 0.1, y: -r * 0.9 }, { x: -r * 0.5, y: -r * 1.7 }, r * 0.16, r * 0.05, seed + 23, ink);
    } else if (b.hair === "spiky") {
      for (var i = 0; i < 4; i++) {
        var a0 = { x: -r * 0.5 + i * r * 0.34, y: -r * 0.5 };
        var a1 = { x: a0.x - r * 0.5 - i * 0.12, y: -r * (1.5 + i * 0.16) };
        stroke(ctx, a0, a1, r * 0.2, r * 0.02, seed + 24 + i, ink);
      }
    } else if (b.hair === "wild") {
      for (var j = 0; j < 6; j++) {
        var t = -0.9 + j * 0.36;
        var s0 = { x: r * t * 0.8, y: -r * 0.4 };
        var s1 = { x: r * t * 1.5, y: -r * (1.3 + Math.abs(t) * 0.5) };
        stroke(ctx, s0, s1, r * 0.22, r * 0.03, seed + 30 + j, ink);
      }
    } else if (b.hair === "veil") {
      // a hanging cloth behind the head
      ctx.beginPath();
      ctx.moveTo(-r * 0.2, -r * 0.9);
      ctx.quadraticCurveTo(-r * 2.1, -r * 0.2, -r * 1.3, r * 1.9);
      ctx.quadraticCurveTo(-r * 0.7, r * 0.5, -r * 0.1, r * 0.2);
      ctx.closePath();
      ctx.fillStyle = ink;
      ctx.fill();
    }

    // crest / face marking
    if (b.crest === "horns") {
      stroke(ctx, { x: -r * 0.45, y: -r * 0.75 }, { x: -r * 0.95, y: -r * 1.85 }, r * 0.2, r * 0.03, seed + 41, ink);
      stroke(ctx, { x: r * 0.45, y: -r * 0.75 }, { x: r * 0.95, y: -r * 1.85 }, r * 0.2, r * 0.03, seed + 42, ink);
    } else if (b.crest === "beak") {
      ctx.beginPath();
      ctx.moveTo(r * 0.35, -r * 0.1);
      ctx.lineTo(r * 1.65, r * 0.16);
      ctx.lineTo(r * 0.35, r * 0.45);
      ctx.closePath();
      ctx.fillStyle = def.accent;
      ctx.fill();
    } else if (b.crest === "mask") {
      ctx.fillStyle = pal.paper;
      ctx.globalAlpha = 0.9;
      ctx.fillRect(r * 0.05, -r * 0.28, r * 0.95, r * 0.3);
      ctx.globalAlpha = 1;
    }

    // the eye: a single paper-coloured slash. Reads at any size.
    if (b.crest !== "mask") {
      ctx.fillStyle = pal.paper;
      ctx.save();
      ctx.rotate(-0.16);
      ctx.fillRect(r * 0.16, -r * 0.3, r * 0.62, r * 0.17);
      ctx.restore();
    }
    ctx.restore();
  }

  // -------------------------------------------------------------------- FX
  /* Ink splat used for impacts — a core blob plus flung droplets. */
  function splat(ctx, x, y, r, seed, color, spread) {
    color = color || pal.ink;
    spread = spread || 1;
    blob(ctx, x, y, r, seed, color);
    for (var i = 0; i < 7; i++) {
      var a = wob(seed, 50 + i) * Math.PI;
      var d = r * (1.2 + Math.abs(wob(seed, 60 + i)) * 2.4) * spread;
      var rr = r * (0.12 + Math.abs(wob(seed, 70 + i)) * 0.3);
      blob(ctx, x + Math.cos(a) * d, y + Math.sin(a) * d * 0.8, rr, seed + i, color);
    }
  }

  /* The projectile: a comma-shaped ink bolt with a trailing tail. */
  function drawProjectile(ctx, x, y, dir, t, accent) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(dir, 1);
    var pulse = 1 + Math.sin(t * 0.5) * 0.09;
    // tail
    ctx.beginPath();
    ctx.moveTo(-6, -13 * pulse);
    ctx.quadraticCurveTo(-52, -5, -74, 2);
    ctx.quadraticCurveTo(-46, 6, -6, 13 * pulse);
    ctx.closePath();
    ctx.fillStyle = pal.inkWash;
    ctx.globalAlpha = 0.62;
    ctx.fill();
    ctx.globalAlpha = 1;
    // head
    blob(ctx, 0, 0, 17 * pulse, 3, pal.ink);
    blob(ctx, 5, -3, 8 * pulse, 9, accent || pal.seal);
    // droplets
    blob(ctx, -22, -12, 3.4, 11, pal.ink);
    blob(ctx, -30, 10, 2.8, 12, pal.ink);
    ctx.restore();
  }

  /* Sweeping arc behind the spin attack. */
  function drawSpinArc(ctx, x, y, dir, t, accent) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(dir, 1);
    ctx.rotate(t * 0.55);
    for (var i = 0; i < 3; i++) {
      ctx.globalAlpha = 0.4 - i * 0.11;
      ctx.beginPath();
      ctx.arc(0, 0, 52 + i * 13, 0.4, 2.6);
      ctx.lineWidth = 9 - i * 2.4;
      ctx.strokeStyle = i === 0 ? accent || pal.inkWash : pal.inkWash;
      ctx.lineCap = "round";
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  /* The super: a great breaking wave of ink. */
  function drawSuperWave(ctx, x, y, dir, t, accent) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(dir, 1);
    var g = Math.min(1, t / 12);
    ctx.globalAlpha = 0.9 * (1 - Math.max(0, (t - 20) / 16));
    ctx.beginPath();
    ctx.moveTo(-30, 60);
    ctx.quadraticCurveTo(60 * g, -10 * g, 190 * g, -120 * g);
    ctx.quadraticCurveTo(120 * g, 40, 150 * g, 90);
    ctx.quadraticCurveTo(40, 40, -30, 70);
    ctx.closePath();
    ctx.fillStyle = pal.ink;
    ctx.fill();
    for (var i = 0; i < 9; i++) {
      var d = i / 9;
      blob(ctx, 40 + d * 160 * g, -20 - d * 90 * g + wob(i, 3) * 18, 6 + wob(i, 4) * 4, i, i % 3 === 0 ? accent || pal.seal : pal.inkSoft);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  INK.Art = {
    v: 2, // bumped when the skeleton maths changes; handy for spotting stale caches
    poses: poses,
    lerpPose: lerpPose,
    drawFighter: drawFighter,
    splat: splat,
    blob: blob,
    stroke: stroke,
    drawProjectile: drawProjectile,
    drawSpinArc: drawSpinArc,
    drawSuperWave: drawSuperWave,
  };
})();
