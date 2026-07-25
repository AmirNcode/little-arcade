/* DRAGON FURY — art.js
 * 16-bit fighting-game character rendering, done with vectors instead of
 * sprite sheets. Each fighter is a skeleton posed by angle data (see `poses`)
 * and drawn limb-by-limb as an outlined, cel-shaded capsule: base colour, a
 * shadow lobe away from the light, a highlight lobe toward it, then a hard
 * dark outline — the same three-tone recipe a Capcom sprite artist used.
 *
 * Because pose data and drawing are separate, all four bodies share one pose
 * library and the game logic never knows what any of this looks like.
 *
 * Angle convention (degrees):
 *   limbs  0 = straight down, + rotates FORWARD (90 = horizontal forward)
 *   torso  0 = straight up,   + leans forward
 * Canvas y grows downward, so "down" adds to y and "up" subtracts.
 * Attaches to window.INK.Art.
 */
(function () {
  "use strict";
  var INK = (window.INK = window.INK || {});
  var pal = INK.pal;

  var D = Math.PI / 180;

  // -------------------------------------------------------------- geometry
  function limb(p, deg, len) {
    var a = deg * D;
    return { x: p.x + Math.sin(a) * len, y: p.y + Math.cos(a) * len };
  }
  function up(p, deg, len) {
    var a = deg * D;
    return { x: p.x + Math.sin(a) * len, y: p.y - Math.cos(a) * len };
  }
  function mix(a, b, t) {
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  }

  // ---------------------------------------------------------------- colour
  var hexCache = {};
  function rgb(hex) {
    if (hexCache[hex]) return hexCache[hex];
    var h = hex.replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var v = [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ];
    hexCache[hex] = v;
    return v;
  }
  function toHex(c) {
    function p(n) {
      n = Math.max(0, Math.min(255, Math.round(n)));
      return (n < 16 ? "0" : "") + n.toString(16);
    }
    return "#" + p(c[0]) + p(c[1]) + p(c[2]);
  }
  /* Darken/lighten a material — used to push far-side limbs back. */
  var matCache = {};
  function scaleMat(m, f, key) {
    if (!m) return null;
    var k = key + "|" + f;
    if (matCache[k]) return matCache[k];
    function s(hex) {
      var c = rgb(hex);
      return toHex([c[0] * f, c[1] * f, c[2] * f]);
    }
    var out = { base: s(m.base), hi: s(m.hi), lo: s(m.lo) };
    matCache[k] = out;
    return out;
  }
  /* Blend a material toward white for the hit flash. */
  function flashMat(m, t) {
    function s(hex) {
      var c = rgb(hex);
      return toHex([
        c[0] + (255 - c[0]) * t,
        c[1] + (255 - c[1]) * t,
        c[2] + (255 - c[2]) * t,
      ]);
    }
    return { base: s(m.base), hi: s(m.hi), lo: s(m.lo) };
  }

  // ------------------------------------------------------------- primitives
  /* A capsule from a to b with end radii wA/wB — the shape every limb is. */
  function capsule(ctx, a, b, wA, wB) {
    var dx = b.x - a.x,
      dy = b.y - a.y;
    var L = Math.hypot(dx, dy) || 0.0001;
    var ux = dx / L,
      uy = dy / L;
    var nx = -uy,
      ny = ux;
    var ang = Math.atan2(ny, nx);
    ctx.beginPath();
    ctx.moveTo(a.x + nx * wA, a.y + ny * wA);
    ctx.lineTo(b.x + nx * wB, b.y + ny * wB);
    ctx.arc(b.x, b.y, wB, ang, ang + Math.PI, true);
    ctx.lineTo(a.x - nx * wA, a.y - ny * wA);
    ctx.arc(a.x, a.y, wA, ang + Math.PI, ang + Math.PI * 2, true);
    ctx.closePath();
  }

  var LW = 2.6; // outline weight

  /* The workhorse: an outlined, three-tone limb. */
  function shadedLimb(ctx, a, b, wA, wB, m, L, outline) {
    if (!m) return;
    capsule(ctx, a, b, wA, wB);
    ctx.fillStyle = m.base;
    ctx.fill();

    ctx.save();
    ctx.clip();
    var ox = L.x * wA,
      oy = L.y * wA;
    // shadow lobe, pushed away from the light
    capsule(
      ctx,
      { x: a.x - ox * 0.75, y: a.y - oy * 0.75 },
      { x: b.x - ox * 0.75, y: b.y - oy * 0.75 },
      wA * 0.92,
      wB * 0.92
    );
    ctx.fillStyle = m.lo;
    ctx.fill();
    // highlight lobe, toward it
    capsule(
      ctx,
      { x: a.x + ox * 0.62, y: a.y + oy * 0.62 },
      { x: b.x + ox * 0.62, y: b.y + oy * 0.62 },
      wA * 0.5,
      wB * 0.5
    );
    ctx.fillStyle = m.hi;
    ctx.fill();
    ctx.restore();

    if (outline !== false) {
      capsule(ctx, a, b, wA, wB);
      ctx.lineWidth = LW;
      ctx.strokeStyle = pal.line;
      ctx.lineJoin = "round";
      ctx.stroke();
    }
  }

  /* A shaded ball — fists, joints, the skull. */
  function shadedBall(ctx, c, r, m, L, squash, outline) {
    squash = squash || 1;
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.scale(1, squash);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, 6.2832);
    ctx.fillStyle = m.base;
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.beginPath();
    ctx.arc(-L.x * r * 0.6, -L.y * r * 0.6, r * 0.95, 0, 6.2832);
    ctx.fillStyle = m.lo;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(L.x * r * 0.45, L.y * r * 0.45, r * 0.58, 0, 6.2832);
    ctx.fillStyle = m.hi;
    ctx.fill();
    ctx.restore();
    if (outline !== false) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, 6.2832);
      ctx.lineWidth = LW / squash;
      ctx.strokeStyle = pal.line;
      ctx.stroke();
    }
    ctx.restore();
  }

  function poly(ctx, pts, fill, stroke) {
    ctx.beginPath();
    for (var i = 0; i < pts.length; i++) {
      if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]);
      else ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.lineWidth = LW;
      ctx.lineJoin = "round";
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }

  // ------------------------------------------------------------ pose library
  /* hip = hip height factor, torso = lean, then absolute [upper, fore] arm
     and [thigh, shin] leg angles. F = the side facing the opponent. */
  function P(o) {
    return {
      hip: o.hip == null ? 1 : o.hip,
      torso: o.torso || 0,
      head: o.head || 0,
      aF: o.aF || [30, 100],
      aB: o.aB || [12, 62],
      lF: o.lF || [20, 6],
      lB: o.lB || [-22, -8],
      rot: o.rot || 0,
      lift: o.lift || 0,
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

    fireA: P({ hip: 0.9, torso: -10, aF: [-14, 44], aB: [-20, 52], lF: [24, 6], lB: [-30, -12] }),
    fireB: P({ hip: 0.88, torso: 18, aF: [86, 92], aB: [78, 88], lF: [30, 10], lB: [-34, -14] }),
    spinA: P({ hip: 0.86, torso: -14, aF: [40, 110], aB: [-30, 30], lF: [36, -18], lB: [-30, -12] }),
    spinB: P({ hip: 0.9, torso: 30, aF: [96, 96], aB: [-96, -80], lF: [70, 78], lB: [-60, -40] }),
    superA: P({ hip: 0.72, torso: -18, aF: [-20, 30], aB: [-26, 36], lF: [40, -14], lB: [-40, -18] }),
    superB: P({ hip: 0.84, torso: 26, aF: [92, 96], aB: [84, 90], lF: [46, 18], lB: [-44, -18] }),

    block: P({ hip: 0.94, torso: -6, aF: [46, 128], aB: [40, 118], lF: [14, 2], lB: [-26, -10] }),
    cblock: P({ hip: 0.58, torso: 4, aF: [52, 126], aB: [46, 120], lF: [48, -30], lB: [-46, 26] }),
    hit: P({ hip: 0.93, torso: -26, aF: [-30, 26], aB: [-40, 18], lF: [10, -4], lB: [-30, -14] }),
    chit: P({ hip: 0.58, torso: -16, aF: [-26, 30], aB: [-34, 22], lF: [46, -28], lB: [-44, 24] }),
    grab: P({ hip: 0.95, torso: 12, aF: [80, 84], aB: [72, 80], lF: [20, 6], lB: [-24, -8] }),
    thrown: P({ hip: 0.9, torso: 0, aF: [-60, -20], aB: [-70, -30], lF: [50, 20], lB: [20, -20], rot: -40 }),
    ko: P({ hip: 0.5, torso: -40, aF: [-70, -30], aB: [-80, -20], lF: [70, 30], lB: [40, 0], rot: -72 }),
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

  // ------------------------------------------------------------- the fighter
  function drawFighter(ctx, f, camX, floorY) {
    var def = f.def,
      b = def.build,
      s = def.size;
    var C = def.colors,
      kit = def.kit;
    var pose = f.pose || poses.idle;

    // materials, flashed white when they've just been hit
    var fl = f.flash > 0 ? Math.min(1, f.flash) * 0.75 : 0;
    function M(m) {
      if (!m) return null;
      return fl > 0 ? flashMat(m, fl) : m;
    }
    var skin = M(C.skin),
      cloth = M(C.cloth),
      trim = M(C.trim),
      hair = M(C.hair);
    var boot = M(C.boot),
      glove = M(C.glove);
    // the far-side limbs sit in the body's shadow
    var BK = 0.74;
    var skinB = scaleMat(skin, BK, def.id + "sk" + fl.toFixed(1));
    var clothB = scaleMat(cloth, BK, def.id + "cl" + fl.toFixed(1));
    var bootB = scaleMat(boot, BK, def.id + "bo" + fl.toFixed(1));
    var gloveB = scaleMat(glove, BK, def.id + "gl" + fl.toFixed(1));

    var legLen = 78 * s,
      torsoLen = b.torso * s,
      headR = b.head * s;
    var thigh = legLen * 0.52,
      shin = legLen * 0.5;
    var uArm = 30 * s,
      fArm = 29 * s;
    // Fighters in this genre are stocky, not lanky — thick limbs and a
    // strong shoulder-to-waist taper are most of what sells the silhouette.
    var w = b.limb * s * 0.95 * (b.bulk || 1); // limb half-width

    ctx.save();
    ctx.translate(f.x - camX, floorY - f.y - (pose.lift || 0) * s);
    ctx.scale(f.facing, 1);
    if (pose.rot) ctx.rotate(-pose.rot * D);
    if (f.alpha != null) ctx.globalAlpha = f.alpha;

    // Light comes from up-and-behind the camera; flip x so it stays put in
    // world space when the fighter turns around.
    var L = { x: -0.34 * f.facing, y: -0.72 };

    var hip = { x: 0, y: -legLen * pose.hip };
    var chest = up(hip, pose.torso, torsoLen);
    var neck = up(hip, pose.torso, torsoLen * 1.02);
    var headC = up(neck, pose.torso + pose.head, headR * 1.12);
    var shoulderW = 27 * s * (b.shoulder || 1);

    // limb materials by costume
    var armUpM = kit.sleeves === "long" || kit.sleeves === "short" ? cloth : skin;
    var armUpB = kit.sleeves === "long" || kit.sleeves === "short" ? clothB : skinB;
    /* Hands are their own treatment, so a heavy gauntlet doesn't swallow the
       whole forearm: bare | wrap (forearm+fist) | glove (fist) | cuff (band). */
    var hands = kit.hands || "bare";
    var armLoM =
      kit.sleeves === "long" ? cloth : hands === "wrap" ? glove || skin : skin;
    var armLoB =
      kit.sleeves === "long" ? clothB : hands === "wrap" ? gloveB || skinB : skinB;
    var fistM = hands === "bare" || hands === "cuff" ? skin : glove || skin;
    var fistB = hands === "bare" || hands === "cuff" ? skinB : gloveB || skinB;
    var cuffM = hands === "cuff" ? glove || trim : null;
    var cuffB = hands === "cuff" ? gloveB || trim : null;
    var thighM = kit.pants ? cloth : skin;
    var thighB = kit.pants ? clothB : skinB;
    var shinM = kit.pants === "long" ? cloth : skin;
    var shinB = kit.pants === "long" ? clothB : skinB;
    var footM = boot || skin;
    var footB = bootB || skinB;

    // ---- far arm + far leg (behind the torso)
    drawArm(ctx, chest, shoulderW, pose.aB, uArm, fArm, w, armUpB, armLoB, fistB, cuffB, L, -1);
    drawLeg(ctx, hip, pose.lB, thigh, shin, w, thighB, shinB, footB, L, -1);

    // ---- torso
    drawTorso(ctx, hip, chest, shoulderW, w, cloth, skin, trim, kit, L, s);

    // ---- near leg + near arm
    drawLeg(ctx, hip, pose.lF, thigh, shin, w, thighM, shinM, footM, L, 1);
    drawArm(ctx, chest, shoulderW, pose.aF, uArm, fArm, w, armUpM, armLoM, fistM, cuffM, L, 1);

    // ---- head last, on top
    drawHead(ctx, headC, headR, pose.torso + pose.head, skin, hair, cloth, trim, kit, L, s);

    ctx.restore();
  }

  function drawArm(ctx, chest, shoulderW, ang, uLen, fLen, w, mUp, mLo, mHand, mCuff, L, side) {
    var sh = { x: chest.x + shoulderW * 0.15 * side, y: chest.y + w * 0.3 };
    var elbow = limb(sh, ang[0], uLen);
    var hand = limb(elbow, ang[1], fLen);
    shadedLimb(ctx, sh, elbow, w * 1.18, w * 0.86, mUp, L);
    shadedLimb(ctx, elbow, hand, w * 0.9, w * 0.66, mLo, L);
    if (mCuff) {
      // a band at the wrist rather than armour over the whole forearm
      var back = { x: hand.x + (elbow.x - hand.x) * 0.34, y: hand.y + (elbow.y - hand.y) * 0.34 };
      shadedLimb(ctx, back, hand, w * 0.86, w * 0.8, mCuff, L);
    }
    // fist
    shadedBall(ctx, hand, w * 0.95, mHand, L, 1);
    // knuckle crease
    ctx.save();
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.moveTo(hand.x - w * 0.5, hand.y - w * 0.15);
    ctx.lineTo(hand.x + w * 0.5, hand.y - w * 0.35);
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = pal.line;
    ctx.stroke();
    ctx.restore();
  }

  function drawLeg(ctx, hip, ang, tLen, sLen, w, mThigh, mShin, mFoot, L, side) {
    var h = { x: hip.x + w * 0.5 * side, y: hip.y };
    var knee = limb(h, ang[0], tLen);
    var foot = limb(knee, ang[1], sLen);
    shadedLimb(ctx, h, knee, w * 1.55, w * 1.02, mThigh, L);
    shadedLimb(ctx, knee, foot, w * 1.02, w * 0.72, mShin, L);
    // foot: a wedge pointing forward
    var toe = { x: foot.x + w * 2.0, y: foot.y + w * 0.1 };
    shadedLimb(ctx, foot, toe, w * 0.82, w * 0.5, mFoot, L);
  }

  function drawTorso(ctx, hip, chest, shoulderW, w, cloth, skin, trim, kit, L, s) {
    // the body block: narrow at the waist, wide at the shoulders
    var bare = kit.sleeves === "none" && !kit.hood;
    var body = bare ? skin : cloth;
    shadedLimb(ctx, hip, chest, w * 1.5, shoulderW, body, L);

    // bare chest gets a pectoral line; a gi gets its lapels
    if (bare) {
      ctx.save();
      ctx.globalAlpha = 0.4;
      ctx.beginPath();
      var m = mix(hip, chest, 0.58);
      ctx.moveTo(m.x - w * 0.2, m.y - w * 0.3);
      ctx.lineTo(m.x + w * 0.2, m.y + w * 1.1);
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = pal.line;
      ctx.stroke();
      ctx.restore();
    } else {
      var top = mix(hip, chest, 0.92),
        low = mix(hip, chest, 0.2);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(top.x + w * 0.1, top.y);
      ctx.lineTo(low.x + w * 0.4, low.y);
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = pal.line;
      ctx.globalAlpha = 0.75;
      ctx.stroke();
      ctx.restore();
    }

    // belt / sash
    var beltAt = mix(hip, chest, 0.16);
    var beltDir = { x: chest.x - hip.x, y: chest.y - hip.y };
    var bl = Math.hypot(beltDir.x, beltDir.y) || 1;
    var bn = { x: -beltDir.y / bl, y: beltDir.x / bl };
    shadedLimb(
      ctx,
      { x: beltAt.x - bn.x * w * 1.7, y: beltAt.y - bn.y * w * 1.7 },
      { x: beltAt.x + bn.x * w * 1.7, y: beltAt.y + bn.y * w * 1.7 },
      w * 0.55,
      w * 0.55,
      trim,
      L
    );

    if (kit.scarf) {
      // a scarf whipping backward from the neck
      var n = mix(hip, chest, 1.0);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(n.x, n.y);
      ctx.quadraticCurveTo(n.x - 26 * s, n.y - 6 * s, n.x - 44 * s, n.y + 14 * s);
      ctx.quadraticCurveTo(n.x - 26 * s, n.y + 6 * s, n.x, n.y + 9 * s);
      ctx.closePath();
      ctx.fillStyle = kit.scarf;
      ctx.fill();
      ctx.lineWidth = LW;
      ctx.strokeStyle = pal.line;
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawHead(ctx, c, r, tilt, skin, hair, cloth, trim, kit, L, s) {
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(-tilt * D * 0.35);

    // skull
    shadedBall(ctx, { x: 0, y: 0 }, r, skin, L, 1.08);
    // jaw
    shadedBall(ctx, { x: r * 0.22, y: r * 0.5 }, r * 0.62, skin, L, 0.86, false);

    // The hood goes OVER the skull, leaving only the face open — drawn
    // behind it, a bald head poked out of the top.
    if (kit.hood) {
      ctx.beginPath();
      ctx.moveTo(r * 0.62, -r * 0.28);
      ctx.quadraticCurveTo(r * 0.55, -r * 1.35, -r * 0.35, -r * 1.32);
      ctx.quadraticCurveTo(-r * 1.5, -r * 1.25, -r * 1.32, -r * 0.1);
      ctx.quadraticCurveTo(-r * 1.2, r * 1.15, -r * 0.45, r * 1.3);
      ctx.lineTo(r * 0.2, r * 1.25);
      ctx.quadraticCurveTo(-r * 0.45, r * 0.5, -r * 0.2, -r * 0.25);
      ctx.quadraticCurveTo(r * 0.05, -r * 0.72, r * 0.62, -r * 0.28);
      ctx.closePath();
      ctx.fillStyle = cloth.base;
      ctx.fill();
      ctx.lineWidth = LW;
      ctx.strokeStyle = pal.line;
      ctx.stroke();
      // inner shadow where the hood overhangs the brow
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.moveTo(r * 0.55, -r * 0.35);
      ctx.quadraticCurveTo(r * 0.1, -r * 0.72, -r * 0.2, -r * 0.2);
      ctx.lineTo(-r * 0.05, -r * 0.05);
      ctx.quadraticCurveTo(r * 0.15, -r * 0.45, r * 0.6, -r * 0.16);
      ctx.closePath();
      ctx.fillStyle = cloth.lo;
      ctx.fill();
      ctx.restore();
    }

    // hair
    if (kit.hairStyle === "short") {
      ctx.beginPath();
      ctx.moveTo(-r * 1.02, r * 0.12);
      ctx.quadraticCurveTo(-r * 1.1, -r * 1.15, r * 0.15, -r * 1.08);
      ctx.quadraticCurveTo(r * 0.95, -r * 0.95, r * 0.92, -r * 0.3);
      ctx.quadraticCurveTo(r * 0.5, -r * 0.72, -r * 0.25, -r * 0.6);
      ctx.quadraticCurveTo(-r * 0.8, -r * 0.5, -r * 1.02, r * 0.12);
      ctx.closePath();
      ctx.fillStyle = hair.base;
      ctx.fill();
      ctx.lineWidth = LW;
      ctx.strokeStyle = pal.line;
      ctx.stroke();
    } else if (kit.hairStyle === "spiky") {
      ctx.beginPath();
      ctx.moveTo(-r * 1.0, r * 0.1);
      for (var i = 0; i < 5; i++) {
        var t0 = -1 + (i / 5) * 2,
          t1 = -1 + ((i + 1) / 5) * 2;
        ctx.lineTo(r * (t0 * 0.9 - 0.25), -r * (1.05 + (i % 2) * 0.55));
        ctx.lineTo(r * (t1 * 0.9 - 0.05), -r * 0.55);
      }
      ctx.lineTo(r * 0.95, r * 0.1);
      ctx.closePath();
      ctx.fillStyle = hair.base;
      ctx.fill();
      ctx.lineWidth = LW;
      ctx.strokeStyle = pal.line;
      ctx.stroke();
    } else if (kit.hairStyle === "wild") {
      // a mane swept BACKWARD off the skull — sweeping it upward turned the
      // silhouette into a crown and fought with the horns
      ctx.beginPath();
      ctx.moveTo(r * 0.55, -r * 0.85);
      ctx.quadraticCurveTo(-r * 0.4, -r * 1.35, -r * 1.15, -r * 0.95);
      ctx.lineTo(-r * 1.95, -r * 1.25);
      ctx.lineTo(-r * 1.5, -r * 0.5);
      ctx.lineTo(-r * 2.25, -r * 0.15);
      ctx.lineTo(-r * 1.45, r * 0.25);
      ctx.lineTo(-r * 1.95, r * 0.95);
      ctx.quadraticCurveTo(-r * 1.0, r * 0.55, -r * 0.85, r * 0.15);
      ctx.quadraticCurveTo(-r * 1.05, -r * 0.5, r * 0.55, -r * 0.85);
      ctx.closePath();
      ctx.fillStyle = hair.base;
      ctx.fill();
      ctx.lineWidth = LW;
      ctx.strokeStyle = pal.line;
      ctx.stroke();
    }

    // horns
    if (kit.horns) {
      [-1, 1].forEach(function (sgn, idx) {
        ctx.beginPath();
        var bx = sgn < 0 ? -r * 0.62 : r * 0.5;
        ctx.moveTo(bx - r * 0.2, -r * 0.72);
        ctx.quadraticCurveTo(bx + sgn * r * 0.45, -r * 1.6, bx + sgn * r * 0.15, -r * 2.05);
        ctx.quadraticCurveTo(bx - sgn * r * 0.1, -r * 1.4, bx + r * 0.24, -r * 0.66);
        ctx.closePath();
        ctx.fillStyle = kit.horns;
        ctx.fill();
        ctx.lineWidth = LW;
        ctx.strokeStyle = pal.line;
        ctx.stroke();
      });
    }

    // headband, tails streaming back
    if (kit.headband) {
      ctx.beginPath();
      ctx.rect(-r * 1.02, -r * 0.62, r * 2.02, r * 0.42);
      ctx.fillStyle = kit.headband;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = pal.line;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-r * 0.95, -r * 0.55);
      ctx.quadraticCurveTo(-r * 2.0, -r * 0.5, -r * 2.5, r * 0.35);
      ctx.quadraticCurveTo(-r * 1.7, -r * 0.1, -r * 0.95, -r * 0.16);
      ctx.closePath();
      ctx.fillStyle = kit.headband;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = pal.line;
      ctx.stroke();
    }

    // face — brow, eye, mouth. Small, but it reads.
    var eyeX = r * 0.34,
      eyeY = -r * 0.06;
    if (kit.mask) {
      // masked: only a hard eye-slit shows
      ctx.beginPath();
      ctx.moveTo(-r * 0.95, r * 0.06);
      ctx.quadraticCurveTo(r * 0.2, r * 0.25, r * 0.95, r * 0.02);
      ctx.lineTo(r * 0.9, r * 1.0);
      ctx.quadraticCurveTo(r * 0.1, r * 1.25, -r * 0.85, r * 0.85);
      ctx.closePath();
      ctx.fillStyle = cloth.base;
      ctx.fill();
      ctx.lineWidth = LW;
      ctx.strokeStyle = pal.line;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(eyeX, eyeY - r * 0.1, r * 0.3, r * 0.15, -0.16, 0, 6.2832);
      ctx.fillStyle = pal.white;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(eyeX + r * 0.1, eyeY - r * 0.1, r * 0.1, 0, 6.2832);
      ctx.fillStyle = pal.line;
      ctx.fill();
    } else {
      // brow
      ctx.beginPath();
      ctx.moveTo(r * 0.02, -r * 0.34);
      ctx.lineTo(r * 0.72, -r * 0.18);
      ctx.lineWidth = 3;
      ctx.lineCap = "round";
      ctx.strokeStyle = pal.line;
      ctx.stroke();
      // eye
      ctx.beginPath();
      ctx.ellipse(eyeX + r * 0.08, eyeY + r * 0.12, r * 0.24, r * 0.16, -0.1, 0, 6.2832);
      ctx.fillStyle = pal.white;
      ctx.fill();
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = pal.line;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(eyeX + r * 0.16, eyeY + r * 0.12, r * 0.1, 0, 6.2832);
      ctx.fillStyle = pal.line;
      ctx.fill();
      // mouth
      ctx.beginPath();
      ctx.moveTo(r * 0.24, r * 0.62);
      ctx.lineTo(r * 0.66, r * 0.56);
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = pal.line;
      ctx.stroke();
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------------- FX
  /* Impact burst — a jagged star, the way a 2D fighter punctuates a hit. */
  function splat(ctx, x, y, r, seed, color, spread) {
    color = color || pal.gold;
    var N = 9;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(seed * 0.7);
    ctx.beginPath();
    for (var i = 0; i < N * 2; i++) {
      var a = (i / (N * 2)) * Math.PI * 2;
      var rr = i % 2 === 0 ? r * 1.5 : r * 0.55;
      var px = Math.cos(a) * rr,
        py = Math.sin(a) * rr * 0.86;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = pal.line;
    ctx.stroke();
    // hot core
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.5, 0, 6.2832);
    ctx.fillStyle = pal.white;
    ctx.fill();
    ctx.restore();
  }

  function blob(ctx, x, y, r, seed, color) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 6.2832);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function stroke(ctx, a, b, w0, w1, seed, color) {
    capsule(ctx, a, b, w0, w1);
    ctx.fillStyle = color;
    ctx.fill();
  }

  /* The projectile: a layered energy sphere with a comet tail. */
  function drawProjectile(ctx, x, y, dir, t, accent) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(dir, 1);
    var pulse = 1 + Math.sin(t * 0.45) * 0.1;
    // tail
    ctx.beginPath();
    ctx.moveTo(-4, -14 * pulse);
    ctx.quadraticCurveTo(-56, -6, -84, 1);
    ctx.quadraticCurveTo(-52, 7, -4, 14 * pulse);
    ctx.closePath();
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = accent || pal.blue;
    ctx.fill();
    ctx.globalAlpha = 1;
    // sphere
    ctx.beginPath();
    ctx.arc(0, 0, 20 * pulse, 0, 6.2832);
    ctx.fillStyle = accent || pal.blue;
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = pal.line;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-3, -3, 11 * pulse, 0, 6.2832);
    ctx.fillStyle = pal.white;
    ctx.globalAlpha = 0.92;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  /* Sweeping arcs behind the spin attack. */
  function drawSpinArc(ctx, x, y, dir, t, accent) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(dir, 1);
    ctx.rotate(t * 0.5);
    for (var i = 0; i < 3; i++) {
      ctx.globalAlpha = 0.55 - i * 0.15;
      ctx.beginPath();
      ctx.arc(0, 0, 54 + i * 14, 0.3, 2.7);
      ctx.lineWidth = 11 - i * 3;
      ctx.strokeStyle = i === 0 ? pal.white : accent || pal.gold;
      ctx.lineCap = "round";
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  /* The super: a widening energy blast. */
  function drawSuperWave(ctx, x, y, dir, t, accent) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(dir, 1);
    var g = Math.min(1, t / 10);
    var fade = 1 - Math.max(0, (t - 22) / 16);
    ctx.globalAlpha = Math.max(0, fade);
    // core beam
    ctx.beginPath();
    ctx.moveTo(0, -18 * g);
    ctx.quadraticCurveTo(120 * g, -70 * g, 250 * g, -40 * g);
    ctx.quadraticCurveTo(150 * g, 0, 250 * g, 44 * g);
    ctx.quadraticCurveTo(120 * g, 70 * g, 0, 18 * g);
    ctx.closePath();
    ctx.fillStyle = accent || pal.blue;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = pal.line;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -9 * g);
    ctx.quadraticCurveTo(120 * g, -30 * g, 210 * g, -12 * g);
    ctx.quadraticCurveTo(120 * g, 6 * g, 0, 9 * g);
    ctx.closePath();
    ctx.fillStyle = pal.white;
    ctx.fill();
    // sparks
    for (var i = 0; i < 7; i++) {
      var d = i / 7;
      ctx.beginPath();
      ctx.arc(30 + d * 220 * g, Math.sin(i * 2.1 + t * 0.2) * 46 * g, 4 + (i % 3), 0, 6.2832);
      ctx.fillStyle = i % 2 ? pal.gold : pal.white;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  INK.Art = {
    v: 3, // bumped when the render style changes; catches stale caches
    poses: poses,
    lerpPose: lerpPose,
    drawFighter: drawFighter,
    splat: splat,
    blob: blob,
    stroke: stroke,
    capsule: capsule,
    shadedLimb: shadedLimb,
    shadedBall: shadedBall,
    drawProjectile: drawProjectile,
    drawSpinArc: drawSpinArc,
    drawSuperWave: drawSuperWave,
  };
})();
