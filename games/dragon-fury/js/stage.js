/* DRAGON FURY — stage.js
 * MOUNTAIN TEMPLE COURTYARD, GOLDEN HOUR.
 *
 * A 16-bit arcade backdrop in the Capcom tradition, drawn with vector shapes:
 * a graded sunset sky with a low sun, layered purple mountains, a red-lacquer
 * pagoda and a torii gate among cherry trees, and a stone terrace whose top
 * surface is exactly the floor line the fighters stand on.
 *
 * Everything static is painted ONCE into offscreen canvases in build(); a frame
 * is then eight drawImage calls with parallax offsets plus a few dozen drifting
 * petals. Nothing re-paths per frame.
 *
 * The scene is authored in a fixed 960x540 "design space" with the floor at
 * y=468 (SW/SH/SFY below). resize() scales that to whatever the game hands us,
 * so all the numbers in the painters read as screen coordinates.
 *
 * Attaches to window.INK.Stage. Depends on config.js (INK.pal / INK.phys).
 * Pure Canvas 2D, no assets, no network, deterministic for a given seed.
 */
(function () {
  "use strict";

  var INK = (window.INK = window.INK || {});

  var pal = INK.pal || {
    line: "#150f14", lineSoft: "#2c2230", white: "#fdf6e8",
    gold: "#ffc93c", goldDeep: "#c8912f", red: "#e0392b", redDeep: "#8e2318",
  };
  var STAGE_W = (INK.phys && INK.phys.stageW) || 1120;

  // ------------------------------------------------------------ design space
  var SW = 960;   // logical view width the scene is authored against
  var SH = 540;   // logical view height
  var SFY = 468;  // the floor line: fighters' feet land exactly here

  // How far the camera can travel. Layers only need this much extra width.
  var MAXCAM = Math.max(0, STAGE_W - SW);

  /* Parallax rates, slowest first. The sky is pinned; the terrace runs at 1.0
   * because it lives in the fighters' own plane. */
  var P = {
    cloud: 0.06,
    far: 0.14,
    mid: 0.32,
    near: 0.72,
    gnd: 1.00,
    fore: 1.30,
  };

  /* Vertical bands, in design units. Each layer canvas covers only the slice of
   * screen it actually paints — a transparent pixel still costs a composite. */
  var Y = {
    skyH: 470,
    cloudTop: 18, cloudH: 240,
    farTop: 214, farH: 216,
    midTop: 100, midH: 332,
    nearTop: 28, nearH: 404,
    gndPad: 80,                       // terrace canvas rows ABOVE the floor line
    gndH: 80 + (SH - SFY) + 44,
    foreTop: 0, foreH: 212,
  };

  // ----------------------------------------------------------------- colours
  /* Saturated arcade colour. Every solid shape is drawn base + highlight +
   * shadow and wrapped in pal.line, the same near-black the fighters use. */
  var C = {
    line: pal.line,
    lineSoft: pal.lineSoft || "#2c2230",

    sunCore: "#fffbe0", sunDisc: "#ffe789", sunRim: "#ffbe3a", sunGlow: "#ffb648",
    horizon: "#ffe9a8",

    cloudTop: "#7b58a4", cloudMid: "#a86ba6", cloudLit: "#ff9d55", cloudHot: "#ffcf82",

    farA: "#a189d4", farB: "#74549f", farC: "#4d3573",
    rimA: "#ffd7b4", rimB: "#ffc07a", rimC: "#ff9f5e",
    snow: "#ffe9d2",
    haze: "#ffd6a0",

    glowWarm: "#ffb552",
    petalA: "#ffd6e8", petalB: "#ff9fc6", petalC: "#ffeef5", petalD: "#f57ab0",
  };

  function mat(base, hi, lo) { return { base: base, hi: hi, lo: lo }; }

  var M = {
    lacquer: mat("#e0392b", "#f4715a", "#8e2318"),   // temple red
    tile:    mat("#3d4f70", "#61789b", "#212c44"),   // dark roof tiles
    gold:    mat("#ffc93c", "#ffe89a", "#c8912f"),
    wood:    mat("#6b4630", "#8f6242", "#3c2218"),
    stone:   mat("#c9b48c", "#e8d8b0", "#98835f"),   // the courtyard wall
    slab:    mat("#d4bf93", "#ecdcb2", "#a08a63"),   // terrace paving
    grey:    mat("#a8a293", "#cdc8b8", "#6e6a5e"),   // stone lanterns
    trunk:   mat("#5a3b2c", "#82593f", "#2f1d16"),
    bloom:   mat("#ff9ec9", "#ffd6e9", "#d9689f"),   // cherry canopy
    bloomF:  mat("#c9629b", "#f091bd", "#7d3762"),   // foreground canopy (backlit)
    cloth:   mat("#e0392b", "#f2705c", "#93251a"),   // banners
    paper:   mat("#ff8a3d", "#ffc98a", "#c14f1c"),   // lit paper lanterns
  };

  // ------------------------------------------------------------ small maths

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function mod(a, n) { return ((a % n) + n) % n; }

  // mulberry32 — tiny, fast, identical every load for a given seed
  function mulberry(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var _rgb = {};
  function rgbOf(hex) {
    var c = _rgb[hex];
    if (c) return c;
    var s = hex.charAt(0) === "#" ? hex.slice(1) : hex;
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    var n = parseInt(s, 16);
    c = _rgb[hex] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    return c;
  }
  function rgba(hex, a) {
    var c = rgbOf(hex);
    return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a + ")";
  }

  // ------------------------------------------------------- canvas plumbing

  /* One element per named layer, resized in place, so repeated resize() calls
   * reuse the elements instead of leaking canvases. */
  var CV = {};
  function layer(name, w, h) {
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    var c = CV[name];
    if (!c) c = CV[name] = document.createElement("canvas");
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    } else {
      c.getContext("2d").clearRect(0, 0, w, h);
    }
    return c;
  }

  /* Build a layer whose pixel size is `design size * scale`, with the context
   * pre-scaled so the painter can work in plain design units. */
  function deck(name, dw, dh) {
    var c = layer(name, dw * S.sx, dh * S.sy);
    var g = c.getContext("2d");
    g.setTransform(S.sx, 0, 0, S.sy, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
    g.lineCap = "round";
    g.lineJoin = "round";
    return g;
  }

  // Design width a parallax layer needs so its edge never enters the view.
  function deckW(p) { return SW + Math.ceil(MAXCAM * p) + 6; }

  // ------------------------------------------------------- drawing helpers

  function poly(g, pts, dx, dy) {
    dx = dx || 0; dy = dy || 0;
    g.beginPath();
    g.moveTo(pts[0].x + dx, pts[0].y + dy);
    for (var i = 1; i < pts.length; i++) g.lineTo(pts[i].x + dx, pts[i].y + dy);
    g.closePath();
  }

  function ink(g, lw) {
    g.lineWidth = lw;
    g.strokeStyle = C.line;
    g.stroke();
  }

  /* A cel-shaded box: base fill, a highlight band and a shadow band, hard
   * outline. `vert` lights it from the left instead of from the top. */
  function celRect(g, x, y, w, h, m, lw, vert) {
    g.fillStyle = m.base;
    g.fillRect(x, y, w, h);
    if (vert) {
      g.fillStyle = m.hi; g.fillRect(x, y, Math.max(2, w * 0.26), h);
      g.fillStyle = m.lo; g.fillRect(x + w - Math.max(2, w * 0.20), y, Math.max(2, w * 0.20), h);
    } else {
      g.fillStyle = m.hi; g.fillRect(x, y, w, Math.max(2, h * 0.24));
      g.fillStyle = m.lo; g.fillRect(x, y + h - Math.max(2, h * 0.20), w, Math.max(2, h * 0.20));
    }
    if (lw > 0) {
      g.lineWidth = lw; g.strokeStyle = C.line;
      g.strokeRect(x, y, w, h);
    }
  }

  // Tapered post — trunks, torii legs, banner poles.
  function taper(g, x0, y0, w0, x1, y1, w1, m, lw) {
    var pts = [
      { x: x0 - w0 * 0.5, y: y0 }, { x: x1 - w1 * 0.5, y: y1 },
      { x: x1 + w1 * 0.5, y: y1 }, { x: x0 + w0 * 0.5, y: y0 },
    ];
    poly(g, pts); g.fillStyle = m.base; g.fill();
    poly(g, [
      { x: x0 - w0 * 0.5, y: y0 }, { x: x1 - w1 * 0.5, y: y1 },
      { x: x1 - w1 * 0.12, y: y1 }, { x: x0 - w0 * 0.12, y: y0 },
    ]);
    g.fillStyle = m.hi; g.fill();
    poly(g, [
      { x: x0 + w0 * 0.22, y: y0 }, { x: x1 + w1 * 0.22, y: y1 },
      { x: x1 + w1 * 0.5, y: y1 }, { x: x0 + w0 * 0.5, y: y0 },
    ]);
    g.fillStyle = m.lo; g.fill();
    if (lw > 0) { poly(g, pts); ink(g, lw); }
  }

  function circlesPath(g, cs, grow) {
    g.beginPath();
    for (var i = 0; i < cs.length; i++) {
      g.moveTo(cs[i].x + cs[i].r + grow, cs[i].y);
      g.arc(cs[i].x, cs[i].y, cs[i].r + grow, 0, 6.2832);
    }
  }

  /* A blobby cluster (cloud, cherry canopy) drawn as a union of discs: one
   * oversized pass in the outline colour gives a single clean silhouette edge,
   * then the fills are clipped inside it. */
  function cluster(g, cs, lw, paint) {
    circlesPath(g, cs, lw);
    g.fillStyle = C.line;
    g.fill();
    g.save();
    circlesPath(g, cs, 0);
    g.clip();
    paint(g);
    g.restore();
  }

  // ---------------------------------------------------------- swooping roof

  /* Sampled profile of a pagoda eave: from the left tip, sagging down and back
   * up over the ridge, then mirrored. Each sample carries its own thickness so
   * the roof is a fat wedge at the ridge and a thin blade at the tips. */
  function roofPts(cx, eaveY, halfW, rise, flick, sag, thMin, thMax) {
    var rw = halfW * 0.15, yTop = eaveY - rise, out = [], i, t, u, x, y;
    var N = 13;
    for (i = 0; i <= N; i++) {
      t = i / N; u = 1 - t;
      x = u * u * (cx - halfW) + 2 * u * t * (cx - halfW * 0.52) + t * t * (cx - rw);
      y = u * u * (eaveY - flick) + 2 * u * t * (eaveY + sag) + t * t * yTop;
      out.push({ x: x, y: y, th: 0 });
    }
    for (i = N; i >= 0; i--) {
      t = i / N; u = 1 - t;
      x = u * u * (cx - halfW) + 2 * u * t * (cx - halfW * 0.52) + t * t * (cx - rw);
      y = u * u * (eaveY - flick) + 2 * u * t * (eaveY + sag) + t * t * yTop;
      out.push({ x: 2 * cx - x, y: y, th: 0 });
    }
    var n = out.length;
    for (i = 0; i < n; i++) {
      var f = Math.sin(Math.PI * (i / (n - 1)));
      out[i].th = thMin + (thMax - thMin) * Math.pow(f, 0.6);
    }
    return out;
  }

  // Band between two fractions of each sample's thickness.
  function bandPath(g, pts, f0, f1) {
    var n = pts.length, i;
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y + pts[0].th * f0);
    for (i = 1; i < n; i++) g.lineTo(pts[i].x, pts[i].y + pts[i].th * f0);
    for (i = n - 1; i >= 0; i--) g.lineTo(pts[i].x, pts[i].y + pts[i].th * f1);
    g.closePath();
  }

  function drawRoof(g, cx, eaveY, halfW, m, lw) {
    var rise = halfW * 0.32;
    var pts = roofPts(cx, eaveY, halfW, rise, rise * 0.44, rise * 0.52,
      halfW * 0.055, halfW * 0.19);
    bandPath(g, pts, 0, 1); g.fillStyle = m.base; g.fill();
    bandPath(g, pts, 0, 0.32); g.fillStyle = m.hi; g.fill();
    bandPath(g, pts, 0.70, 1); g.fillStyle = m.lo; g.fill();

    // tile ribs running down the slope
    g.save();
    bandPath(g, pts, 0, 1); g.clip();
    g.strokeStyle = rgba(C.line, 0.30);
    g.lineWidth = Math.max(0.8, halfW * 0.012);
    for (var i = 1; i < pts.length - 1; i++) {
      g.beginPath();
      g.moveTo(pts[i].x, pts[i].y + pts[i].th * 0.10);
      g.lineTo(pts[i].x, pts[i].y + pts[i].th * 0.98);
      g.stroke();
    }
    g.restore();

    bandPath(g, pts, 0, 1); ink(g, lw);

    // a gold ridge cap, the way a temple roof crests
    var rw = halfW * 0.17;
    celRect(g, cx - rw, eaveY - rise - halfW * 0.055, rw * 2, halfW * 0.075,
      M.gold, lw * 0.7, false);
    return rise;
  }

  // Shallow curved beam — the torii's kasagi and crossbars.
  function arcBar(g, cx, y, halfW, rise, th, m, lw) {
    var pts = [], i, t, u, N = 16;
    for (i = 0; i <= N; i++) {
      t = i / N; u = 1 - t;
      pts.push({
        x: (cx - halfW) + halfW * 2 * t,
        y: u * u * (y - rise) + 2 * u * t * (y + rise * 0.85) + t * t * (y - rise),
        th: th,
      });
    }
    bandPath(g, pts, 0, 1); g.fillStyle = m.base; g.fill();
    bandPath(g, pts, 0, 0.34); g.fillStyle = m.hi; g.fill();
    bandPath(g, pts, 0.74, 1); g.fillStyle = m.lo; g.fill();
    bandPath(g, pts, 0, 1); ink(g, lw);
  }

  // ------------------------------------------------------------------- sky

  function paintSky(g, rng, w, h) {
    var grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0.00, "#0f1c52");
    grd.addColorStop(0.14, "#22276d");
    grd.addColorStop(0.30, "#4c3184");
    grd.addColorStop(0.44, "#8a3a80");
    grd.addColorStop(0.56, "#cf4a5c");
    grd.addColorStop(0.66, "#ef6f2e");
    grd.addColorStop(0.76, "#ff9d24");
    grd.addColorStop(0.85, "#ffc73c");
    grd.addColorStop(0.93, "#ffe37a");
    grd.addColorStop(1.00, "#ffeeb4");
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);

    var sx = w * 0.585, sy = 352, sr = 78, i;

    // sun rays, laid down before the disc so they read as haze not as spokes
    g.save();
    g.translate(sx, sy);
    for (i = 0; i < 9; i++) {
      var a = -Math.PI * 0.5 + (i - 4) * 0.30 + (rng() - 0.5) * 0.10;
      var spread = 0.045 + rng() * 0.055;
      var len = 340 + rng() * 260;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(Math.cos(a - spread) * len, Math.sin(a - spread) * len);
      g.lineTo(Math.cos(a + spread) * len, Math.sin(a + spread) * len);
      g.closePath();
      g.fillStyle = rgba(C.sunGlow, 0.055 + rng() * 0.045);
      g.fill();
    }
    g.restore();

    // bloom around the disc
    var glow = g.createRadialGradient(sx, sy, sr * 0.6, sx, sy, sr * 3.9);
    glow.addColorStop(0, rgba(C.sunGlow, 0.62));
    glow.addColorStop(0.35, rgba(C.sunGlow, 0.24));
    glow.addColorStop(1, rgba(C.sunGlow, 0));
    g.fillStyle = glow;
    g.fillRect(sx - sr * 4, sy - sr * 4, sr * 8, sr * 8);

    // the disc: two flat tones and a hard rim
    g.beginPath(); g.arc(sx, sy, sr, 0, 6.2832);
    g.fillStyle = C.sunDisc; g.fill();
    g.lineWidth = 3.5; g.strokeStyle = C.sunRim; g.stroke();
    g.beginPath(); g.arc(sx, sy - sr * 0.10, sr * 0.70, 0, 6.2832);
    g.fillStyle = C.sunCore; g.fill();

    /* Horizontal haze bars cutting the lower half of the disc — the cheap old
     * trick that instantly reads as a pixel-art sunset. */
    g.save();
    g.beginPath(); g.arc(sx, sy, sr + 2, 0, 6.2832); g.clip();
    for (i = 0; i < 6; i++) {
      var by = sy + sr * (0.06 + i * 0.16);
      g.fillStyle = rgba(i < 3 ? "#ff9d24" : "#ef6f2e", 0.42 + i * 0.07);
      g.fillRect(sx - sr - 4, by, sr * 2 + 8, 2.5 + i * 1.4);
    }
    g.restore();

    // a hot band sitting on the horizon
    var hz = g.createRadialGradient(sx, 408, 0, sx, 408, w * 0.62);
    hz.addColorStop(0, rgba(C.horizon, 0.62));
    hz.addColorStop(0.45, rgba(C.horizon, 0.24));
    hz.addColorStop(1, rgba(C.horizon, 0));
    g.fillStyle = hz;
    g.fillRect(0, 300, w, h - 300);
  }

  // ---------------------------------------------------------------- clouds

  /* Flat cartoon clouds: a union of discs filled hot orange, then the same
   * union shifted up and filled violet, leaving an underlit rim. Hard outline
   * on top, exactly the way a sprite would be drawn. */
  function paintClouds(g, rng, w, h) {
    var i, k;

    /* Successive fills of the same union, each shifted a little further up,
     * leave a stack of hard-edged bands: hot at the underside, cool on top. */
    function oneCloud(cx, cy, wid, hei, lift, tones) {
      var cs = [], n = 3 + Math.floor(rng() * 3), j;
      for (j = 0; j < n; j++) {
        var t = n === 1 ? 0.5 : j / (n - 1);
        cs.push({
          x: cx + (t - 0.5) * wid,
          y: cy - Math.sin(Math.PI * t) * hei * 0.30 + (rng() - 0.5) * hei * 0.16,
          r: hei * (0.46 + rng() * 0.42),
        });
      }
      cs.push({ x: cx - wid * 0.18, y: cy + hei * 0.16, r: hei * 0.52 });
      cs.push({ x: cx + wid * 0.22, y: cy + hei * 0.14, r: hei * 0.46 });
      cluster(g, cs, 2.6, function (gg) {
        gg.fillStyle = tones[0];
        gg.fillRect(cx - wid, cy - hei * 4, wid * 2, hei * 8);
        var shift = [0.45, 1.35, 2.6];
        for (var q = 0; q < 3; q++) {
          gg.save();
          gg.translate(0, -lift * shift[q]);
          circlesPath(gg, cs, 0);
          gg.fillStyle = tones[q + 1];
          gg.fill();
          gg.restore();
        }
      });
    }

    var hot = [C.cloudHot, C.cloudLit, C.cloudMid, C.cloudTop];
    var cool = ["#ffb877", "#e08a72", "#a8689b", "#6d4f96"];

    // big statement clouds up high
    for (i = 0; i < 5; i++) {
      var cx = (i + 0.15 + rng() * 0.7) * (w / 5);
      var cy = 34 + rng() * 96;
      var wid = 120 + rng() * 170;
      oneCloud(cx, cy, wid, 24 + rng() * 20, 8 + rng() * 5, hot);
    }
    // thin low ones near the ridge line
    for (i = 0; i < 4; i++) {
      oneCloud(rng() * w, 168 + rng() * 46, 90 + rng() * 130, 11 + rng() * 7, 5, cool);
    }

    // distant birds
    g.strokeStyle = C.line;
    g.lineCap = "round";
    for (k = 0; k < 6; k++) {
      var bx = 80 + rng() * (w - 160), by = 140 + rng() * 80;
      var s = 4 + rng() * 4;
      g.lineWidth = Math.max(1.2, s * 0.34);
      g.beginPath();
      g.moveTo(bx - s * 2, by);
      g.quadraticCurveTo(bx - s, by - s * 0.95, bx, by - s * 0.15);
      g.quadraticCurveTo(bx + s, by - s * 0.95, bx + s * 2, by);
      g.stroke();
    }
  }

  // ------------------------------------------------------- far mountains

  function ridgeLine(rng, w, baseY, peakY, peaks) {
    var pts = [{ x: -30, y: baseY }], peakIdx = [], i;
    var span = w + 60, seg = span / peaks, rise = baseY - peakY;
    for (i = 0; i < peaks; i++) {
      var x0 = -30 + seg * i;
      var px = x0 + seg * (0.24 + rng() * 0.5);
      var py = peakY + rise * rng() * 0.42;
      pts.push({ x: x0 + (px - x0) * 0.42, y: py + (baseY - py) * (0.48 + rng() * 0.22) });
      pts.push({ x: px - seg * 0.11, y: py + (baseY - py) * 0.15 });
      peakIdx.push(pts.length);
      pts.push({ x: px, y: py });
      pts.push({ x: px + seg * 0.13, y: py + (baseY - py) * 0.13 });
      pts.push({ x: x0 + seg, y: py + (baseY - py) * (0.52 + rng() * 0.28) });
    }
    pts.push({ x: w + 30, y: baseY });
    return { pts: pts, peaks: peakIdx };
  }

  function fillRidge(g, pts, bottomY, dy, color) {
    g.beginPath();
    g.moveTo(pts[0].x, pts[0].y + dy);
    for (var i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y + dy);
    g.lineTo(pts[pts.length - 1].x, bottomY);
    g.lineTo(pts[0].x, bottomY);
    g.closePath();
    g.fillStyle = color;
    g.fill();
  }

  /* Three stacked fills give the whole range its hard outline and its warm rim
   * light in one pass each: black crest, then gold, then the body colour. */
  function range(g, rng, w, bottomY, baseY, peakY, peaks, body, rim, snow) {
    var R = ridgeLine(rng, w, baseY, peakY, peaks), i;
    fillRidge(g, R.pts, bottomY, 0, C.line);
    fillRidge(g, R.pts, bottomY, 3, rim);
    fillRidge(g, R.pts, bottomY, 6.5, body);

    if (snow) {
      g.save();
      fillRidge(g, R.pts, bottomY, 6.5, body);
      g.clip();
      for (i = 0; i < R.peaks.length; i++) {
        var p = R.pts[R.peaks[i]];
        var sw = 16 + rng() * 16, sh = 14 + rng() * 16;
        g.beginPath();
        g.moveTo(p.x, p.y + 5);
        g.lineTo(p.x - sw * 0.5, p.y + sh);
        g.lineTo(p.x - sw * 0.18, p.y + sh * 0.62);
        g.lineTo(p.x + sw * 0.10, p.y + sh * 0.95);
        g.lineTo(p.x + sw * 0.34, p.y + sh * 0.55);
        g.lineTo(p.x + sw * 0.5, p.y + sh * 0.88);
        g.closePath();
        g.fillStyle = C.snow;
        g.fill();
      }
      g.restore();
    }
    return R;
  }

  function paintFar(g, rng, w, h) {
    range(g, rng, w, h, 186, 22, 5, C.farA, C.rimA, true);
    range(g, rng, w, h, 196, 62, 6, C.farB, C.rimB, false);
    range(g, rng, w, h, 206, 106, 7, C.farC, C.rimC, false);

    // the valley haze that keeps the band above the fighters calm
    var hz = g.createLinearGradient(0, 130, 0, h);
    hz.addColorStop(0, rgba(C.haze, 0));
    hz.addColorStop(0.55, rgba(C.haze, 0.42));
    hz.addColorStop(1, rgba(C.haze, 0.95));
    g.fillStyle = hz;
    g.fillRect(0, 130, w, h - 130);
  }

  // ------------------------------------------------------------- mid-ground

  function pagoda(g, rng, cx, baseY, halfW, lw) {
    var tiers = 5, i, y = baseY, hw = halfW, bodyH = halfW * 0.46;

    // the stone plinth it stands on
    celRect(g, cx - halfW * 0.78, baseY - 8, halfW * 1.56, 22, M.grey, lw, false);

    for (i = 0; i < tiers; i++) {
      var bw = hw * 1.24, bx = cx - bw * 0.5, bt = y - bodyH;

      celRect(g, bx, bt, bw, bodyH, M.lacquer, lw, true);

      // columns and a dark shrine opening
      g.fillStyle = rgba(M.lacquer.lo, 0.75);
      var cols = 3;
      for (var k = 1; k < cols; k++) {
        g.fillRect(bx + (bw * k) / cols - 1.6, bt + 2, 3.2, bodyH - 4);
      }
      var ow = bw * 0.22, oh = bodyH * 0.52;
      g.fillStyle = "#2a1520";
      g.fillRect(cx - ow * 0.5, bt + bodyH * 0.30, ow, oh);
      g.lineWidth = lw * 0.7; g.strokeStyle = C.line;
      g.strokeRect(cx - ow * 0.5, bt + bodyH * 0.30, ow, oh);
      // a lit paper lantern in the opening
      g.fillStyle = rgba("#ffb454", 0.9);
      g.fillRect(cx - ow * 0.22, bt + bodyH * 0.40, ow * 0.44, oh * 0.42);

      // balcony rail under the body
      celRect(g, bx - hw * 0.10, y - 5, bw + hw * 0.20, 8, M.wood, lw * 0.8, false);

      var rise = drawRoof(g, cx, bt, hw, M.tile, lw);
      y = bt - rise * 0.80;
      hw *= 0.85;
      bodyH *= 0.88;
    }

    // gold finial: stacked rings and a flame
    var fy = y;
    celRect(g, cx - halfW * 0.045, fy - halfW * 0.30, halfW * 0.09, halfW * 0.30, M.gold, lw * 0.8, true);
    for (i = 0; i < 4; i++) {
      var ry = fy - halfW * (0.055 + i * 0.065);
      var rw2 = halfW * (0.12 - i * 0.018);
      g.beginPath();
      g.ellipse(cx, ry, rw2, halfW * 0.026, 0, 0, 6.2832);
      g.fillStyle = M.gold.base; g.fill();
      ink(g, lw * 0.6);
    }
    g.beginPath();
    g.moveTo(cx, fy - halfW * 0.44);
    g.quadraticCurveTo(cx + halfW * 0.075, fy - halfW * 0.34, cx, fy - halfW * 0.28);
    g.quadraticCurveTo(cx - halfW * 0.075, fy - halfW * 0.34, cx, fy - halfW * 0.44);
    g.closePath();
    g.fillStyle = M.gold.hi; g.fill(); ink(g, lw * 0.7);
  }

  function torii(g, cx, baseY, halfW, height, lw) {
    var topY = baseY - height;
    var legW = halfW * 0.19, lean = halfW * 0.055;

    taper(g, cx - halfW, baseY, legW, cx - halfW + lean, topY + height * 0.10, legW * 0.82, M.lacquer, lw);
    taper(g, cx + halfW, baseY, legW, cx + halfW - lean, topY + height * 0.10, legW * 0.82, M.lacquer, lw);

    // nuki — the lower tie beam
    celRect(g, cx - halfW * 1.06, topY + height * 0.20, halfW * 2.12, height * 0.055,
      M.lacquer, lw, false);
    // plaque
    celRect(g, cx - halfW * 0.14, topY + height * 0.075, halfW * 0.28, height * 0.13,
      M.wood, lw, false);
    g.fillStyle = M.gold.base;
    g.fillRect(cx - halfW * 0.075, topY + height * 0.10, halfW * 0.15, height * 0.018);
    g.fillRect(cx - halfW * 0.075, topY + height * 0.145, halfW * 0.15, height * 0.018);

    // shimaki + kasagi — the double top rail, upswept
    celRect(g, cx - halfW * 1.16, topY + height * 0.085, halfW * 2.32, height * 0.045,
      M.lacquer, lw, false);
    arcBar(g, cx, topY + height * 0.055, halfW * 1.30, height * 0.045, height * 0.055,
      M.tile, lw);
  }

  function cherry(g, rng, x, baseY, trunkH, spread, m, lw) {
    var lean = (rng() - 0.5) * spread * 0.3;
    var tx = x + lean, ty = baseY - trunkH;
    taper(g, x, baseY + 4, spread * 0.30, tx, ty, spread * 0.13, M.trunk, lw);
    var i, b;
    for (b = 0; b < 3; b++) {
      var a = -1.9 + b * 0.85 + (rng() - 0.5) * 0.35;
      var bl = spread * (0.42 + rng() * 0.3);
      taper(g, tx, ty + spread * 0.10, spread * 0.13,
        tx + Math.cos(a) * bl, ty + spread * 0.10 + Math.sin(a) * bl, spread * 0.045,
        M.trunk, lw * 0.8);
    }

    var cs = [], n = 7 + Math.floor(rng() * 4);
    for (i = 0; i < n; i++) {
      var t = i / (n - 1);
      cs.push({
        x: tx + (t - 0.5) * spread * 1.5 + (rng() - 0.5) * spread * 0.16,
        y: ty - spread * (0.10 + rng() * 0.34) + Math.abs(t - 0.5) * spread * 0.34,
        r: spread * (0.28 + rng() * 0.20),
      });
    }
    cluster(g, cs, lw, function (gg) {
      var bx = tx - spread * 1.4, by = ty - spread * 1.1;
      gg.fillStyle = m.base;
      gg.fillRect(bx, by, spread * 2.8, spread * 2.2);
      var j;
      for (j = 0; j < 10; j++) {
        gg.fillStyle = m.hi;
        gg.beginPath();
        gg.arc(tx + (rng() - 0.5) * spread * 1.25,
          ty - spread * (0.22 + rng() * 0.40), spread * (0.10 + rng() * 0.13), 0, 6.2832);
        gg.fill();
      }
      for (j = 0; j < 8; j++) {
        gg.fillStyle = m.lo;
        gg.beginPath();
        gg.arc(tx + (rng() - 0.5) * spread * 1.35,
          ty + spread * (rng() * 0.16 - 0.02), spread * (0.09 + rng() * 0.12), 0, 6.2832);
        gg.fill();
      }
    });
  }

  // A small hanging paper lantern, used for the strings and the near layer.
  function lantern(g, x, y, w, h, lw, glow) {
    g.beginPath();
    g.ellipse(x, y + h * 0.5, w * 0.5, h * 0.5, 0, 0, 6.2832);
    g.fillStyle = M.paper.base; g.fill();
    g.save();
    g.beginPath();
    g.ellipse(x, y + h * 0.5, w * 0.5, h * 0.5, 0, 0, 6.2832);
    g.clip();
    g.fillStyle = M.paper.hi;
    g.fillRect(x - w * 0.5, y, w * 0.34, h);
    g.fillStyle = M.paper.lo;
    g.fillRect(x + w * 0.24, y, w * 0.26, h);
    g.strokeStyle = rgba(C.line, 0.22);
    g.lineWidth = Math.max(0.7, h * 0.035);
    for (var i = 1; i < 4; i++) {
      g.beginPath();
      g.moveTo(x - w * 0.5, y + (h * i) / 4);
      g.lineTo(x + w * 0.5, y + (h * i) / 4);
      g.stroke();
    }
    g.restore();
    g.beginPath();
    g.ellipse(x, y + h * 0.5, w * 0.5, h * 0.5, 0, 0, 6.2832);
    ink(g, lw);
    g.fillStyle = C.line;
    g.fillRect(x - w * 0.22, y - h * 0.06, w * 0.44, h * 0.10);
    g.fillRect(x - w * 0.18, y + h * 0.96, w * 0.36, h * 0.09);
    if (glow) {
      var rg = g.createRadialGradient(x, y + h * 0.5, 0, x, y + h * 0.5, w * 1.9);
      rg.addColorStop(0, rgba("#ffb454", 0.42));
      rg.addColorStop(1, rgba("#ffb454", 0));
      g.fillStyle = rg;
      g.fillRect(x - w * 2, y - h, w * 4, h * 3);
    }
  }

  function lanternString(g, x0, y0, x1, y1, sagY, count, size, lw) {
    var i, t, u, px, py;
    g.beginPath();
    g.moveTo(x0, y0);
    g.quadraticCurveTo((x0 + x1) * 0.5, sagY, x1, y1);
    g.strokeStyle = C.line;
    g.lineWidth = lw * 0.8;
    g.stroke();
    for (i = 0; i < count; i++) {
      t = (i + 0.5) / count; u = 1 - t;
      px = u * u * x0 + 2 * u * t * (x0 + x1) * 0.5 + t * t * x1;
      py = u * u * y0 + 2 * u * t * sagY + t * t * y1;
      lantern(g, px, py + size * 0.35, size * 0.78, size, lw * 0.7, false);
    }
  }

  function paintMid(g, rng, w, h) {
    var base = 328, lw = 2.6;

    // a low side hall tucked behind the trees on the left
    var hx = w * 0.045;
    celRect(g, hx - 46, base - 46, 92, 46, M.stone, lw, true);
    drawRoof(g, hx, base - 46, 70, M.tile, lw);

    // a second, further hall on the right
    var h2 = w * 0.965;
    celRect(g, h2 - 40, base - 38, 80, 38, M.stone, lw, true);
    drawRoof(g, h2, base - 38, 60, M.tile, lw);

    torii(g, w * 0.19, base, 88, 176, lw);
    pagoda(g, rng, w * 0.635, base, 92, lw);

    cherry(g, rng, w * 0.355, base, 92, 74, M.bloom, lw);
    cherry(g, rng, w * 0.855, base, 78, 62, M.bloom, lw);
    cherry(g, rng, w * 0.475, base, 62, 48, M.bloom, lw);

    // strings of small lanterns crossing the courtyard
    lanternString(g, w * 0.19, 156, w * 0.355, 196, 214, 6, 13, lw);
    lanternString(g, w * 0.475, 214, w * 0.635, 190, 250, 5, 12, lw);

    // haze so everything low in the frame settles into a calm mid-tone
    var hz = g.createLinearGradient(0, 232, 0, h);
    hz.addColorStop(0, rgba(C.haze, 0));
    hz.addColorStop(1, rgba(C.haze, 0.72));
    g.fillStyle = hz;
    g.fillRect(0, 232, w, h - 232);
  }

  // ------------------------------------------------------------- near layer

  function stoneLantern(g, x, baseY, sc, lw) {
    celRect(g, x - 17 * sc, baseY - 12 * sc, 34 * sc, 12 * sc, M.grey, lw, false);
    celRect(g, x - 7 * sc, baseY - 40 * sc, 14 * sc, 28 * sc, M.grey, lw, true);
    celRect(g, x - 19 * sc, baseY - 48 * sc, 38 * sc, 9 * sc, M.grey, lw, false);
    // the light box, glowing
    celRect(g, x - 14 * sc, baseY - 70 * sc, 28 * sc, 22 * sc, M.grey, lw, true);
    g.fillStyle = "#ffcf6a";
    g.fillRect(x - 8 * sc, baseY - 65 * sc, 16 * sc, 13 * sc);
    g.lineWidth = lw * 0.7; g.strokeStyle = C.line;
    g.strokeRect(x - 8 * sc, baseY - 65 * sc, 16 * sc, 13 * sc);
    drawRoof(g, x, baseY - 70 * sc, 24 * sc, M.tile, lw);
    var rg = g.createRadialGradient(x, baseY - 58 * sc, 0, x, baseY - 58 * sc, 52 * sc);
    rg.addColorStop(0, rgba("#ffb454", 0.30));
    rg.addColorStop(1, rgba("#ffb454", 0));
    g.fillStyle = rg;
    g.fillRect(x - 60 * sc, baseY - 110 * sc, 120 * sc, 120 * sc);
  }

  function banner(g, rng, x, baseY, topY, lw) {
    // pole
    taper(g, x, baseY, 11, x, topY, 8, M.wood, lw);
    g.beginPath();
    g.arc(x, topY - 6, 7, 0, 6.2832);
    g.fillStyle = M.gold.base; g.fill(); ink(g, lw);
    // crossbar
    celRect(g, x - 4, topY + 22, 42, 7, M.wood, lw, false);

    // the cloth, with a wavy hem
    var bw = 30, y0 = topY + 30, y1 = y0 + 108, bx = x + 6;
    var pts = [{ x: bx, y: y0 }, { x: bx + bw, y: y0 }], i;
    for (i = 4; i >= 0; i--) {
      pts.push({ x: bx + (bw * i) / 4, y: y1 + Math.sin(i * 1.9 + 0.6) * 5 });
    }
    poly(g, pts); g.fillStyle = M.cloth.base; g.fill();
    g.save(); poly(g, pts); g.clip();
    g.fillStyle = M.cloth.hi; g.fillRect(bx, y0, bw * 0.30, y1 - y0 + 8);
    g.fillStyle = M.cloth.lo; g.fillRect(bx + bw * 0.74, y0, bw * 0.26, y1 - y0 + 8);
    g.fillStyle = pal.white || "#fdf6e8";
    g.fillRect(bx, y0 + 8, bw, 9);
    g.fillRect(bx, y0 + 74, bw, 7);
    g.beginPath();
    g.arc(bx + bw * 0.5, y0 + 44, 10, 0, 6.2832);
    g.fillStyle = M.gold.base; g.fill();
    g.lineWidth = lw * 0.8; g.strokeStyle = M.gold.lo; g.stroke();
    g.restore();
    poly(g, pts); ink(g, lw);
  }

  function paintNear(g, rng, w, h) {
    var lw = 3, base = 402, i;

    // a rope of big paper lanterns across the very top of the frame
    g.beginPath();
    g.moveTo(-10, 12);
    g.quadraticCurveTo(w * 0.5, 44, w + 10, 12);
    g.strokeStyle = C.line; g.lineWidth = lw; g.stroke();
    var n = Math.max(4, Math.round(w / 190));
    for (i = 0; i < n; i++) {
      var t = (i + 0.5) / n, u = 1 - t;
      var px = u * u * -10 + 2 * u * t * w * 0.5 + t * t * (w + 10);
      var py = u * u * 12 + 2 * u * t * 44 + t * t * 12;
      g.strokeStyle = C.line; g.lineWidth = lw * 0.7;
      g.beginPath(); g.moveTo(px, py); g.lineTo(px, py + 14); g.stroke();
      lantern(g, px, py + 14, 30, 40, lw * 0.8, true);
    }

    banner(g, rng, w * 0.115, base, 150, lw);
    banner(g, rng, w * 0.845, base, 164, lw);

    stoneLantern(g, w * 0.31, base, 1.0, lw);
    stoneLantern(g, w * 0.66, base, 0.92, lw);

    // haze at the foot so the near layer never fights the fighters
    var hz = g.createLinearGradient(0, 320, 0, h);
    hz.addColorStop(0, rgba(C.haze, 0));
    hz.addColorStop(1, rgba(C.haze, 0.52));
    g.fillStyle = hz;
    g.fillRect(0, 320, w, h - 320);
  }

  // -------------------------------------------------------- terrace + wall

  function courtWall(g, rng, w, fy) {
    var top = fy - 48, lw = 2.6, x;

    // wall face
    celRect(g, -4, top + 10, w + 8, fy - top - 10, M.stone, 0, false);
    // recessed panels
    var step = 96;
    for (x = -20; x < w + 20; x += step) {
      var px = x + 14, pw = step - 30, py = top + 18, ph = fy - top - 30;
      g.fillStyle = M.stone.lo;
      g.fillRect(px, py, pw, ph);
      g.fillStyle = rgba("#7d6a49", 0.55);
      g.fillRect(px, py, pw, 3);
      g.fillStyle = M.stone.hi;
      g.fillRect(px, py + ph - 3, pw, 3);
      g.lineWidth = 1.6; g.strokeStyle = rgba(C.line, 0.65);
      g.strokeRect(px, py, pw, ph);
      // pilaster between panels
      celRect(g, x - 8, top + 10, 16, fy - top - 10, M.stone, 1.6, true);
    }

    // a red lacquer trim band, then the cap rail
    g.fillStyle = M.lacquer.lo;
    g.fillRect(-4, top + 10, w + 8, 5);
    celRect(g, -6, top, w + 12, 12, M.stone, lw, false);

    // the wall's own shadow pooling on the paving
    var sh = g.createLinearGradient(0, fy, 0, fy + 26);
    sh.addColorStop(0, rgba("#4a2b3c", 0.42));
    sh.addColorStop(1, rgba("#4a2b3c", 0));
    g.fillStyle = sh;
    g.fillRect(0, fy, w, 26);
    g.fillStyle = rgba(C.line, 0.85);
    g.fillRect(0, fy - 1, w, 2.4);
  }

  function paintGround(g, rng, w, h, fy) {
    var i, r, x;
    courtWall(g, rng, w, fy);

    /* Paving. A gentle perspective fan from a vanishing point well above the
     * floor line, with rows bunching toward the back. */
    var vpX = w * 0.5, vpY = fy - 200, rows = 7, D = h - fy;
    var ys = [];
    for (i = 0; i <= rows; i++) ys.push(fy + D * Math.pow(i / rows, 1.62));
    function sAt(y) { return (y - vpY) / (fy - vpY); }
    function xAt(bx, y) { return vpX + (bx - vpX) * sAt(y); }

    g.fillStyle = M.slab.base;
    g.fillRect(0, fy, w, D);

    var step = 82;
    for (r = 0; r < rows; r++) {
      var yA = ys[r], yB = ys[r + 1];
      var off = (r % 2) * step * 0.5;
      // alternating slab tone, one quad at a time
      var col = 0;
      for (x = -w; x < w * 2; x += step) {
        col++;
        if ((col + r) % 2) continue;
        var a0 = xAt(x + off, yA), a1 = xAt(x + off + step, yA);
        var b0 = xAt(x + off, yB), b1 = xAt(x + off + step, yB);
        if (a1 < -20 && b1 < -20) continue;
        if (a0 > w + 20 && b0 > w + 20) continue;
        g.beginPath();
        g.moveTo(a0, yA); g.lineTo(a1, yA); g.lineTo(b1, yB); g.lineTo(b0, yB);
        g.closePath();
        g.fillStyle = rgba(M.slab.lo, 0.30);
        g.fill();
      }
      // vertical joints
      g.strokeStyle = rgba(C.line, 0.38 + r * 0.055);
      g.lineWidth = 1 + r * 0.32;
      for (x = -w; x < w * 2; x += step) {
        var jx0 = xAt(x + off, yA), jx1 = xAt(x + off, yB);
        if (jx0 < -20 && jx1 < -20) continue;
        if (jx0 > w + 20 && jx1 > w + 20) continue;
        g.beginPath(); g.moveTo(jx0, yA); g.lineTo(jx1, yB); g.stroke();
      }
      // horizontal course, with a lit top edge on the slab below it
      if (r > 0) {
        g.strokeStyle = rgba(C.line, 0.42 + r * 0.06);
        g.lineWidth = 1.2 + r * 0.42;
        g.beginPath(); g.moveTo(0, yA); g.lineTo(w, yA); g.stroke();
        g.strokeStyle = rgba(M.slab.hi, 0.55);
        g.lineWidth = 1 + r * 0.28;
        g.beginPath(); g.moveTo(0, yA + 1.6 + r * 0.4); g.lineTo(w, yA + 1.6 + r * 0.4); g.stroke();
      }
    }

    /* Long shadows thrown toward the camera — the sun is behind the temple, so
     * everything reaches out of the screen. */
    g.save();
    g.beginPath(); g.rect(0, fy, w, D); g.clip();
    for (i = 0; i < 9; i++) {
      var sx = rng() * w, sw = 26 + rng() * 60;
      g.beginPath();
      g.moveTo(sx, fy);
      g.lineTo(sx + sw, fy);
      g.lineTo(xAt(sx + sw * 2.4, h), h);
      g.lineTo(xAt(sx - sw * 1.2, h), h);
      g.closePath();
      g.fillStyle = rgba("#5c3348", 0.055 + rng() * 0.05);
      g.fill();
    }
    // grit and chips
    for (i = 0; i < 200; i++) {
      var t = rng();
      var gy = fy + D * (0.03 + t * t * 0.96);
      g.globalAlpha = 0.05 + rng() * 0.13;
      g.fillStyle = rng() < 0.5 ? C.line : M.slab.hi;
      g.beginPath();
      g.ellipse(rng() * w, gy, 1 + rng() * 6 * (0.3 + t), 0.6 + rng() * 1.6, 0, 0, 6.2832);
      g.fill();
    }
    g.globalAlpha = 1;
    // a few cracks
    g.strokeStyle = rgba(C.line, 0.28);
    for (i = 0; i < 7; i++) {
      var cx0 = rng() * w, cy0 = fy + D * (0.15 + rng() * 0.8);
      g.lineWidth = 0.8 + rng();
      g.beginPath();
      g.moveTo(cx0, cy0);
      for (var k = 0; k < 4; k++) {
        cx0 += (rng() - 0.5) * 46;
        cy0 += (rng() - 0.35) * 16;
        g.lineTo(cx0, cy0);
      }
      g.stroke();
    }
    // warm-to-cool grade: the near paving falls into shadow, framing the fight
    var gr = g.createLinearGradient(0, fy, 0, h);
    gr.addColorStop(0, rgba("#ffca7a", 0.20));
    gr.addColorStop(0.35, rgba("#ffca7a", 0.02));
    gr.addColorStop(1, rgba("#43263a", 0.42));
    g.fillStyle = gr;
    g.fillRect(0, fy, w, D);
    g.restore();
  }

  // ---------------------------------------------------------- foreground

  /* A close cherry branch across the top corners. It reads darker and cooler
   * than the mid-ground trees because it is between us and the sun. */
  function branch(g, rng, x0, y0, dir, len, w, lw) {
    var x = x0, y = y0, a = dir > 0 ? 0.42 : Math.PI - 0.42, i;
    var wid = w;
    for (i = 0; i < 4; i++) {
      var L = len / 4 * (0.8 + rng() * 0.45);
      var nx = x + Math.cos(a) * L, ny = y + Math.sin(a) * L;
      taper(g, x, y, wid, nx, ny, wid * 0.72, M.trunk, lw);
      // a twig with a blossom cluster
      if (i > 0) {
        var ta = a + (rng() < 0.5 ? -1 : 1) * (0.7 + rng() * 0.6);
        var tl = len * (0.10 + rng() * 0.12);
        var tx = x + Math.cos(ta) * tl, ty = y + Math.sin(ta) * tl;
        taper(g, x, y, wid * 0.55, tx, ty, wid * 0.22, M.trunk, lw * 0.8);
        var cs = [], k, cn = 4 + Math.floor(rng() * 3);
        for (k = 0; k < cn; k++) {
          cs.push({
            x: tx + (rng() - 0.5) * 44,
            y: ty + (rng() - 0.5) * 34,
            r: 13 + rng() * 13,
          });
        }
        cluster(g, cs, lw, function (gg) {
          gg.fillStyle = M.bloomF.base;
          gg.fillRect(tx - 70, ty - 60, 140, 120);
          for (var q = 0; q < 6; q++) {
            gg.fillStyle = q < 3 ? M.bloomF.hi : M.bloomF.lo;
            gg.beginPath();
            gg.arc(tx + (rng() - 0.5) * 54, ty + (rng() - 0.5) * 44, 5 + rng() * 9, 0, 6.2832);
            gg.fill();
          }
        });
      }
      x = nx; y = ny;
      wid *= 0.72;
      a += (rng() - 0.35) * 0.5;
    }
  }

  function paintFore(g, rng, w, h) {
    branch(g, rng, -20, -16, 1, 330, 30, 3);
    branch(g, rng, w + 20, -22, -1, 260, 24, 3);
  }

  // ------------------------------------------------------------- petals

  var PET = [];
  function buildPetals(rng) {
    PET.length = 0;
    var tone = [
      [C.petalA, C.petalB], [C.petalB, C.petalD],
      [C.petalC, C.petalA], [C.petalD, "#a8446f"],
    ];
    for (var k = 0; k < 4; k++) {
      var sz = Math.round((9 + k * 2.4) * S.sy);
      var c = layer("pet" + k, sz * 2, sz * 2);
      var g = c.getContext("2d");
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, sz * 2, sz * 2);
      g.translate(sz, sz);
      var r = sz * 0.86;
      g.beginPath();
      g.moveTo(0, -r);
      g.bezierCurveTo(r * 0.95, -r * 0.72, r * 0.80, r * 0.52, 0, r);
      g.bezierCurveTo(-r * 0.80, r * 0.52, -r * 0.95, -r * 0.72, 0, -r);
      g.closePath();
      g.fillStyle = tone[k][0];
      g.fill();
      g.strokeStyle = rgba(C.line, 0.55);
      g.lineWidth = Math.max(1, sz * 0.10);
      g.stroke();
      g.beginPath();
      g.moveTo(0, -r * 0.85);
      g.quadraticCurveTo(r * 0.62, r * 0.10, 0, r * 0.85);
      g.quadraticCurveTo(r * 0.16, r * 0.05, 0, -r * 0.85);
      g.closePath();
      g.fillStyle = tone[k][1];
      g.fill();
      PET.push(c);
    }

    S.petals = [];
    for (var i = 0; i < 34; i++) {
      S.petals.push({
        x: rng(), y: rng(),
        vx: -18 - rng() * 34,
        vy: 22 + rng() * 40,
        sw: 0.7 + rng() * 1.9,
        ph: rng() * 9,
        amp: 10 + rng() * 30,
        rot: rng() * 6.2832,
        spin: (rng() * 2 - 1) * 2.4,
        a: 0.55 + rng() * 0.45,
        par: 0.4 + rng() * 0.9,
        spr: PET[Math.floor(rng() * PET.length)],
      });
    }
  }

  // ------------------------------------------------------------------ state

  var S = {
    seed: 1337,
    w: SW, h: SH,
    sx: 1, sy: 1,
    built: false,
    t: 0,
    intensity: 0,
    flash: 0,
    shake: 0,
    petals: [],
    vig: null,
    glow: null,
  };

  function build() {
    var w = S.w, h = S.h;
    if (!(w > 0 && h > 0)) return;
    S.sx = w / SW;
    S.sy = h / SH;
    var seed = S.seed, g;

    g = deck("sky", SW, Y.skyH);
    paintSky(g, mulberry(seed + 11), SW, Y.skyH);

    var wc = deckW(P.cloud);
    g = deck("cloud", wc, Y.cloudH);
    paintClouds(g, mulberry(seed + 23), wc, Y.cloudH);

    var wf = deckW(P.far);
    g = deck("far", wf, Y.farH);
    paintFar(g, mulberry(seed + 37), wf, Y.farH);

    var wm = deckW(P.mid);
    g = deck("mid", wm, Y.midH);
    paintMid(g, mulberry(seed + 53), wm, Y.midH);

    var wn = deckW(P.near);
    g = deck("near", wn, Y.nearH);
    paintNear(g, mulberry(seed + 67), wn, Y.nearH);

    var wg = deckW(P.gnd);
    g = deck("gnd", wg, Y.gndH);
    paintGround(g, mulberry(seed + 71), wg, Y.gndH, Y.gndPad);

    var wo = deckW(P.fore);
    g = deck("fore", wo, Y.foreH);
    paintFore(g, mulberry(seed + 89), wo, Y.foreH);

    buildPetals(mulberry(seed + 97));

    S.vig = null;   // gradients are minted lazily on the caller's context
    S.glow = null;
    S.built = true;
  }

  function ensure() {
    if (S.built) return true;
    if (!(S.w > 0 && S.h > 0)) { S.w = SW; S.h = SH; }
    build();
    return S.built;
  }

  // Parallax offset in device pixels, clamped so a layer edge never shows.
  function ox(camX, p, lw) {
    var x = -camX * p * S.sx;
    var min = S.w - lw;
    if (x < min) x = min;
    if (x > 0) x = 0;
    return Math.round(x);
  }

  // --------------------------------------------------------------- the API

  INK.Stage = {
    init: function (seed) {
      var s = seed == null ? 1337 : seed;
      s = (typeof s === "number" && isFinite(s) ? s : 1337) >>> 0;
      if (!s) s = 1337;
      if (s !== S.seed) S.built = false;
      S.seed = s;
      S.t = 0;
      S.intensity = 0;
      S.flash = 0;
      S.shake = 0;
      if (S.w > 0 && S.h > 0) build(); // safe twice: every layer is reused in place
    },

    resize: function (w, h) {
      w = Math.max(1, Math.round(w || 0));
      h = Math.max(1, Math.round(h || 0));
      if (w === S.w && h === S.h && S.built) return;
      S.w = w;
      S.h = h;
      S.built = false; // rebuilt lazily on the next draw
    },

    update: function (dt, state) {
      dt = typeof dt === "number" && dt > 0 ? Math.min(dt, 0.1) : 0;
      var st = state || {};
      S.t += dt;
      S.shake = st.shake || 0;
      S.flash = clamp01(st.flash || 0);
      var target = clamp01(st.intensity || 0);
      S.intensity += (target - S.intensity) * Math.min(1, dt * 9);
      if (!S.petals.length || !dt) return;
      var w = S.w || SW, h = S.h || SH;
      var boost = 1 + S.intensity * 2.2;
      for (var i = 0; i < S.petals.length; i++) {
        var m = S.petals[i];
        m.x += ((m.vx + Math.sin(S.t * m.sw + m.ph) * m.amp) * dt * boost) / w;
        m.y += (m.vy * dt * boost) / h;
        m.rot += m.spin * dt * boost;
        if (m.y > 1.06) m.y -= 1.12;
        else if (m.y < -0.06) m.y += 1.12;
        if (m.x > 1.06) m.x -= 1.12;
        else if (m.x < -0.06) m.x += 1.12;
      }
    },

    drawBack: function (ctx, camX, floorY) {
      if (!ensure()) return;
      camX = camX || 0;
      var w = S.w, h = S.h, sy = S.sy;
      var fy = floorY == null ? SFY * sy : floorY;
      var dy = fy - SFY * sy;   // shift if the caller's floor is not ours

      ctx.save();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";

      ctx.drawImage(CV.sky, 0, 0);
      ctx.drawImage(CV.cloud, ox(camX, P.cloud, CV.cloud.width), Math.round(Y.cloudTop * sy + dy * 0.4));
      ctx.drawImage(CV.far, ox(camX, P.far, CV.far.width), Math.round(Y.farTop * sy + dy * 0.7));
      ctx.drawImage(CV.mid, ox(camX, P.mid, CV.mid.width), Math.round(Y.midTop * sy + dy));
      ctx.drawImage(CV.near, ox(camX, P.near, CV.near.width), Math.round(Y.nearTop * sy + dy));
      ctx.drawImage(CV.gnd, ox(camX, P.gnd, CV.gnd.width), Math.round(fy - Y.gndPad * sy));

      // supers and KOs push a warm flare through the whole painting
      if (S.intensity > 0.02) {
        if (!S.glow) {
          var cy = fy - h * 0.30;
          S.glow = ctx.createRadialGradient(w * 0.5, cy, 0, w * 0.5, cy, Math.max(w, h) * 0.75);
          S.glow.addColorStop(0, rgba(C.glowWarm, 0.95));
          S.glow.addColorStop(0.5, rgba(C.glowWarm, 0.40));
          S.glow.addColorStop(1, rgba(C.glowWarm, 0));
        }
        ctx.globalAlpha = 0.22 * S.intensity;
        ctx.fillStyle = S.glow;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.restore();
    },

    drawFore: function (ctx, camX, floorY) {
      if (!ensure()) return;
      camX = camX || 0;
      var w = S.w, h = S.h, sy = S.sy, i;
      var fy = floorY == null ? SFY * sy : floorY;
      var dy = fy - SFY * sy;

      ctx.save();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";

      var jud = S.shake ? Math.round(Math.sin(S.t * 61) * S.shake * 0.4) : 0;
      ctx.drawImage(CV.fore, ox(camX, P.fore, CV.fore.width) + jud,
        Math.round(Y.foreTop * sy + dy * 0.25));

      for (i = 0; i < S.petals.length; i++) {
        var m = S.petals[i];
        var mx = mod(m.x - (camX * m.par) / w, 1.12) * w - w * 0.06;
        var my = m.y * h;
        ctx.save();
        ctx.globalAlpha = m.a;
        ctx.translate(mx, my);
        ctx.rotate(m.rot);
        ctx.drawImage(m.spr, -m.spr.width * 0.5, -m.spr.height * 0.5);
        ctx.restore();
      }

      // vignette: keeps the busy corners quiet and the centre of the fight clear
      if (!S.vig) {
        S.vig = ctx.createRadialGradient(w * 0.5, h * 0.52, h * 0.34,
          w * 0.5, h * 0.52, Math.max(w, h) * 0.76);
        S.vig.addColorStop(0, "rgba(38,18,34,0)");
        S.vig.addColorStop(0.62, "rgba(38,18,34,0.13)");
        S.vig.addColorStop(1, "rgba(38,18,34,0.42)");
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = S.vig;
      ctx.fillRect(0, 0, w, h);

      if (S.flash > 0.003) {
        ctx.globalAlpha = Math.min(0.9, S.flash * 0.9);
        ctx.fillStyle = "#fff3c4";
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    },
  };
})();
