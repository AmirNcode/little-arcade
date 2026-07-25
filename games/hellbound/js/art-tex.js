/* HELLBOUND — art-tex.js
 * Procedural 64x64 wall textures plus the floor and ceiling planes, generated
 * as raw RGBA pixel data for the raycaster (no canvases, no assets, no net).
 * Every random value comes from HELL.rng so the art is identical every load.
 * Depends on config.js (HELL.pal / HELL.cfg / HELL.px / HELL.rng).
 */
(function () {
  "use strict";

  var HELL = (window.HELL = window.HELL || {});
  var px = HELL.px;
  var pal = HELL.pal;
  var SZ = (HELL.cfg && HELL.cfg.texSize) || 64;

  // ------------------------------------------------------------ small maths
  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }
  function lerp(a, b, t) {
    return a + (b - a) * t;
  }
  function mix(c1, c2, t) {
    t = clamp(t, 0, 1);
    return [
      lerp(c1[0], c2[0], t),
      lerp(c1[1], c2[1], t),
      lerp(c1[2], c2[2], t),
    ];
  }
  function smooth(t) {
    return t * t * (3 - 2 * t);
  }
  // remap t from [a,b] to [0,1], clamped — used constantly for masks
  function band(t, a, b) {
    return clamp((t - a) / (b - a), 0, 1);
  }
  // wrapped pixel distance, so patterns straddle the tile edge cleanly
  function dwrap(a, b) {
    var d = Math.abs(a - b);
    return d > SZ / 2 ? SZ - d : d;
  }
  // deterministic per-pixel hash, used for film grain
  function grain(x, y, salt) {
    var h = (x * 374761393 + y * 668265263 + salt * 1442695041) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = (h ^ (h >>> 16)) >>> 0;
    return h / 4294967296;
  }
  // write a colour triple, wrapping x so shapes running off an edge tile
  function put(img, x, y, c) {
    if (y < 0 || y >= img.h) return;
    px.set(img, ((x % img.w) + img.w) % img.w, y, c[0], c[1], c[2], 255);
  }
  // write with a dusting of per-pixel noise so flat areas are never dead flat
  function grainSet(img, x, y, c, amt, salt) {
    var n = (grain(x, y, salt) - 0.5) * amt;
    px.set(img, x, y, c[0] + n, c[1] + n, c[2] + n, 255);
  }

  // ------------------------------------------------- seamless value noise
  /* Lattice sizes always divide texSize, so u=1 lands back on u=0 and the
     noise tiles in both axes with no visible seam. */
  function lattice(gx, gy, rnd) {
    var a = new Float32Array(gx * gy);
    for (var i = 0; i < a.length; i++) a[i] = rnd();
    return { gx: gx, gy: gy, a: a };
  }
  function sampleLat(L, u, v) {
    var fx = u * L.gx,
      fy = v * L.gy;
    var x0 = Math.floor(fx),
      y0 = Math.floor(fy);
    var tx = smooth(fx - x0),
      ty = smooth(fy - y0);
    var xa = ((x0 % L.gx) + L.gx) % L.gx,
      ya = ((y0 % L.gy) + L.gy) % L.gy;
    var xb = (xa + 1) % L.gx,
      yb = (ya + 1) % L.gy;
    var t = L.a,
      g = L.gx;
    var top = lerp(t[ya * g + xa], t[ya * g + xb], tx);
    var bot = lerp(t[yb * g + xa], t[yb * g + xb], tx);
    return lerp(top, bot, ty);
  }
  // octs: array of [gridX, gridY, amplitude]; returns f(u,v) -> 0..1
  function fbm(rnd, octs) {
    var ls = [],
      tot = 0,
      i;
    for (i = 0; i < octs.length; i++) {
      ls.push({ L: lattice(octs[i][0], octs[i][1], rnd), a: octs[i][2] });
      tot += octs[i][2];
    }
    return function (u, v) {
      var s = 0;
      for (var k = 0; k < ls.length; k++)
        s += sampleLat(ls[k].L, u, v) * ls[k].a;
      return s / tot;
    };
  }
  // wrapped cellular noise; returns [nearest, second nearest] distances
  function worley(rnd, n) {
    var pts = new Float32Array(n * 2);
    for (var i = 0; i < n; i++) {
      pts[i * 2] = rnd();
      pts[i * 2 + 1] = rnd();
    }
    var out = [0, 0];
    return function (u, v) {
      var f1 = 4,
        f2 = 4;
      for (var k = 0; k < n; k++) {
        var dx = u - pts[k * 2];
        if (dx < 0) dx = -dx;
        if (dx > 0.5) dx = 1 - dx;
        var dy = v - pts[k * 2 + 1];
        if (dy < 0) dy = -dy;
        if (dy > 0.5) dy = 1 - dy;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d < f1) {
          f2 = f1;
          f1 = d;
        } else if (d < f2) f2 = d;
      }
      out[0] = f1;
      out[1] = f2;
      return out;
    };
  }

  // ------------------------------------------------------- drawing helpers
  // filled ellipse where fn(x, y, edge) returns the colour (or null to skip)
  function ell(img, cx, cy, rx, ry, fn) {
    for (var y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (var x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        var dx = (x - cx) / rx,
          dy = (y - cy) / ry;
        var d = dx * dx + dy * dy;
        if (d > 1) continue;
        var c = fn(x, y, 1 - d);
        if (c) put(img, x, y, c);
      }
    }
  }
  // domed rivet: lit top-left, shadowed bottom-right
  function rivet(img, cx, cy, base, r) {
    r = r === undefined ? 2 : r;
    for (var y = cy - r; y <= cy + r; y++) {
      for (var x = cx - r; x <= cx + r; x++) {
        var dx = x - cx,
          dy = y - cy;
        if (dx * dx + dy * dy > r * r + 0.25) continue;
        var lit = clamp(0.5 + (-dx - dy) / (r * 2.6), 0, 1);
        put(img, x, y, mix(px.shade(base, 0.45), px.shade(base, 1.7), lit));
      }
    }
  }

  // ---------------------------------------------------------------- 1: tech
  /* Rusted industrial metal. Two vertical panels split by grooves that
     straddle x=0 and x=32 (so the left and right edges are identical), ribs
     across at y=20/44, rivets flanking every seam, rust blooms and grime. */
  function buildTechWall() {
    var img = px.make(SZ, SZ);
    var rnd = HELL.rng(0x51ee17);
    var rustN = fbm(rnd, [[4, 4, 1], [8, 8, 0.55], [16, 16, 0.3]]);
    var dirt = fbm(rnd, [[8, 8, 1], [16, 16, 0.55], [32, 32, 0.3]]);
    var streak = fbm(rnd, [[16, 1, 1], [32, 1, 0.45]]);
    var x, y, i, j;

    for (y = 0; y < SZ; y++) {
      for (x = 0; x < SZ; x++) {
        var u = x / SZ,
          v = y / SZ;
        var dsx = Math.min(dwrap(x, 0), dwrap(x, 32));
        var dsy = Math.min(Math.abs(y - 20), Math.abs(y - 44));
        var d = dirt(u, v);
        var col = mix(pal.steelDark, pal.steel, 0.28 + 0.85 * d);

        // panel faces bow out toward their middle
        col = px.shade(col, 0.84 + 0.24 * band(dsx, 0, 9));

        // rust blooms eating through the paint
        var rm = band(rustN(u, v), 0.48, 0.78);
        col = mix(col, mix(pal.rustDark, pal.rust, 0.2 + 0.75 * d), rm * 0.92);

        // grime running down from the top
        var st = band(streak(u, 0.5), 0.56, 0.95) * band(v, 0.02, 0.55);
        col = px.shade(col, 1 - 0.45 * st);

        // seams: dark groove with a lit lip beside it
        if (dsx <= 1 || dsy <= 1) col = px.shade(col, 0.32);
        else if (dsx === 2 || dsy === 2) col = px.shade(col, 1.24);

        // tidy caps + overall downward falloff for fake depth
        if (y < 2 || y > SZ - 3) col = px.shade(col, 0.4);
        col = px.shade(col, 1 - 0.22 * v);

        grainSet(img, x, y, col, 15, 3);
      }
    }

    var rxs = [4, 28, 36, 60],
      rys = [6, 14, 27, 37, 51, 58];
    for (i = 0; i < rxs.length; i++)
      for (j = 0; j < rys.length; j++)
        rivet(img, rxs[i], rys[j], px.shade(pal.steel, 0.95), 2);
    return img;
  }

  // --------------------------------------------------------- 2: bloodbrick
  /* Dark masonry, 16x8 bricks in a running bond, mortar joints straddling the
     tile edge, and blood soaking down from the top in wrapped drips. */
  function buildBloodBrick() {
    var img = px.make(SZ, SZ);
    var rnd = HELL.rng(0xb100d5);
    var dirt = fbm(rnd, [[8, 8, 1], [16, 16, 0.6], [32, 32, 0.3]]);
    var soot = fbm(rnd, [[4, 4, 1], [8, 8, 0.5]]);
    var capN = fbm(rnd, [[8, 1, 1], [16, 1, 0.5]]);
    var ROW = 8,
      BW = 16;
    var x, y, k;

    // ---- blood mask ------------------------------------------------------
    var blood = new Float32Array(SZ * SZ);
    for (x = 0; x < SZ; x++) {
      var cap = 2 + Math.floor(capN(x / SZ, 0) * 7);
      for (y = 0; y < cap; y++) blood[y * SZ + x] = 1;
      blood[cap * SZ + x] = 0.6;
    }
    for (var d = 0; d < 10; d++) {
      var cx = Math.floor(rnd() * SZ);
      var len = 12 + Math.floor(rnd() * 44);
      var hw = 1 + rnd() * 1.7;
      for (y = 0; y < len; y++) {
        var t = y / len;
        var w = hw * (1 - t * 0.5);
        if (t > 0.85) w = hw * 1.25 * (1 - (t - 0.85) / 0.17); // fat tip
        var a = 1 - t * 0.3;
        for (var xi = Math.floor(cx - w); xi <= Math.ceil(cx + w); xi++) {
          var dd = Math.abs(xi - cx);
          if (dd > w + 0.5) continue;
          var val = a * (dd > w - 0.5 ? 0.55 : 1);
          k = y * SZ + (((xi % SZ) + SZ) % SZ);
          if (val > blood[k]) blood[k] = val;
        }
      }
    }

    // ---- masonry ---------------------------------------------------------
    for (y = 0; y < SZ; y++) {
      var row = Math.floor(y / ROW);
      var off = row & 1 ? 8 : 0;
      var yin = y - row * ROW;
      for (x = 0; x < SZ; x++) {
        var u = x / SZ,
          v = y / SZ;
        var mx = (((x + 1 - off) % SZ) + SZ) % SZ;
        var bx = mx % BW;
        var bid = Math.floor(mx / BW);
        var g = dirt(u, v);
        var col;

        if (bx < 2 || yin === 0) {
          col = mix([38, 34, 33], [66, 59, 56], g); // mortar
        } else {
          var jit = grain(bid, row, 7);
          var base = mix([58, 30, 27], [104, 60, 46], 0.2 + 0.7 * jit);
          col = mix(px.shade(base, 0.66), px.shade(base, 1.14), g);
          if (yin === 1) col = px.shade(col, 1.2); // lit top lip
          if (yin === ROW - 1) col = px.shade(col, 0.7); // shadowed base
          if (bx === 2) col = px.shade(col, 1.1);
          if (bx === BW - 1) col = px.shade(col, 0.78);
        }

        // soot / damp staining
        col = mix(col, [26, 18, 18], band(soot(u, v), 0.6, 1) * 0.45);

        var b = blood[y * SZ + x];
        if (b > 0.02) {
          var bc = mix(pal.bloodDark, pal.blood, clamp(b * 1.2, 0, 1));
          bc = mix(bc, [178, 40, 34], band(1 - v, 0.8, 1) * 0.65); // wet at top
          col = mix(col, bc, clamp(b, 0, 1) * 0.94);
        }

        col = px.shade(col, 1 - 0.2 * v);
        grainSet(img, x, y, col, 13, 11);
      }
    }
    return img;
  }

  // ---------------------------------------------------------- 3: hellstone
  /* Craggy volcanic rock: warped cellular noise gives boulder lumps, and the
     ridges between cells become ember cracks that glow toward emberHot. */
  function buildHellStone() {
    var img = px.make(SZ, SZ);
    var rnd = HELL.rng(0xe3b127);
    var warpA = fbm(rnd, [[4, 4, 1], [8, 8, 0.5]]);
    var warpB = fbm(rnd, [[8, 8, 1], [16, 16, 0.5]]);
    var rough = fbm(rnd, [[16, 16, 1], [32, 32, 0.6]]);
    var heat = fbm(rnd, [[4, 4, 1], [8, 8, 0.6]]);
    var W = worley(rnd, 19);

    for (var y = 0; y < SZ; y++) {
      for (var x = 0; x < SZ; x++) {
        var u = x / SZ,
          v = y / SZ;
        var uu = u + (warpA(u, v) - 0.5) * 0.11;
        var vv = v + (warpB(u, v) - 0.5) * 0.11;
        uu -= Math.floor(uu);
        vv -= Math.floor(vv);
        var f = W(uu, vv),
          f1 = f[0],
          gap = f[1] - f[0];

        var r = rough(u, v);
        var bump = clamp(1 - f1 / 0.15, 0, 1); // 1 at a boulder's crown
        var col = mix([15, 10, 10], [58, 37, 31], 0.1 + 0.62 * r);
        col = px.shade(col, 0.45 + 0.72 * bump);
        col = px.shade(col, 1 - 0.28 * v);

        // magma showing through the fissures: soft halo, thin white-hot core
        var h = band(heat(u, v), 0.24, 0.74);
        // keep the fissures narrow: the rock should read as rock, with the
        // magma glowing *out of* it rather than covering it
        var halo = 1 - clamp(gap / 0.026, 0, 1);
        halo = halo * halo * (0.2 + 0.9 * h);
        var core = (1 - clamp(gap / 0.008, 0, 1)) * band(heat(u, v), 0.36, 0.8);
        if (halo > 0.02)
          col = mix(col, mix([112, 30, 8], pal.ember, halo), clamp(halo * 1.25, 0, 1) * 0.55);
        if (core > 0.02)
          col = mix(col, mix(pal.ember, pal.emberHot, core), clamp(core * 1.6, 0, 1));

        // chunky pitting
        var sp = grain(x, y, 23);
        if (sp > 0.93 && halo < 0.25) col = px.shade(col, 0.62);

        grainSet(img, x, y, col, 12, 5);
      }
    }
    return img;
  }

  // ---------------------------------------------------------- 4: skullwall
  /* Bone-coloured shrine wall, four skulls carved into 32x32 blocks. Joints
     straddle x=0/32 and y=0/32, so the skulls sit centred in each block. */
  function skull(img, cx, cy) {
    var bone = pal.bone,
      boneD = pal.boneDark;

    // carved alcove — darken whatever is already there, deepest at the rim
    ell(img, cx, cy, 11.5, 13.5, function (x, y, e) {
      if (y < 0 || y >= SZ) return null;
      var c = px.get(img, ((x % SZ) + SZ) % SZ, y);
      return px.shade([c[0], c[1], c[2]], 0.36 + 0.3 * e);
    });

    // cranium + cheeks
    ell(img, cx, cy - 3.5, 8.5, 8.5, function (x, y, e) {
      return mix(px.shade(boneD, 1.0), bone, 0.25 + 0.75 * e + (cy - 3.5 - y) * 0.03);
    });
    ell(img, cx, cy + 1, 7.2, 7, function (x, y, e) {
      return mix(boneD, bone, 0.2 + 0.6 * e);
    });
    // jaw
    ell(img, cx, cy + 7.5, 5.6, 4.2, function (x, y, e) {
      return mix(px.shade(boneD, 0.85), bone, 0.15 + 0.55 * e);
    });

    // eye sockets, with a dull red heat down inside them
    var i;
    for (i = 0; i < 2; i++) {
      var ex = cx + (i ? 4.2 : -4.2);
      ell(img, ex, cy - 3.4, 3.3, 3.6, function (x, y, e) {
        return mix([10, 5, 6], px.shade(pal.bloodDark, 1.15), band(e, 0.45, 1) * 0.75);
      });
      // brow shadow above each socket
      ell(img, ex, cy - 6.4, 3.4, 1.4, function () {
        return px.shade(boneD, 0.55);
      });
      // thin stain trailing out of the socket
      for (var yy = cy; yy < cy + 11; yy++)
        put(img, Math.round(ex), yy, mix(pal.bloodDark, boneD, band(yy - cy, 0, 12)));
    }

    // nasal cavity
    for (var ny = 0; ny < 4; ny++) {
      var w = ny === 0 ? 0 : ny === 1 ? 1 : 1;
      for (var nx = -w; nx <= w; nx++)
        put(img, cx + nx, cy + 1 + ny, [16, 10, 10]);
    }

    // teeth: light blocks separated by dark gaps
    for (var tx = -5; tx <= 5; tx++) {
      var gapT = ((tx + 6) % 2) === 0;
      for (var ty = cy + 5; ty <= cy + 9; ty++) {
        if (Math.abs(tx) === 5 && ty > cy + 8) continue;
        put(img, cx + tx, ty, gapT ? [22, 14, 14] : px.shade(bone, ty > cy + 7 ? 0.8 : 1.02));
      }
    }
  }

  function buildSkullWall() {
    var img = px.make(SZ, SZ);
    var rnd = HELL.rng(0x5c0117);
    var fine = fbm(rnd, [[8, 8, 1], [16, 16, 0.55], [32, 32, 0.3]]);
    var blot = fbm(rnd, [[4, 4, 1], [8, 8, 0.5]]);

    for (var y = 0; y < SZ; y++) {
      for (var x = 0; x < SZ; x++) {
        var u = x / SZ,
          v = y / SZ;
        var g = fine(u, v);
        var col = mix(px.shade(pal.boneDark, 0.78), pal.bone, 0.2 + 0.75 * g);
        // grime pooling in the low spots
        col = mix(col, px.shade(pal.boneDark, 0.42), band(blot(u, v), 0.55, 0.95) * 0.5);
        // old blood soaked into the stone
        col = mix(col, pal.bloodDark, band(blot(u, v), 0.82, 1) * 0.35);

        var dsx = Math.min(dwrap(x, 0), dwrap(x, 32));
        var dsy = Math.min(dwrap(y, 0), dwrap(y, 32));
        if (dsx <= 1 || dsy <= 1) col = px.shade(col, 0.42);
        else if (dsx === 2 || dsy === 2) col = px.shade(col, 1.14);

        col = px.shade(col, 1 - 0.22 * v);
        grainSet(img, x, y, col, 14, 17);
      }
    }

    skull(img, 16, 16);
    skull(img, 48, 16);
    skull(img, 16, 48);
    skull(img, 48, 48);
    return img;
  }

  // --------------------------------------------------------------- 5: door
  /* Heavy double door: thick riveted frame, central seam, a barred grate with
     hell-light behind it, and a hazard-striped band across the bottom. */
  function buildDoor() {
    var img = px.make(SZ, SZ);
    var rnd = HELL.rng(0xd00721);
    var dirt = fbm(rnd, [[8, 8, 1], [16, 16, 0.5], [32, 32, 0.28]]);
    var brush = fbm(rnd, [[32, 1, 1], [16, 1, 0.5]]);
    var FR = 6,
      TOP = 5,
      BOT = SZ - 5;
    var x, y, i;

    for (y = 0; y < SZ; y++) {
      for (x = 0; x < SZ; x++) {
        var u = x / SZ,
          v = y / SZ;
        var d = dirt(u, v);
        var frame = x < FR || x >= SZ - FR || y < TOP || y >= BOT;
        var col;

        if (frame) {
          col = mix(px.shade(pal.steelDark, 0.62), pal.steelDark, 0.3 + 0.9 * d);
          col = mix(col, pal.rustDark, band(d, 0.62, 1) * 0.55);
          var edge = Math.min(x, SZ - 1 - x, y, SZ - 1 - y);
          if (edge <= 1) col = px.shade(col, 0.5); // dark outer lip
          else if (edge === 2) col = px.shade(col, 1.25);
        } else {
          // brushed steel leaf, lighter up top
          col = mix(px.shade(pal.steel, 0.72), px.shade(pal.steel, 1.12), 0.25 + 0.8 * d);
          col = px.shade(col, 0.92 + 0.2 * brush(u, 0.5));
          col = mix(col, pal.rust, band(d, 0.74, 1) * 0.42);
          col = px.shade(col, 1 - 0.24 * v);

          // inner bevel where the leaf meets the frame
          var din = Math.min(x - FR, SZ - 1 - FR - x, y - TOP, BOT - 1 - y);
          if (din === 0) col = px.shade(col, 0.55);
          else if (din === 1) col = px.shade(col, 1.2);

          // central seam between the two leaves
          if (x === 31 || x === 32) col = px.shade(col, 0.3);
          else if (x === 30) col = px.shade(col, 1.28);
          else if (x === 33) col = px.shade(col, 0.8);

          // hazard band
          if (y >= 45 && y <= 55 && x >= 8 && x <= 55) {
            if (y === 45 || y === 55) col = px.shade(col, 0.35);
            else {
              var lit = ((x + y) & 7) < 4;
              var stripe = lit
                ? mix(pal.ember, pal.emberHot, 0.25)
                : [26, 20, 18];
              stripe = mix(stripe, col, 0.22 + band(d, 0, 1) * 0.16); // weathered
              col = stripe;
            }
            if (x === 31 || x === 32) col = px.shade(col, 0.45);
          }
        }
        grainSet(img, x, y, col, 13, 29);
      }
    }

    // ---- grate: dark recess, hell-glow behind, horizontal bars ----
    for (y = 10; y <= 27; y++) {
      for (x = 20; x <= 43; x++) {
        var bd = x === 20 || x === 43 || y === 10 || y === 27;
        var c;
        if (bd) {
          c = px.shade(pal.steelDark, y === 10 || x === 20 ? 1.5 : 0.5);
        } else if ((y & 3) < 2) {
          // slot: red heat leaking through
          var warm = band(1 - Math.abs(y - 19) / 9, 0, 1);
          c = mix([12, 7, 8], px.shade(pal.bloodDark, 1.1), warm * 0.7);
        } else {
          c = mix(px.shade(pal.steel, 0.6), px.shade(pal.steel, 1.15), (y & 3) === 2 ? 1 : 0.25);
        }
        if (x === 31 || x === 32) c = px.shade(c, 0.55);
        grainSet(img, x, y, c, 10, 31);
      }
    }

    // ---- rivets around the frame ----
    var side = [8, 20, 32, 44, 56];
    for (i = 0; i < side.length; i++) {
      rivet(img, 3, side[i], px.shade(pal.steel, 0.85), 2);
      rivet(img, SZ - 4, side[i], px.shade(pal.steel, 0.85), 2);
    }
    var tb = [10, 22, 32, 42, 54];
    for (i = 0; i < tb.length; i++) {
      rivet(img, tb[i], 2, px.shade(pal.steel, 0.85), 1);
      rivet(img, tb[i], SZ - 3, px.shade(pal.steel, 0.85), 1);
    }
    return img;
  }

  // -------------------------------------------------------------- 6: floor
  /* Grimy stone plates 32x32 with grooves on the tile edges; a checker of
     those plates is a slotted metal grating. Mid-dark so gore reads on top. */
  function buildFloor() {
    var img = px.make(SZ, SZ);
    var rnd = HELL.rng(0xf10025);
    var rough = fbm(rnd, [[8, 8, 1], [16, 16, 0.6], [32, 32, 0.32]]);
    var blot = fbm(rnd, [[4, 4, 1], [8, 8, 0.45]]);
    var W = worley(rnd, 18);

    for (var y = 0; y < SZ; y++) {
      for (var x = 0; x < SZ; x++) {
        var u = x / SZ,
          v = y / SZ;
        var g = rough(u, v);
        var col = mix(px.shade(pal.floor, 0.62), px.shade(pal.floor, 1.4), g);
        col = mix(col, [30, 22, 20], band(blot(u, v), 0.58, 1) * 0.55);

        var pxi = Math.floor(x / 32),
          pyi = Math.floor(y / 32);
        var dsx = Math.min(dwrap(x, 0), dwrap(x, 32));
        var dsy = Math.min(dwrap(y, 0), dwrap(y, 32));
        var inner = dsx > 2 && dsy > 2;

        if ((pxi + pyi) & 1) {
          // grating plate: slots with a lit bar edge
          if (inner) {
            var s = y & 7;
            if (s < 4) col = mix([14, 11, 11], [30, 24, 22], g * 0.7);
            else
              col = mix(
                px.shade(pal.steelDark, 0.9),
                px.shade(pal.steel, 0.95),
                s === 4 ? 0.9 : 0.25
              );
            if ((x & 15) < 2) col = mix(col, px.shade(pal.steelDark, 1.15), 0.7);
          }
        } else {
          // stone plate: hairline cracks
          var f = W(u, v);
          var crack = 1 - clamp((f[1] - f[0]) / 0.03, 0, 1);
          col = mix(col, [22, 15, 14], crack * 0.75);
        }

        if (dsx <= 1 || dsy <= 1) col = px.shade(col, 0.42);
        else if (dsx === 2 || dsy === 2) col = px.shade(col, 1.18);

        grainSet(img, x, y, col, 14, 41);
      }
    }
    // bolts at the plate corners
    var c = [16, 48];
    for (var i = 0; i < 2; i++)
      for (var j = 0; j < 2; j++)
        if ((i + j) & 1) rivet(img, c[i], c[j], px.shade(pal.steel, 0.7), 2);
    return img;
  }

  // ------------------------------------------------------------ 7: ceiling
  /* Darker and flatter than the floor — oppressive, with faint beams every
     16px and damp blotches so it still has structure at a glance. */
  function buildCeil() {
    var img = px.make(SZ, SZ);
    var rnd = HELL.rng(0xce1113);
    var rough = fbm(rnd, [[8, 8, 1], [16, 16, 0.55], [32, 32, 0.3]]);
    var damp = fbm(rnd, [[4, 4, 1], [8, 8, 0.5]]);

    for (var y = 0; y < SZ; y++) {
      for (var x = 0; x < SZ; x++) {
        var u = x / SZ,
          v = y / SZ;
        var g = rough(u, v);
        var col = mix(px.shade(pal.ceil, 0.62), px.shade(pal.ceil, 1.75), g);
        col = mix(col, [14, 9, 11], band(damp(u, v), 0.55, 1) * 0.6);
        col = mix(col, px.shade(pal.bloodDark, 0.7), band(damp(u, v), 0.86, 1) * 0.4);

        // beams
        var db = x % 16;
        db = Math.min(db, 16 - db);
        if (db <= 1) col = px.shade(col, 0.55);
        else if (db === 2) col = px.shade(col, 1.3);
        // cross members
        var dc = y % 32;
        dc = Math.min(dc, 32 - dc);
        if (dc <= 1) col = px.shade(col, 0.68);

        grainSet(img, x, y, col, 10, 53);
      }
    }
    for (var bx = 0; bx < SZ; bx += 16)
      for (var by = 8; by < SZ; by += 16)
        rivet(img, bx, by, px.shade(pal.steelDark, 0.9), 1);
    return img;
  }

  // ------------------------------------------------------------------ init
  var built = false;
  var ArtTex = {
    tex: {
      techwall: null,
      bloodbrick: null,
      hellstone: null,
      skullwall: null,
      door: null,
    },
    floor: null,
    ceil: null,
    init: function () {
      if (built) return ArtTex;
      ArtTex.tex.techwall = buildTechWall();
      ArtTex.tex.bloodbrick = buildBloodBrick();
      ArtTex.tex.hellstone = buildHellStone();
      ArtTex.tex.skullwall = buildSkullWall();
      ArtTex.tex.door = buildDoor();
      ArtTex.floor = buildFloor();
      ArtTex.ceil = buildCeil();
      built = true;
      return ArtTex;
    },
  };

  HELL.ArtTex = ArtTex;
})();
