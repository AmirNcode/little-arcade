/* HELLBOUND — art-sprites.js
 * Procedural sprite sheet: imps, fireballs, pickups, the shotgun the player
 * carries and the status-bar mug. Everything is baked at load time into raw
 * RGBA buffers ({w,h,data}) because the raycaster composites pixels directly
 * rather than blitting canvases. Alpha 0 marks transparency.
 * Attaches to window.HELL.ArtSprites. Depends on config.js.
 */
(function () {
  "use strict";
  var HELL = (window.HELL = window.HELL || {});
  var px = HELL.px;
  var pal = HELL.pal;

  // ------------------------------------------------------------------ light
  /* One key light: in front of the sprite, above it, a little to its left.
     Every volume helper below shades against this vector so the whole sheet
     agrees on where the sun (such as it is, down here) comes from. */
  var LX = -0.40,
    LY = -0.60,
    LZ = 0.69;

  // ----------------------------------------------------------------- colours
  var C = {
    hide: pal.imp,
    hideDark: pal.impDark,
    belly: px.shade(pal.imp, 1.26),
    claw: pal.bone,
    clawDark: pal.boneDark,
    ember: pal.ember,
    emberHot: pal.emberHot,
    blood: pal.blood,
    bloodDark: pal.bloodDark,
    gore: [104, 26, 24],
    ink: [16, 9, 11],
    wood: pal.rust,
    woodDark: pal.rustDark,
    steel: pal.steel,
    steelDark: pal.steelDark,
    brass: [186, 146, 58],
    glove: px.shade(pal.green, 0.5),
    smoke: [96, 92, 92],
    skin: [198, 152, 112],
    skinDark: [136, 96, 68],
    hair: [98, 60, 30],
    hairDark: [54, 32, 16],
    white: [232, 228, 214],
    pupil: [26, 22, 28],
  };

  // ------------------------------------------------------------- primitives
  function put(im, x, y, c, a) {
    px.set(
      im,
      Math.round(x),
      Math.round(y),
      c[0],
      c[1],
      c[2],
      a === undefined ? 255 : a
    );
  }

  function mix(a, b, t) {
    return [
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
    ];
  }

  function litCol(c, f, lo, hi) {
    return px.shade(c, lo + (hi - lo) * (0.5 + 0.5 * f));
  }

  /* Lit ellipsoid — the workhorse for heads, torsos, gore lumps. */
  function blob(im, cx, cy, rx, ry, c, lo, hi) {
    lo = lo === undefined ? 0.52 : lo;
    hi = hi === undefined ? 1.3 : hi;
    var x0 = Math.floor(cx - rx),
      x1 = Math.ceil(cx + rx);
    var y0 = Math.floor(cy - ry),
      y1 = Math.ceil(cy + ry);
    for (var y = y0; y <= y1; y++) {
      for (var x = x0; x <= x1; x++) {
        var dx = (x + 0.5 - cx) / rx,
          dy = (y + 0.5 - cy) / ry;
        var d2 = dx * dx + dy * dy;
        if (d2 > 1) continue;
        var nz = Math.sqrt(1 - d2);
        var col = litCol(c, LX * dx + LY * dy + LZ * nz, lo, hi);
        px.set(im, x, y, col[0], col[1], col[2], 255);
      }
    }
  }

  /* Lit tapered capsule — limbs, horns, claws, bone shards. */
  function limb(im, ax, ay, bx, by, ra, rb, c, lo, hi) {
    lo = lo === undefined ? 0.48 : lo;
    hi = hi === undefined ? 1.26 : hi;
    var vx = bx - ax,
      vy = by - ay;
    var len2 = vx * vx + vy * vy;
    if (len2 < 1e-6) len2 = 1e-6;
    var mr = Math.max(ra, rb);
    var x0 = Math.floor(Math.min(ax, bx) - mr),
      x1 = Math.ceil(Math.max(ax, bx) + mr);
    var y0 = Math.floor(Math.min(ay, by) - mr),
      y1 = Math.ceil(Math.max(ay, by) + mr);
    for (var y = y0; y <= y1; y++) {
      for (var x = x0; x <= x1; x++) {
        var qx = x + 0.5,
          qy = y + 0.5;
        var t = ((qx - ax) * vx + (qy - ay) * vy) / len2;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        var r = ra + (rb - ra) * t;
        if (r <= 0.05) continue;
        var ox = qx - (ax + vx * t),
          oy = qy - (ay + vy * t);
        var d = Math.sqrt(ox * ox + oy * oy);
        if (d > r) continue;
        var u = d / r;
        var s = 1 - u * u;
        var nz = Math.sqrt(s > 0 ? s : 0);
        var inv = d > 0.0001 ? u / d : 0;
        var col = litCol(c, LX * ox * inv + LY * oy * inv + LZ * nz, lo, hi);
        px.set(im, x, y, col[0], col[1], col[2], 255);
      }
    }
  }

  /* Flat rectangle — hard mechanical edges (gun plates, HUD features). */
  function bar(im, x, y, w, h, c, a) {
    px.rect(
      im,
      Math.round(x),
      Math.round(y),
      Math.round(w),
      Math.round(h),
      c[0],
      c[1],
      c[2],
      a === undefined ? 255 : a
    );
  }

  /* Vertical tapered cylinder — gun barrels and fore-ends in perspective.
     Shaded across x only, so it reads as a tube pointing away from you. */
  function tube(im, cx, y0, y1, w0, w1, c, lo, hi, depth) {
    lo = lo === undefined ? 0.44 : lo;
    hi = hi === undefined ? 1.36 : hi;
    var a = Math.round(y0),
      b = Math.round(y1);
    for (var y = a; y < b; y++) {
      var t = (y - a) / (b - a || 1);
      var hw = (w0 + (w1 - w0) * t) * 0.5;
      if (hw < 0.5) continue;
      var dep = depth === undefined ? 1 : 0.74 + depth * 0.26 * t;
      for (var x = Math.floor(cx - hw); x <= Math.ceil(cx + hw); x++) {
        var u = (x + 0.5 - cx) / hw;
        if (u < -1 || u > 1) continue;
        var s = 1 - u * u;
        var col = litCol(c, LX * u + LZ * Math.sqrt(s > 0 ? s : 0), lo, hi);
        px.set(im, x, y, col[0] * dep, col[1] * dep, col[2] * dep, 255);
      }
    }
  }

  /* Darken (or recolour) every opaque pixel that touches transparency, which
     is what gives these sprites their hard 90s silhouette. */
  function rim(im, f, col) {
    var w = im.w,
      h = im.h,
      d = im.data,
      hits = [],
      x,
      y,
      i;
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        i = (y * w + x) << 2;
        if (d[i + 3] === 0) continue;
        if (
          x === 0 ||
          d[i - 1] === 0 ||
          x === w - 1 ||
          d[i + 7] === 0 ||
          y === 0 ||
          d[i - (w << 2) + 3] === 0 ||
          y === h - 1 ||
          d[i + (w << 2) + 3] === 0
        )
          hits.push(i);
      }
    }
    for (var k = 0; k < hits.length; k++) {
      i = hits[k];
      if (col) {
        d[i] = col[0];
        d[i + 1] = col[1];
        d[i + 2] = col[2];
      } else {
        d[i] = d[i] * f;
        d[i + 1] = d[i + 1] * f;
        d[i + 2] = d[i + 2] * f;
      }
    }
  }

  /* Recolour random already-opaque pixels: hide mottling, wood grain, rust. */
  function speck(im, rnd, x0, y0, x1, y1, c, n) {
    for (var k = 0; k < n; k++) {
      var x = Math.round(x0 + (x1 - x0) * rnd());
      var y = Math.round(y0 + (y1 - y0) * rnd());
      if (x < 0 || y < 0 || x >= im.w || y >= im.h) continue;
      if (im.data[((y * im.w + x) << 2) + 3] === 0) continue;
      px.set(im, x, y, c[0], c[1], c[2], 255);
    }
  }

  /* Blood, sprayed wherever it lands (opaque or not). */
  function spray(im, rnd, cx, cy, rad, n, squashY) {
    squashY = squashY === undefined ? 0.85 : squashY;
    for (var k = 0; k < n; k++) {
      var a = rnd() * Math.PI * 2;
      var r = Math.pow(rnd(), 0.55) * rad;
      var x = cx + Math.cos(a) * r,
        y = cy + Math.sin(a) * r * squashY;
      put(im, x, y, rnd() < 0.55 ? C.blood : C.bloodDark);
      if (rnd() < 0.28) put(im, x + 1, y, C.bloodDark);
    }
  }

  // ======================================================================
  //  IMP  (40 x 56)
  // ======================================================================
  var IMP_W = 40,
    IMP_H = 56;

  /* Build a full pose record from a sparse override object. Joint heights are
     derived from the hip so `sink` / `squash` can crumple the whole rig. */
  function impPose(o) {
    var P = {
      cx: 20,
      gy: 53,
      lean: 0,
      sink: 0,
      squash: 1,
      bob: 0,
      legs: [
        { s: 0, l: 0 },
        { s: 0, l: 0 },
      ],
      arms: [
        { raise: 0, reach: 0, out: 0 },
        { raise: 0, reach: 0, out: 0 },
      ],
      head: { dx: 0, dy: 0 },
      mouth: 0,
      glow: 0,
      glowSide: 1,
      seed: 7,
    };
    if (o) for (var k in o) P[k] = o[k];
    var hip = 34 + P.sink;
    P.hipY = hip + P.bob;
    P.chestY = hip - 8.5 * P.squash + P.bob;
    P.shoulderY = hip - 14.0 * P.squash + P.bob;
    P.headY = hip - 22.5 * P.squash + P.bob;
    return P;
  }

  function impLeg(im, P, side) {
    var sd = side === 0 ? -1 : 1;
    var g = P.legs[side];
    var lift = g.l,
      sw = g.s;
    var hipX = P.cx + sd * 4.2 + P.lean * 0.3,
      hipY = P.hipY;
    var span = P.gy - hipY;
    if (span < 4) span = 4;
    // digitigrade: knee kicks outward, hock tucks back in, talons on the floor
    var kneeX = P.cx + sd * (6.8 + 1.3 * lift);
    var kneeY = hipY + span * 0.42 - 3.2 * lift;
    var ankX = P.cx + sd * (4.4 - 1.2 * lift) + sw * 1.5;
    var ankY = hipY + span * 0.82 - 5.0 * lift;
    var footX = P.cx + sd * 4.2 + sw * 3.0;
    var footY = P.gy - 1 - 5.4 * lift;
    limb(im, hipX, hipY, kneeX, kneeY, 4.4, 3.1, C.hide);
    limb(im, kneeX, kneeY, ankX, ankY, 3.0, 2.1, C.hide);
    limb(im, ankX, ankY, footX, footY - 1.4, 2.1, 2.3, C.hideDark, 0.55, 1.2);
    // splayed talons
    limb(
      im,
      footX - sd * 1.8,
      footY - 1.6,
      footX + sd * 2.6,
      footY - 0.6,
      2.3,
      1.9,
      C.hideDark,
      0.55,
      1.25
    );
    for (var t = -1; t <= 1; t++) {
      var tx = footX + t * 2.3 + sd * 0.5;
      limb(im, tx, footY - 1.6, tx + t * 1.1, footY + 1.3, 1.2, 0.5, C.claw, 0.62, 1.3);
    }
  }

  function impClaw(im, x, y, sd, scale) {
    blob(im, x, y, 2.4 * scale, 2.2 * scale, C.hideDark, 0.6, 1.25);
    for (var i = -1; i <= 1; i++) {
      var ax = x + i * 1.5 * scale + sd * 0.4;
      limb(
        im,
        ax,
        y + 0.8 * scale,
        ax + i * 1.6 * scale,
        y + 3.4 * scale,
        1.1 * scale,
        0.4,
        C.claw,
        0.6,
        1.35
      );
    }
  }

  function impArm(im, P, side) {
    var sd = side === 0 ? -1 : 1;
    var a = P.arms[side];
    var raise = a.raise || 0,
      reach = a.reach || 0,
      out = a.out || 0;
    var shX = P.cx + P.lean + sd * 7.6,
      shY = P.shoulderY;
    var elbX = P.cx + P.lean + sd * (11.2 + 1.8 * out - 2.2 * reach);
    var elbY = shY + 7.6 - 7.2 * raise;
    var hndX = P.cx + P.lean + sd * (9.6 + 1.4 * out - 6.2 * reach);
    var hndY = shY + 15.6 - 12.4 * raise + 3.4 * reach;
    var rr = 2.0 + 1.4 * reach;
    limb(im, shX, shY, elbX, elbY, 3.6, 2.7, C.hide);
    limb(im, elbX, elbY, hndX, hndY, 2.7, rr, C.hide);
    impClaw(im, hndX, hndY, sd, 1 + 0.7 * reach);
    a.hx = hndX;
    a.hy = hndY;
  }

  function impHorn(im, x, y, sd) {
    limb(im, x, y, x + sd * 2.4, y - 4.2, 2.4, 1.6, C.hideDark, 0.6, 1.5);
    limb(im, x + sd * 2.4, y - 4.2, x + sd * 4.4, y - 7.4, 1.6, 0.5, C.clawDark, 0.7, 1.7);
  }

  function impHead(im, P) {
    var hx = P.cx + P.lean * 1.25 + P.head.dx,
      hy = P.headY + P.head.dy;
    var m = P.mouth;
    // snout, then cranium over it
    blob(im, hx, hy + 3.4, 5.0, 3.9, C.hide);
    blob(im, hx, hy, 6.6, 5.8, C.hide);
    // heavy brow ridge
    blob(im, hx, hy - 1.6, 6.0, 2.0, px.shade(pal.imp, 0.72), 0.7, 1.15);
    impHorn(im, hx - 4.4, hy - 3.4, -1);
    impHorn(im, hx + 4.4, hy - 3.4, 1);
    // ember eyes under the brow
    var ex = 3.0;
    for (var i = -1; i <= 1; i += 2) {
      blob(im, hx + i * ex, hy + 0.6, 2.2, 1.7, [40, 12, 8], 0.9, 1.0);
      blob(im, hx + i * ex, hy + 0.6, 1.6, 1.2, C.ember, 0.95, 1.15);
      put(im, hx + i * ex - 0.3, hy + 0.3, C.emberHot);
      put(im, hx + i * ex + 0.7, hy + 0.3, C.emberHot);
    }
    // maw
    if (m > 0.05) {
      var mw = 3.0 + 1.0 * m,
        mh = 0.9 + 2.4 * m;
      blob(im, hx, hy + 4.4, mw, mh, [34, 8, 8], 0.95, 1.05);
      for (var t = -2; t <= 2; t++) {
        put(im, hx + t * 1.4, hy + 4.4 - mh + 0.6, C.claw);
        if (m > 0.5) put(im, hx + t * 1.4 + 0.7, hy + 4.4 + mh - 0.8, C.clawDark);
      }
    } else {
      bar(im, hx - 3, hy + 4, 6, 1, [40, 12, 10]);
      put(im, hx - 2, hy + 3, C.claw);
      put(im, hx + 1, hy + 3, C.claw);
    }
  }

  function drawImp(im, P) {
    var rnd = HELL.rng(P.seed);
    var cx = P.cx + P.lean;
    impLeg(im, P, 0);
    impLeg(im, P, 1);
    // torso: back hump behind, shoulders, ribcage, pale belly plates
    blob(im, cx, P.shoulderY - 2.4, 8.4, 4.6, px.shade(pal.imp, 0.74), 0.65, 1.1);
    blob(im, P.cx + P.lean * 0.4, P.hipY - 1.5, 7.4, 5.6, C.hide);
    blob(im, cx - 6.4, P.shoulderY - 0.6, 5.0, 4.4, C.hide);
    blob(im, cx + 6.4, P.shoulderY - 0.6, 5.0, 4.4, C.hide);
    blob(im, cx, P.chestY, 8.6, 7.6, C.hide);
    blob(im, cx + 0.4, P.chestY + 2.4, 4.6, 5.6, C.belly, 0.6, 1.25);
    for (var s = 0; s < 4; s++) {
      bar(im, cx - 4, P.chestY - 1.4 + s * 2.6, 9, 1, px.shade(pal.imp, 0.62));
    }
    // shoulder spikes: silhouette matters more than anatomy
    for (var i = -1; i <= 1; i += 2) {
      limb(
        im,
        cx + i * 7.4,
        P.shoulderY - 2.4,
        cx + i * 10.0,
        P.shoulderY - 7.4,
        1.9,
        0.4,
        C.clawDark,
        0.65,
        1.6
      );
    }
    impArm(im, P, 0);
    impArm(im, P, 1);
    impHead(im, P);
    speck(im, rnd, cx - 9, P.chestY - 8, cx + 9, P.hipY + 4, px.shade(pal.imp, 0.66), 26);
    speck(im, rnd, cx - 9, P.chestY - 8, cx + 9, P.hipY + 4, px.shade(pal.imp, 1.35), 14);
    return P;
  }

  /* Ember charging in (or leaving) a claw. */
  function impGlow(im, x, y, r) {
    blob(im, x, y, r * 1.5, r * 1.5, mix(C.ember, C.blood, 0.45), 0.9, 1.1);
    blob(im, x, y, r, r, C.ember, 0.92, 1.12);
    blob(im, x, y - r * 0.2, r * 0.55, r * 0.55, C.emberHot, 1, 1.05);
  }

  // -------------------------------------------------------------- imp: walk
  /* Canonical four-beat cycle: A raised-left, B planted-left, C raised-right,
     D planted-right. Arms swing against the legs, body bobs on the raises. */
  var WALK = [
    {
      legs: [
        { s: 1.0, l: 0.85 },
        { s: -0.9, l: 0.0 },
      ],
      arms: [
        { raise: 0.02, reach: 0, out: 0.1 },
        { raise: 0.44, reach: 0.12, out: 0 },
      ],
      bob: -1,
      lean: 0.6,
    },
    {
      legs: [
        { s: 0.7, l: 0.0 },
        { s: -0.6, l: 0.45 },
      ],
      arms: [
        { raise: 0.2, reach: 0.04, out: 0 },
        { raise: 0.3, reach: 0, out: 0.1 },
      ],
      bob: 0,
      lean: 0,
    },
    {
      legs: [
        { s: -0.9, l: 0.0 },
        { s: 1.0, l: 0.85 },
      ],
      arms: [
        { raise: 0.44, reach: 0.12, out: 0 },
        { raise: 0.02, reach: 0, out: 0.1 },
      ],
      bob: -1,
      lean: -0.6,
    },
    {
      legs: [
        { s: -0.6, l: 0.45 },
        { s: 0.7, l: 0.0 },
      ],
      arms: [
        { raise: 0.3, reach: 0, out: 0.1 },
        { raise: 0.2, reach: 0.04, out: 0 },
      ],
      bob: 0,
      lean: 0,
    },
  ];

  function impWalkFrame(i) {
    var im = px.make(IMP_W, IMP_H);
    var f = WALK[i];
    var P = impPose({
      legs: f.legs,
      arms: f.arms,
      bob: f.bob,
      lean: f.lean,
      mouth: i === 1 ? 0.35 : 0,
      head: { dx: f.lean * 0.4, dy: 0 },
      seed: 11 + i * 37,
    });
    drawImp(im, P);
    rim(im, 0.42);
    return im;
  }

  // ------------------------------------------------------------ imp: attack
  function impAttackFrame(i) {
    var im = px.make(IMP_W, IMP_H);
    var P;
    if (i === 0) {
      // wind-up: rears back, both claws hauled up behind the head
      P = impPose({
        lean: -1.6,
        bob: -1,
        legs: [
          { s: -0.8, l: 0 },
          { s: 0.9, l: 0.1 },
        ],
        arms: [
          { raise: 0.95, reach: 0, out: 0.9 },
          { raise: 1.0, reach: 0, out: 1.0 },
        ],
        head: { dx: -1, dy: -1 },
        mouth: 0.6,
        seed: 501,
      });
      drawImp(im, P);
      impGlow(im, P.arms[1].hx + 1, P.arms[1].hy - 1, 2.6);
      rim(im, 0.42);
    } else {
      // hurl: whole body slung forward, fireball leaving the near claw
      P = impPose({
        lean: 1.8,
        bob: 0,
        legs: [
          { s: 1.0, l: 0.2 },
          { s: -0.9, l: 0 },
        ],
        arms: [
          { raise: 0.7, reach: 0.15, out: 0.8 },
          { raise: 0.12, reach: 1.0, out: 0 },
        ],
        head: { dx: 1, dy: 1 },
        mouth: 1.0,
        seed: 733,
      });
      drawImp(im, P);
      rim(im, 0.42);
      impGlow(im, P.arms[1].hx, P.arms[1].hy + 2.5, 4.4);
    }
    return im;
  }

  // --------------------------------------------------------------- imp: die
  function impDieFrame(i) {
    var im = px.make(IMP_W, IMP_H);
    var rnd = HELL.rng(900 + i * 61);
    var P;
    if (i === 0) {
      // hit: snapped upright, head thrown back, arms flung wide
      P = impPose({
        sink: -1,
        squash: 1.02,
        lean: -1.2,
        legs: [
          { s: -0.8, l: 0 },
          { s: 0.8, l: 0 },
        ],
        arms: [
          { raise: 1.0, reach: 0, out: 1.3 },
          { raise: 0.95, reach: 0, out: 1.3 },
        ],
        head: { dx: -1, dy: -2 },
        mouth: 1.0,
        seed: 21,
      });
      drawImp(im, P);
      rim(im, 0.42);
      spray(im, rnd, 20, P.chestY, 8, 40);
      spray(im, rnd, 20, P.chestY - 10, 6, 16);
    } else if (i === 1) {
      // buckling: knees going, arms dropping, throat opened up
      P = impPose({
        sink: 6,
        squash: 0.82,
        lean: 1.0,
        legs: [
          { s: -0.5, l: 0.15 },
          { s: 0.6, l: 0.1 },
        ],
        arms: [
          { raise: 0.35, reach: 0, out: 1.1 },
          { raise: 0.3, reach: 0, out: 1.1 },
        ],
        head: { dx: 1, dy: 2 },
        mouth: 0.8,
        seed: 22,
      });
      drawImp(im, P);
      rim(im, 0.42);
      spray(im, rnd, 20, P.chestY + 2, 10, 60);
      spray(im, rnd, 20, 50, 12, 24, 0.4);
    } else if (i === 2) {
      // folded onto the floor, head hanging
      P = impPose({
        sink: 13,
        squash: 0.55,
        lean: 2.0,
        legs: [
          { s: -0.3, l: 0.05 },
          { s: 0.4, l: 0.05 },
        ],
        arms: [
          { raise: -0.1, reach: 0, out: 1.4 },
          { raise: -0.15, reach: 0, out: 1.4 },
        ],
        head: { dx: 2, dy: 3 },
        mouth: 0.5,
        seed: 23,
      });
      drawImp(im, P);
      rim(im, 0.42);
      spray(im, rnd, 20, 50, 14, 70, 0.35);
      spray(im, rnd, 22, P.chestY + 3, 8, 40);
    } else if (i === 3) {
      // a heap: spine down, head lolled aside, limbs splayed
      blob(im, 20, 51.5, 15.0, 3.4, C.bloodDark, 0.9, 1.05);
      blob(im, 20, 50.8, 11.0, 2.2, C.blood, 0.9, 1.1);
      limb(im, 14, 48, 5, 51.5, 2.6, 1.6, C.hide);
      limb(im, 25, 48, 33, 51.5, 3.2, 2.0, C.hide);
      limb(im, 30, 49.5, 35, 52.5, 2.0, 1.2, C.hideDark);
      blob(im, 19, 47.5, 10.0, 5.0, C.hide);
      blob(im, 15, 49.5, 5.4, 3.4, C.hide);
      blob(im, 19.5, 46.5, 5.0, 3.0, C.belly, 0.6, 1.2);
      blob(im, 27.5, 47.5, 4.6, 3.8, C.hide);
      impHorn(im, 26, 45.5, -1);
      impHorn(im, 29.5, 45.8, 1);
      blob(im, 26.6, 47.6, 1.5, 1.1, C.ember, 0.9, 1.1);
      blob(im, 29.4, 47.8, 1.3, 1.0, [50, 14, 10], 0.9, 1.0);
      for (var k = -1; k <= 1; k++)
        limb(im, 6 + k * 1.4, 50.5, 4 + k * 1.8, 52.5, 1.0, 0.4, C.claw, 0.6, 1.3);
      rim(im, 0.42);
      spray(im, rnd, 20, 50.5, 15, 80, 0.35);
      spray(im, rnd, 19, 46, 8, 26);
    } else {
      // gib pile: meat, bone shards, one horn still recognisable
      blob(im, 20, 52.0, 16.0, 3.4, C.bloodDark, 0.9, 1.05);
      blob(im, 20, 51.4, 12.5, 2.4, C.blood, 0.9, 1.1);
      blob(im, 20, 49.6, 9.0, 3.6, C.gore, 0.62, 1.25);
      blob(im, 13, 50.8, 4.2, 2.4, C.gore, 0.62, 1.25);
      blob(im, 27, 50.4, 4.8, 2.6, C.hide, 0.6, 1.2);
      blob(im, 22, 48.4, 4.0, 2.4, C.hide, 0.6, 1.25);
      blob(im, 17, 48.8, 3.0, 2.0, C.blood, 0.7, 1.2);
      for (var r = -2; r <= 2; r++)
        limb(im, 20 + r * 2.3, 48.6, 20 + r * 2.9, 51.6, 0.9, 0.5, C.clawDark, 0.7, 1.4);
      limb(im, 25, 48.5, 30, 46.0, 1.8, 0.5, C.clawDark, 0.7, 1.7);
      limb(im, 12, 49.5, 8, 47.6, 1.5, 0.4, C.claw, 0.7, 1.6);
      blob(im, 24.5, 49.5, 1.6, 1.2, C.ember, 0.9, 1.1);
      rim(im, 0.42);
      spray(im, rnd, 20, 51, 17, 110, 0.32);
      spray(im, rnd, 20, 48, 10, 34, 0.6);
    }
    return im;
  }

  // ======================================================================
  //  FIREBALL  (16 x 16)
  // ======================================================================
  function makeFireball(rot, seed, scale) {
    var im = px.make(16, 16);
    var rnd = HELL.rng(seed);
    var cx = 7.5,
      cy = 7.9;
    var edge = mix(C.ember, C.blood, 0.55);
    for (var y = 0; y < 16; y++) {
      for (var x = 0; x < 16; x++) {
        var dx = x + 0.5 - cx,
          dy = y + 0.5 - cy;
        var d = Math.sqrt(dx * dx + dy * dy);
        var a = Math.atan2(dy, dx);
        var R =
          (6.9 + 0.85 * Math.sin(3 * a + rot) + 0.55 * Math.sin(5 * a - rot * 1.7)) *
          scale;
        if (d > R) continue;
        // hot core sits slightly up-light, so it reads as a lit ball
        var hd = Math.sqrt(
          (dx + 0.7) * (dx + 0.7) + (dy + 0.9) * (dy + 0.9)
        );
        var t = hd / R;
        var col;
        if (t < 0.28) col = C.emberHot;
        else if (t < 0.5) col = mix(C.emberHot, C.ember, (t - 0.28) / 0.22);
        else if (t < 0.78) col = mix(C.ember, edge, (t - 0.5) / 0.28);
        else col = mix(edge, C.bloodDark, (t - 0.78) / 0.22);
        px.set(im, x, y, col[0], col[1], col[2], 255);
      }
    }
    // licking sparks
    for (var k = 0; k < 7; k++) {
      var ang = rot + k * 0.9 + rnd() * 0.5;
      var rr = 6.6 * scale + rnd() * 2.0;
      put(
        im,
        cx + Math.cos(ang) * rr,
        cy + Math.sin(ang) * rr,
        rnd() < 0.5 ? C.ember : C.emberHot
      );
    }
    return im;
  }

  // ======================================================================
  //  PICKUPS  (20 x 20)
  // ======================================================================
  function makeHealth() {
    var im = px.make(20, 20);
    var rnd = HELL.rng(4242);
    // bone-white case, lid bevel on top, shadowed right cheek
    bar(im, 2, 5, 16, 12, C.clawDark);
    bar(im, 2, 5, 16, 2, px.shade(pal.bone, 1.12));
    bar(im, 3, 7, 14, 9, pal.bone);
    bar(im, 14, 7, 3, 9, px.shade(pal.bone, 0.78));
    bar(im, 3, 14, 14, 2, px.shade(pal.bone, 0.66));
    bar(im, 2, 16, 16, 2, C.clawDark);
    // red cross
    bar(im, 8, 8, 4, 8, C.blood);
    bar(im, 6, 10, 8, 4, C.blood);
    bar(im, 8, 8, 2, 8, px.shade(pal.blood, 1.35));
    bar(im, 6, 10, 8, 2, px.shade(pal.blood, 1.35));
    // latch + grime
    bar(im, 9, 4, 2, 2, C.steelDark);
    speck(im, rnd, 3, 6, 17, 16, px.shade(pal.bone, 0.82), 14);
    rim(im, 1, C.ink);
    return im;
  }

  function makeShells() {
    var im = px.make(20, 20);
    var rnd = HELL.rng(9119);
    // four shells standing in an open carton
    for (var i = 0; i < 4; i++) {
      var x = 3 + i * 4;
      bar(im, x, 3, 3, 7, px.shade(pal.blood, 1.25));
      bar(im, x, 3, 1, 7, px.shade(pal.blood, 1.6));
      bar(im, x, 2, 3, 1, C.bloodDark);
      bar(im, x, 8, 3, 3, C.brass);
      bar(im, x, 8, 1, 3, px.shade(C.brass, 1.3));
      put(im, x + 1, 10, px.shade(C.brass, 0.6));
    }
    // carton
    bar(im, 1, 9, 18, 9, C.woodDark);
    bar(im, 2, 10, 16, 7, pal.rust);
    bar(im, 2, 10, 16, 2, px.shade(pal.rust, 1.25));
    bar(im, 14, 10, 4, 7, px.shade(pal.rust, 0.72));
    bar(im, 2, 15, 16, 2, px.shade(pal.rust, 0.6));
    // stencil band
    bar(im, 4, 12, 10, 2, C.steelDark);
    bar(im, 5, 12, 2, 2, pal.bone);
    bar(im, 8, 12, 2, 2, pal.bone);
    bar(im, 11, 12, 2, 2, pal.bone);
    speck(im, rnd, 2, 10, 18, 17, px.shade(pal.rust, 0.78), 16);
    rim(im, 1, C.ink);
    return im;
  }

  // ======================================================================
  //  SHOTGUN  (120 x 72) — first person, looking up the barrel
  // ======================================================================
  var GUN_W = 120,
    GUN_H = 72,
    GX = 60;

  /* Gauntleted fist wrapping the gun. sd = +1 fingers reach right. */
  function fist(im, cx, cy, sd) {
    blob(im, cx, cy, 8.0, 8.4, C.glove, 0.5, 1.22);
    for (var i = 0; i < 4; i++) {
      var fy = cy - 5.4 + i * 3.5;
      limb(
        im,
        cx + sd * 1.0,
        fy,
        cx + sd * 8.6,
        fy + 0.5,
        2.0,
        1.7,
        C.glove,
        0.55,
        1.32
      );
    }
    // knuckle studs and the cuff of the gauntlet
    for (var k = 0; k < 4; k++)
      blob(im, cx + sd * 1.0, cy - 5.4 + k * 3.5, 1.5, 1.2, C.steel, 0.7, 1.3);
    limb(im, cx - sd * 5.5, cy - 8.0, cx - sd * 5.5, cy + 8.0, 3.4, 3.4, C.steelDark, 0.6, 1.2);
  }

  function drawShotgun(im, dy, pump) {
    var rnd = HELL.rng(1337);
    var muz = 16 + dy;
    var foreTop = 39 + dy + pump,
      foreBot = 55 + dy + pump;
    var recTop = 55 + dy;

    // barrel + magazine tube, drawn full length so the pump can slide off it
    tube(im, GX, muz, 40 + dy, 10, 15, C.steel, 0.4, 1.42, 1);
    tube(im, GX, 36 + dy, 56 + dy, 17, 21, C.steelDark, 0.42, 1.3, 1);
    for (var g = 0; g < 4; g++)
      bar(im, GX - 10, 38 + dy + g * 4, 21, 1, px.shade(pal.steelDark, 0.62));
    // muzzle crown and bead sight
    tube(im, GX, muz - 2, muz + 3, 13, 12, px.shade(pal.steel, 1.15), 0.5, 1.5);
    blob(im, GX, muz - 0.5, 3.4, 1.6, [10, 10, 12], 0.95, 1.05);
    blob(im, GX, muz - 3.0, 1.6, 1.6, C.clawDark, 0.7, 1.4);

    // wooden fore-end (slides with `pump`)
    tube(im, GX, foreTop, foreBot, 26, 31, C.wood, 0.42, 1.35, 1);
    for (var r = 0; r < 6; r++) {
      var ry = foreTop + 1.5 + r * 2.4;
      bar(im, GX - 14 - r * 0.4, ry, 28 + r * 0.8, 1, px.shade(pal.rustDark, 0.9));
    }
    bar(im, GX - 13, foreTop, 26, 1, px.shade(pal.rust, 1.3));
    speck(im, rnd, GX - 15, foreTop, GX + 15, foreBot, px.shade(pal.rust, 0.7), 40);
    speck(im, rnd, GX - 15, foreTop, GX + 15, foreBot, px.shade(pal.rust, 1.22), 22);

    // receiver
    tube(im, GX, recTop, GUN_H + 4, 33, 40, C.steel, 0.4, 1.34, 1);
    bar(im, GX - 16, recTop, 33, 2, px.shade(pal.steel, 1.35));
    bar(im, GX - 17, recTop + 4, 35, 1, px.shade(pal.steelDark, 0.85));
    // ejection port on the right flank
    bar(im, GX + 6, recTop + 4, 10, 7, [12, 12, 14]);
    bar(im, GX + 6, recTop + 3, 11, 1, px.shade(pal.steel, 1.45));
    bar(im, GX + 6, recTop + 11, 11, 1, px.shade(pal.steelDark, 0.7));
    // rivets + hellish sigil stamped in the steel
    for (var v = 0; v < 3; v++)
      blob(im, GX - 13 + v * 4, recTop + 8, 1.4, 1.4, px.shade(pal.steel, 1.3), 0.7, 1.3);
    bar(im, GX - 6, recTop + 8, 5, 1, C.blood);
    bar(im, GX - 4, recTop + 6, 1, 5, C.blood);
    speck(im, rnd, GX - 16, recTop, GX + 16, GUN_H, px.shade(pal.steel, 0.72), 34);

    // depth: the far end of the gun sits in shadow
    var d = im.data;
    for (var y = 0; y < GUN_H; y++) {
      var f = 0.7 + 0.34 * (y / GUN_H);
      for (var x = 0; x < GUN_W; x++) {
        var i = (y * GUN_W + x) << 2;
        if (d[i + 3] === 0) continue;
        d[i] = d[i] * f;
        d[i + 1] = d[i + 1] * f;
        d[i + 2] = d[i + 2] * f;
      }
    }
    rim(im, 0.4);

    // hands last: they sit in front of everything
    fist(im, GX - 20, foreTop + 8, 1);
    fist(im, GX + 20, recTop + 13, -1);
  }

  function spentShell(im, x, y, tilt) {
    var dx = Math.cos(tilt) * 4,
      dy2 = Math.sin(tilt) * 4;
    limb(im, x - dx, y - dy2, x + dx, y + dy2, 2.2, 2.2, px.shade(pal.blood, 1.2), 0.55, 1.35);
    limb(im, x + dx * 0.5, y + dy2 * 0.5, x + dx, y + dy2, 2.2, 2.0, C.brass, 0.55, 1.4);
    blob(im, x - dx, y - dy2, 1.8, 1.8, [30, 24, 26], 0.9, 1.05);
  }

  /* Muzzle flash: a hot irregular star at the bore. */
  function muzzleFlash(im, cx, cy, size, rot, seed) {
    var rnd = HELL.rng(seed);
    var edge = mix(C.ember, C.blood, 0.5);
    var y0 = Math.floor(cy - size * 1.5),
      y1 = Math.ceil(cy + size * 1.5);
    var x0 = Math.floor(cx - size * 1.6),
      x1 = Math.ceil(cx + size * 1.6);
    for (var y = y0; y <= y1; y++) {
      for (var x = x0; x <= x1; x++) {
        var dx = x + 0.5 - cx,
          dy = y + 0.5 - cy;
        var d = Math.sqrt(dx * dx + dy * dy);
        var a = Math.atan2(dy, dx);
        var R =
          size *
          (0.72 +
            0.40 * Math.abs(Math.cos(2 * (a - rot))) +
            0.16 * Math.sin(5 * a + rot * 2.3));
        if (d > R) continue;
        var t = d / R;
        var col;
        if (t < 0.34) col = C.emberHot;
        else if (t < 0.62) col = mix(C.emberHot, C.ember, (t - 0.34) / 0.28);
        else col = mix(C.ember, edge, (t - 0.62) / 0.38);
        px.set(im, x, y, col[0], col[1], col[2], 255);
      }
    }
    for (var k = 0; k < 16; k++) {
      var ang = rnd() * Math.PI * 2;
      var rr = size * (1.0 + rnd() * 0.9);
      put(
        im,
        cx + Math.cos(ang) * rr,
        cy + Math.sin(ang) * rr * 0.9,
        rnd() < 0.5 ? C.ember : C.emberHot
      );
    }
  }

  function makeGun(mode, i) {
    var im = px.make(GUN_W, GUN_H);
    if (mode === "idle") {
      drawShotgun(im, 0, 0);
    } else if (mode === "fire") {
      var dy = i === 0 ? 4 : 1;
      drawShotgun(im, dy, 0);
      if (i === 0) {
        muzzleFlash(im, GX, 15 + dy, 15, 0.0, 77);
        muzzleFlash(im, GX, 15 + dy, 8, 0.8, 78);
      } else {
        muzzleFlash(im, GX, 14 + dy, 9, 0.75, 91);
        var rnd = HELL.rng(555);
        for (var s = 0; s < 26; s++) {
          var sx = GX - 12 + rnd() * 24,
            sy = 2 + rnd() * 12;
          put(im, sx, sy, px.shade(C.smoke, 0.7 + rnd() * 0.6), 255);
        }
      }
    } else {
      // pump: fore-end hauled back, then driven home; a hull spins clear
      var off = i === 0 ? 10 : 3;
      drawShotgun(im, 1, off);
      if (i === 0) spentShell(im, GX + 30, 48, 0.5);
      else spentShell(im, GX + 38, 30, 1.5);
    }
    return im;
  }

  // ======================================================================
  //  STATUS-BAR FACE  (24 x 24)
  // ======================================================================
  function drawFace(kind) {
    var im = px.make(24, 24);
    var rnd = HELL.rng(kind === "ok" ? 3 : kind === "hurt" ? 31 : kind === "bad" ? 313 : 3131);
    var pale = kind === "bad" ? 0.22 : kind === "dead" ? 0.5 : 0;
    var skin = mix(C.skin, [178, 176, 180], pale);
    var skinD = mix(C.skinDark, [118, 116, 122], pale);
    var droop = kind === "dead" ? 1 : 0;

    // head, jaw, ears, neck
    blob(im, 12, 13 + droop, 7.6, 8.2, skin, 0.6, 1.22);
    blob(im, 12, 17.5 + droop, 6.3, 5.2, skin, 0.6, 1.2);
    blob(im, 4.4, 14 + droop, 1.9, 2.5, skinD, 0.7, 1.15);
    blob(im, 19.6, 14 + droop, 1.9, 2.5, skinD, 0.7, 1.15);
    bar(im, 9, 21, 7, 3, skinD);
    // cheekbone highlight, left-lit
    blob(im, 8.6, 15 + droop, 2.6, 2.2, mix(skin, [255, 240, 220], 0.28), 0.85, 1.1);

    // hair: short, brutal, brown
    blob(im, 12, 6.6, 8.2, 4.9, C.hair, 0.55, 1.25);
    bar(im, 4, 7, 16, 2, C.hair);
    for (var s = 0; s < 5; s++)
      bar(im, 5 + s * 3, 3 + (s % 2), 2, 3, s % 2 ? C.hairDark : px.shade(C.hair, 1.25));
    bar(im, 5, 8, 14, 1, C.hairDark);

    // brows — angle tells the whole story at this size
    var browTilt = kind === "ok" ? 1 : kind === "dead" ? 0 : 2;
    for (var e = -1; e <= 1; e += 2) {
      for (var bx = 0; bx < 5; bx++) {
        var by = 10 + droop + (e < 0 ? bx : 4 - bx) * (browTilt / 4);
        bar(im, 12 + e * 6.5 - (e < 0 ? 0 : 4) + bx * 0 + (e < 0 ? bx : bx), Math.round(by), 1, 2, C.hairDark);
      }
    }

    // eyes
    var ey = 12.6 + droop;
    function eye(ex, state) {
      if (state === "x") {
        for (var k = -1; k <= 1; k++) {
          put(im, ex + k, ey + k, C.pupil);
          put(im, ex + k, ey - k, C.pupil);
        }
        return;
      }
      if (state === "shut") {
        bar(im, ex - 2, ey, 4, 1, C.pupil);
        return;
      }
      var hgt = state === "squint" ? 1 : 2;
      bar(im, ex - 2, ey - hgt + 1, 4, hgt, C.white);
      bar(im, ex - 1, ey - hgt + 1, 2, hgt, C.pupil);
    }
    if (kind === "dead") {
      eye(8.6, "x");
      eye(15.4, "x");
    } else if (kind === "bad") {
      eye(8.6, "squint");
      eye(15.4, "shut");
    } else if (kind === "hurt") {
      eye(8.6, "open");
      eye(15.4, "squint");
    } else {
      eye(8.6, "open");
      eye(15.4, "open");
    }

    // nose
    bar(im, 11, 13 + droop, 2, 4, skinD);
    bar(im, 11, 13 + droop, 1, 4, mix(skin, [255, 240, 220], 0.2));
    put(im, 10, 17 + droop, C.pupil);
    put(im, 13, 17 + droop, C.pupil);

    // mouth
    if (kind === "ok") {
      bar(im, 9, 19, 6, 1, [92, 48, 42]);
      bar(im, 9, 20, 6, 1, mix(skin, [255, 240, 220], 0.15));
    } else if (kind === "hurt") {
      bar(im, 8, 18.5, 8, 3, [48, 14, 14]);
      bar(im, 8, 18.5, 8, 1, pal.bone);
      put(im, 10, 21, C.blood);
    } else if (kind === "bad") {
      blob(im, 12, 19.6, 4.2, 2.6, [42, 10, 10], 0.95, 1.05);
      bar(im, 8, 18, 8, 1, pal.bone);
      bar(im, 9, 21.4, 6, 1, px.shade(pal.bone, 0.8));
    } else {
      blob(im, 12, 20.4, 3.4, 2.2, [34, 8, 8], 0.95, 1.05);
    }

    // damage
    if (kind === "hurt") {
      for (var i = 0; i < 7; i++) put(im, 16 - i * 0.2, 8 + i, i % 2 ? C.blood : C.bloodDark);
      bar(im, 15, 7, 4, 1, C.blood);
      spray(im, rnd, 17, 12, 3.5, 10);
    } else if (kind === "bad") {
      for (var j = 0; j < 10; j++) {
        put(im, 6 + j * 0.15, 9 + j, j % 2 ? C.blood : C.bloodDark);
        put(im, 17 - j * 0.2, 8 + j, j % 3 ? C.blood : C.bloodDark);
      }
      blob(im, 16.5, 10.5, 3.2, 2.4, C.blood, 0.8, 1.15);
      spray(im, rnd, 12, 16, 7, 30);
      spray(im, rnd, 17, 11, 4, 14);
    } else if (kind === "dead") {
      blob(im, 12, 18.5, 6.4, 4.0, C.blood, 0.75, 1.1);
      for (var m = 0; m < 12; m++) {
        put(im, 9 + (m % 3) * 3, 18 + m * 0.5, m % 2 ? C.blood : C.bloodDark);
      }
      spray(im, rnd, 12, 15, 9, 55);
      spray(im, rnd, 12, 7, 8, 22);
    }

    rim(im, 0.45);
    return im;
  }

  // ======================================================================
  //  ASSEMBLY
  // ======================================================================
  var API = {
    imp: { walk: [], attack: [], die: [] },
    fireball: [],
    pickups: { health: [], shells: [] },
    weapon: { idle: null, fire: [], pump: [] },
    face: { ok: null, hurt: null, bad: null, dead: null },
    init: init,
  };

  var built = false;

  function init() {
    if (built) return API;
    var i;

    API.imp.walk.length = 0;
    for (i = 0; i < 4; i++) API.imp.walk.push(impWalkFrame(i));
    API.imp.attack.length = 0;
    for (i = 0; i < 2; i++) API.imp.attack.push(impAttackFrame(i));
    API.imp.die.length = 0;
    for (i = 0; i < 5; i++) API.imp.die.push(impDieFrame(i));

    API.fireball.length = 0;
    API.fireball.push(makeFireball(0.0, 2001, 1.0));
    API.fireball.push(makeFireball(1.9, 2002, 0.92));

    API.pickups.health.length = 0;
    API.pickups.health.push(makeHealth());
    API.pickups.shells.length = 0;
    API.pickups.shells.push(makeShells());

    API.weapon.idle = makeGun("idle", 0);
    API.weapon.fire.length = 0;
    for (i = 0; i < 2; i++) API.weapon.fire.push(makeGun("fire", i));
    API.weapon.pump.length = 0;
    for (i = 0; i < 2; i++) API.weapon.pump.push(makeGun("pump", i));

    API.face.ok = drawFace("ok");
    API.face.hurt = drawFace("hurt");
    API.face.bad = drawFace("bad");
    API.face.dead = drawFace("dead");

    built = true;
    return API;
  }

  HELL.ArtSprites = API;
})();

