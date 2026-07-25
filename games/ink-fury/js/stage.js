/* INK FURY — stage.js
 * The painted backdrop. A hanging-scroll of aged paper with a sumi-e landscape
 * brushed onto it: misty ridges, a pale sun, a bamboo grove, a gnarled pine
 * framing the corner, a stone terrace, and a painter's seal.
 *
 * Everything static is brushed ONCE into offscreen canvases in build() and then
 * blitted with parallax offsets every frame — the per-frame cost is a handful of
 * drawImage calls plus a few dozen drifting ink motes. Nothing re-paths.
 *
 * Brush quality comes from brush(): a stroke is a filled polygon whose half
 * width follows a quadratic pressure curve with sine wobble, and dry-brush gaps
 * are punched out afterwards with destination-out streaks — real holes, so the
 * paper below shows through the way a dry brush skips over a rough sheet.
 *
 * Attaches to window.INK.Stage. Depends on config.js (INK.pal / INK.phys).
 * Pure Canvas 2D, no assets, no network, deterministic for a given seed.
 */
(function () {
  "use strict";

  var INK = (window.INK = window.INK || {});

  var pal = INK.pal || {
    paper: "#efe6d2", paperDeep: "#e2d5ba", paperShade: "#cbbb99",
    ink: "#141018", inkSoft: "#2c2531", inkWash: "#4a4250",
    seal: "#c0392b", sealDeep: "#8e2318", gold: "#c8912f",
  };
  var STAGE_W = (INK.phys && INK.phys.stageW) || 1120;

  /* Parallax rates. Slowest sky, fastest foreground grass. The "frame" branch
   * is nearly pinned so the corner composition survives any camera position. */
  var P = {
    far: 0.10,
    midF: 0.28,
    midN: 0.46,
    frame: 0.07,
    gnd: 0.88,
    fore: 1.16,
  };

  // ---------------------------------------------------------- small maths

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function mod(a, n) { return ((a % n) + n) % n; }

  // mulberry32 — tiny, fast, and identical every load for a given seed
  function mulberry(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Layered sines standing in for 1D noise. Cheap, smooth, fully repeatable.
  function wig(t, ph) {
    return (
      Math.sin(t * 6.283 + ph) * 0.55 +
      Math.sin(t * 15.13 + ph * 1.93) * 0.31 +
      Math.sin(t * 33.71 + ph * 2.71) * 0.14
    );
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

  // One element per named layer, resized in place, so repeated resize() calls
  // never leak canvases.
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
  function ctxOf(c) {
    var g = c.getContext("2d");
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-over";
    g.lineCap = "round";
    g.lineJoin = "round";
    return g;
  }

  // ----------------------------------------------------------- brush engine

  function crp(p0, p1, p2, p3, u) {
    var u2 = u * u, u3 = u2 * u;
    return {
      x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * u +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * u2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * u3),
      y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * u +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * u2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * u3),
    };
  }

  // Catmull-Rom resample of a control polyline into n evenly indexed samples.
  function resample(pts, n) {
    var m = pts.length;
    if (m < 2) return pts.slice();
    var P2 = [pts[0]].concat(pts, [pts[m - 1]]);
    var out = new Array(n), i;
    for (i = 0; i < n; i++) {
      var t = (i / (n - 1)) * (m - 1);
      var seg = Math.floor(t);
      if (seg > m - 2) seg = m - 2;
      out[i] = crp(P2[seg], P2[seg + 1], P2[seg + 2], P2[seg + 3], t - seg);
    }
    return out;
  }

  function normals(pts) {
    var n = pts.length, out = new Array(n), i;
    for (i = 0; i < n; i++) {
      var a = pts[i > 0 ? i - 1 : 0];
      var b = pts[i < n - 1 ? i + 1 : n - 1];
      var dx = b.x - a.x, dy = b.y - a.y;
      var len = Math.sqrt(dx * dx + dy * dy);
      out[i] = len < 1e-6 ? { x: 0, y: -1 } : { x: -dy / len, y: dx / len };
    }
    return out;
  }

  function pathLen(pts) {
    var d = 0;
    for (var i = 1; i < pts.length; i++) {
      var dx = pts[i].x - pts[i - 1].x, dy = pts[i].y - pts[i - 1].y;
      d += Math.sqrt(dx * dx + dy * dy);
    }
    return d;
  }

  // Ribbon polygon: forward along one side, back along the other.
  function polyPath(g, pts, nrm, hw, mul) {
    var n = pts.length, i;
    g.beginPath();
    g.moveTo(pts[0].x + nrm[0].x * hw[0] * mul, pts[0].y + nrm[0].y * hw[0] * mul);
    for (i = 1; i < n; i++) g.lineTo(pts[i].x + nrm[i].x * hw[i] * mul, pts[i].y + nrm[i].y * hw[i] * mul);
    for (i = n - 1; i >= 0; i--) g.lineTo(pts[i].x - nrm[i].x * hw[i] * mul, pts[i].y - nrm[i].y * hw[i] * mul);
    g.closePath();
  }

  /* Dry brush. Erase a few tapered streaks along the stroke so the bristles
   * read as separated. destination-out on a transparent layer punches genuine
   * holes, which is exactly what a dry brush does to a loaded stroke. */
  function dryOut(g, rng, pts, nrm, hw, amt) {
    var n = pts.length;
    if (n < 6) return;
    /* Break-up scales with the length of the stroke, and each gap is capped in
     * samples rather than as a fraction — otherwise a long drag gets three
     * enormous holes instead of a proper skipping bristle trail. */
    var reach = Math.max(1, n / 50);
    var maxF = Math.min(0.34, 40 / n);
    var k = Math.max(1, Math.round(amt * 6 * reach)), s, i;
    g.save();
    g.globalCompositeOperation = "destination-out";
    g.fillStyle = "#000";
    for (s = 0; s < k; s++) {
      var a0 = rng() * (1 - maxF * 0.6);
      var i0 = Math.floor(a0 * (n - 1));
      var i1 = Math.min(n - 1, Math.floor((a0 + maxF * (0.25 + rng() * 0.75)) * (n - 1)));
      if (i1 - i0 < 3) continue;
      var off = (rng() * 2 - 1) * 0.72;
      var thin = 0.12 + rng() * 0.28;
      var sp = [], sh = [], sn = [];
      for (i = i0; i <= i1; i++) {
        var f = (i - i0) / (i1 - i0);
        sp.push({
          x: pts[i].x + nrm[i].x * off * hw[i],
          y: pts[i].y + nrm[i].y * off * hw[i],
        });
        sn.push(nrm[i]);
        sh.push(hw[i] * thin * Math.sin(Math.PI * f));
      }
      g.globalAlpha = 0.28 + rng() * 0.52;
      polyPath(g, sp, sn, sh, 1);
      g.fill();
    }
    // a scatter of pinholes toward the tail, where the brush runs out
    for (s = 0; s < Math.round(amt * 5 * reach); s++) {
      var ii = Math.floor((0.5 + rng() * 0.5) * (n - 1));
      var r = hw[ii] * (0.14 + rng() * 0.3);
      if (r < 0.45) continue;
      g.globalAlpha = 0.35 + rng() * 0.4;
      g.beginPath();
      g.arc(
        pts[ii].x + nrm[ii].x * (rng() * 2 - 1) * hw[ii] * 0.7,
        pts[ii].y + nrm[ii].y * (rng() * 2 - 1) * hw[ii] * 0.7,
        r, 0, 6.2832
      );
      g.fill();
    }
    g.restore();
  }

  /* One brush stroke.
   *   pts    control points
   *   w      nominal full width at full pressure
   *   p0/pm/p2  pressure at head / belly / tail (quadratic blend) — this is
   *             what gives strokes their taper
   *   wob    width jitter along the stroke
   *   lat    how far the centreline wanders sideways (0 at both ends)
   *   bleed  paint a wide faint halo first, like ink soaking into the fibre
   *   dry    0..1 amount of dry-brush break-up
   */
  function brush(g, rng, o) {
    var samples = o.samples || clamp(Math.round(pathLen(o.pts) / 5), 16, 190);
    var pts = resample(o.pts, samples);
    var n = pts.length, i, t;
    if (n < 2) return;
    var base = o.w == null ? 6 : o.w;
    var p0 = o.p0 == null ? 0.10 : o.p0;
    var pm = o.pm == null ? 1 : o.pm;
    var p2 = o.p2 == null ? 0.05 : o.p2;
    var wob = o.wob == null ? 0.16 : o.wob;
    var lat = o.lat == null ? 0.10 : o.lat;
    var ph = o.ph == null ? rng() * 9 : o.ph;
    var alpha = o.alpha == null ? 1 : o.alpha;

    var nrm = normals(pts);
    if (lat > 0) {
      for (i = 0; i < n; i++) {
        t = i / (n - 1);
        var d = lat * base * wig(t * 1.7, ph + 2.4) * Math.sin(Math.PI * t);
        pts[i] = { x: pts[i].x + nrm[i].x * d, y: pts[i].y + nrm[i].y * d };
      }
      nrm = normals(pts);
    }

    var hw = new Array(n);
    for (i = 0; i < n; i++) {
      t = i / (n - 1);
      var it = 1 - t;
      var pr = it * it * p0 + 2 * it * t * pm + t * t * p2;
      pr *= 1 + wob * wig(t * 2.6, ph);
      if (pr < 0.015) pr = 0.015;
      hw[i] = base * pr * 0.5;
    }

    g.save();
    if (o.bleed) {
      g.globalAlpha = alpha * 0.15;
      g.fillStyle = o.color;
      polyPath(g, pts, nrm, hw, 1.85);
      g.fill();
    }
    g.globalAlpha = alpha;
    g.fillStyle = o.color;
    polyPath(g, pts, nrm, hw, 1);
    g.fill();
    g.restore();

    if (o.dry) dryOut(g, rng, pts, nrm, hw, o.dry);
  }

  // A wobbly closed contour — stains, seal blocks, wash blobs.
  function blobPath(g, cx, cy, rx, ry, rough, ph, steps) {
    steps = steps || 30;
    g.beginPath();
    for (var i = 0; i <= steps; i++) {
      var a = (i / steps) * 6.2832;
      var k = 1 + rough * (
        Math.sin(a * 3 + ph) * 0.5 +
        Math.sin(a * 5.3 + ph * 1.7) * 0.3 +
        Math.sin(a * 8.1 + ph * 2.3) * 0.2
      );
      var x = cx + Math.cos(a) * rx * k, y = cy + Math.sin(a) * ry * k;
      if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
    }
    g.closePath();
  }

  // Soft elliptical wash. Used for mist, cloud bands and the sun's halo.
  function softEllipse(g, cx, cy, rx, ry, color, a0, stop) {
    g.save();
    g.translate(cx, cy);
    g.scale(Math.max(0.001, rx), Math.max(0.001, ry));
    var rg = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    rg.addColorStop(0, color === null ? "rgba(0,0,0," + a0 + ")" : rgba(color, a0));
    rg.addColorStop(stop == null ? 0.55 : stop,
      color === null ? "rgba(0,0,0," + a0 * 0.55 + ")" : rgba(color, a0 * 0.55));
    rg.addColorStop(1, color === null ? "rgba(0,0,0,0)" : rgba(color, 0));
    g.fillStyle = rg;
    g.beginPath();
    g.arc(0, 0, 1, 0, 6.2832);
    g.fill();
    g.restore();
  }

  // ------------------------------------------------------------ paper grain

  function lat2(rng, nx, ny) {
    var a = new Float32Array(nx * ny);
    for (var i = 0; i < a.length; i++) a[i] = rng();
    return { nx: nx, ny: ny, a: a };
  }
  function samp(L, x, y) {
    var nx = L.nx, ny = L.ny, a = L.a;
    var xi = Math.floor(x), yi = Math.floor(y);
    var fx = x - xi, fy = y - yi;
    var x0 = mod(xi, nx), y0 = mod(yi, ny);
    var x1 = (x0 + 1) % nx, y1 = (y0 + 1) % ny;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    var r0 = y0 * nx, r1 = y1 * nx;
    var t = a[r0 + x0] + (a[r0 + x1] - a[r0 + x0]) * fx;
    var b = a[r1 + x0] + (a[r1 + x1] - a[r1 + x0]) * fx;
    return t + (b - t) * fy;
  }

  /* A seamless paper tile: low-frequency mottle + stretched fibre in both
   * directions + per-pixel grain. Lattice frequencies divide the tile exactly,
   * so it wraps with no seam. */
  function paperTile(rng, S) {
    var c = layer("tile", S, S), g = ctxOf(c);
    var img = g.createImageData(S, S), d = img.data;
    var base = rgbOf(pal.paper);
    var L1 = lat2(rng, 4, 4);
    var L2 = lat2(rng, 12, 12);
    var L3 = lat2(rng, 28, 28);
    var LH = lat2(rng, 6, 64);
    var LV = lat2(rng, 64, 6);
    var i = 0, x, y;
    for (y = 0; y < S; y++) {
      for (x = 0; x < S; x++) {
        var m =
          samp(L1, (x * 4) / S, (y * 4) / S) * 0.50 +
          samp(L2, (x * 12) / S, (y * 12) / S) * 0.32 +
          samp(L3, (x * 28) / S, (y * 28) / S) * 0.18;
        var fh = samp(LH, (x * 6) / S, (y * 64) / S);
        var fv = samp(LV, (x * 64) / S, (y * 6) / S);
        var dv = (m - 0.5) * 14 + (fh - 0.5) * 7 + (fv - 0.5) * 4.5 + (rng() - 0.5) * 9;
        d[i] = clamp(base[0] + dv, 0, 255) | 0;
        d[i + 1] = clamp(base[1] + dv * 1.03, 0, 255) | 0;
        d[i + 2] = clamp(base[2] + dv * 1.22, 0, 255) | 0;
        d[i + 3] = 255;
        i += 4;
      }
    }
    g.putImageData(img, 0, 0);
    return c;
  }

  // --------------------------------------------------------------- painters

  function paintPaper(g, rng, w, h) {
    var tile = paperTile(rng, 256);
    g.fillStyle = g.createPattern(tile, "repeat");
    g.fillRect(0, 0, w, h);

    // broad tonal drift, so the sheet is never flat
    var i;
    for (i = 0; i < 18; i++) {
      var cx = rng() * w, cy = rng() * h, r = h * (0.16 + rng() * 0.55);
      var dark = rng() < 0.62;
      softEllipse(g, cx, cy, r, r * (0.6 + rng() * 0.7),
        dark ? pal.paperDeep : pal.paper, dark ? 0.12 : 0.18);
    }

    // a few age stains with a slightly darker tide line, like old foxing
    for (i = 0; i < 7; i++) {
      var sx = rng() * w, sy = rng() * h;
      var rx = h * (0.035 + rng() * 0.085), ry = rx * (0.55 + rng() * 0.8);
      var ph = rng() * 9;
      g.save();
      g.globalAlpha = 0.05 + rng() * 0.055;
      g.fillStyle = pal.paperShade;
      blobPath(g, sx, sy, rx, ry, 0.26, ph);
      g.fill();
      g.globalAlpha = 0.05;
      g.lineWidth = 1.5;
      g.strokeStyle = pal.paperShade;
      blobPath(g, sx, sy, rx * 1.05, ry * 1.05, 0.28, ph + 0.4);
      g.stroke();
      g.restore();
    }

    // edges darken the way a mounted sheet does
    edgeWash(g, w, h, pal.paperShade, 0.22, 0.28);
  }

  function edgeWash(g, w, h, col, aV, aH) {
    var gr;
    gr = g.createLinearGradient(0, 0, 0, h * 0.22);
    gr.addColorStop(0, rgba(col, aV));
    gr.addColorStop(1, rgba(col, 0));
    g.fillStyle = gr; g.fillRect(0, 0, w, h * 0.22);

    gr = g.createLinearGradient(0, h, 0, h * 0.74);
    gr.addColorStop(0, rgba(col, aV * 1.1));
    gr.addColorStop(1, rgba(col, 0));
    g.fillStyle = gr; g.fillRect(0, h * 0.74, w, h * 0.26);

    gr = g.createLinearGradient(0, 0, w * 0.16, 0);
    gr.addColorStop(0, rgba(col, aH));
    gr.addColorStop(1, rgba(col, 0));
    g.fillStyle = gr; g.fillRect(0, 0, w * 0.16, h);

    gr = g.createLinearGradient(w, 0, w * 0.84, 0);
    gr.addColorStop(0, rgba(col, aH));
    gr.addColorStop(1, rgba(col, 0));
    g.fillStyle = gr; g.fillRect(w * 0.84, 0, w * 0.16, h);
  }

  /* One ridge: a soft silhouette whose feet dissolve into mist, plus a darker
   * brushed crest along the skyline. */
  function ridge(g, rng, W, topY, baseY, fadeY, color, alpha, count, crestW, crestA) {
    var raw = [], i;
    var span = W + 80;
    var rise = baseY - topY;
    raw.push({ x: -40, y: baseY - rise * (0.05 + rng() * 0.12) });
    for (i = 0; i < count; i++) {
      var x0 = -40 + span * (i / count);
      var x1 = -40 + span * ((i + 1) / count);
      var pkx = x0 + (x1 - x0) * (0.28 + rng() * 0.44);
      var hgt = 0.40 + rng() * 0.60;
      raw.push({ x: x0 + (pkx - x0) * 0.5, y: baseY - rise * hgt * (0.32 + rng() * 0.24) });
      raw.push({ x: pkx, y: baseY - rise * hgt });
      raw.push({ x: pkx + (x1 - pkx) * 0.40, y: baseY - rise * hgt * (0.40 + rng() * 0.26) });
      raw.push({ x: x1, y: baseY - rise * (0.08 + rng() * 0.24) });
    }

    var line = resample(raw, Math.max(48, Math.round(span / 7)));
    var minY = 1e9, jph = rng() * 9;
    for (i = 0; i < line.length; i++) {
      var t = i / (line.length - 1);
      line[i].y += wig(t * 26, jph) * rise * 0.024 + wig(t * 73, jph * 2.1) * rise * 0.009;
      if (line[i].y < minY) minY = line[i].y;
    }

    g.save();
    g.beginPath();
    g.moveTo(line[0].x, line[0].y);
    for (i = 1; i < line.length; i++) g.lineTo(line[i].x, line[i].y);
    g.lineTo(line[line.length - 1].x, fadeY);
    g.lineTo(line[0].x, fadeY);
    g.closePath();
    var grd = g.createLinearGradient(0, minY, 0, fadeY);
    grd.addColorStop(0, rgba(color, alpha));
    grd.addColorStop(0.42, rgba(color, alpha * 0.74));
    grd.addColorStop(1, rgba(color, 0));
    g.fillStyle = grd;
    g.fill();
    g.restore();

    if (crestW > 0) {
      brush(g, rng, {
        pts: line, w: crestW, p0: 0.22, pm: 1, p2: 0.18, wob: 0.38, lat: 0,
        alpha: crestA, color: color, dry: 0.85, samples: line.length,
      });
    }
    return line;
  }

  function paintFar(g, rng, W, w, h, refY, org) {
    var i;

    /* Sun disc. Painted as clean paper reserved out of the mottle with a warm
     * breath of gold and a broken wash ring — the sumi-e way of "not painting"
     * the moon. */
    /* The disc is defined the way a sumi-e moon is: mostly by the wash laid
     * AROUND it. A drawn outline would read as draughtsmanship, so the rim
     * stroke is only a whisper on top of an annular halo. */
    var sx = org + w * 0.63, sy = h * 0.225, sr = h * 0.155;

    // annular wash: clear inside the disc, darkest just outside it
    g.save();
    g.translate(sx, sy);
    g.scale(sr * 2.4, sr * 2.4);
    var halo = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    halo.addColorStop(0, rgba(pal.inkWash, 0));
    halo.addColorStop(0.40, rgba(pal.inkWash, 0));
    halo.addColorStop(0.50, rgba(pal.inkWash, 0.115));
    halo.addColorStop(0.72, rgba(pal.inkWash, 0.045));
    halo.addColorStop(1, rgba(pal.inkWash, 0));
    g.fillStyle = halo;
    g.beginPath(); g.arc(0, 0, 1, 0, 6.2832); g.fill();
    g.restore();

    g.save();
    g.globalAlpha = 0.92;
    g.fillStyle = pal.paper;
    g.beginPath(); g.arc(sx, sy, sr, 0, 6.2832); g.fill();
    g.restore();
    softEllipse(g, sx, sy, sr * 1.14, sr * 1.14, pal.paper, 0.34, 0.78);
    softEllipse(g, sx, sy, sr * 0.98, sr * 0.98, pal.gold, 0.115, 0.7);
    // one damp wash drifting over the lower half, so the disc is not flat
    softEllipse(g, sx - sr * 0.2, sy + sr * 0.55, sr * 1.0, sr * 0.26, pal.inkWash, 0.05);

    // a single broken lap, barely there — it only firms up one side of the rim
    var ring = [];
    for (i = 0; i <= 20; i++) {
      var a = -2.5 + (i / 20) * 0.52 * 6.2832;
      var rr = sr * (1.005 + wig((i / 20) * 4, 2.2) * 0.03);
      ring.push({ x: sx + Math.cos(a) * rr, y: sy + Math.sin(a) * rr });
    }
    brush(g, rng, {
      pts: ring, w: 5.0, p0: 0.03, pm: 1, p2: 0.02, wob: 0.8, lat: 0.02,
      alpha: 0.10, color: pal.inkWash, dry: 1, samples: 100,
    });

    // drifting cloud bands
    for (i = 0; i < 9; i++) {
      var cy = h * (0.20 + rng() * 0.30);
      softEllipse(g, rng() * W, cy, W * (0.08 + rng() * 0.16), h * (0.012 + rng() * 0.030),
        pal.inkWash, 0.05 + rng() * 0.055);
    }

    // three ridges, nearer = darker, feet lost in mist
    ridge(g, rng, W, refY - h * 0.50, refY - h * 0.155, refY - h * 0.10, pal.inkWash, 0.14, 4, 2.2, 0.13);
    ridge(g, rng, W, refY - h * 0.40, refY - h * 0.125, refY - h * 0.075, pal.inkWash, 0.23, 5, 3.0, 0.24);
    var near = ridge(g, rng, W, refY - h * 0.30, refY - h * 0.095, refY - h * 0.045, pal.inkWash, 0.36, 6, 4.4, 0.42);

    // a scatter of distant pines standing on the near ridge, for scale
    for (i = 0; i < 9; i++) {
      var idx = Math.floor(rng() * (near.length - 4)) + 2;
      var px = near[idx].x, py = near[idx].y + 1.5;
      var ph2 = h * (0.016 + rng() * 0.020);
      brush(g, rng, {
        pts: [{ x: px, y: py }, { x: px + (rng() * 2 - 1) * 2, y: py - ph2 * 0.6 }, { x: px + (rng() * 2 - 1) * 3, y: py - ph2 }],
        w: 2.4, p0: 1, pm: 0.5, p2: 0.05, wob: 0.3, lat: 0.06,
        alpha: 0.34, color: pal.inkWash, dry: 0.3, samples: 12,
      });
      for (var b = 0; b < 3; b++) {
        var by = py - ph2 * (0.35 + b * 0.24);
        var bw = ph2 * (0.45 - b * 0.11);
        brush(g, rng, {
          pts: [{ x: px - bw, y: by + bw * 0.35 }, { x: px, y: by }, { x: px + bw, y: by + bw * 0.35 }],
          w: 1.9, p0: 0.2, pm: 1, p2: 0.2, wob: 0.3, lat: 0,
          alpha: 0.30, color: pal.inkWash, dry: 0, samples: 10,
        });
      }
    }

    // mist banks eating across the range
    g.save();
    g.globalCompositeOperation = "destination-out";
    for (i = 0; i < 6; i++) {
      var my = refY - h * (0.10 + rng() * 0.26);
      softEllipse(g, rng() * W, my, W * (0.14 + rng() * 0.22), h * (0.014 + rng() * 0.030),
        null, 0.55 + rng() * 0.4);
    }
    g.restore();

    // a low haze band settling on the valley floor
    softEllipse(g, W * 0.5, refY - h * 0.085, W * 0.62, h * 0.035, pal.paper, 0.30);
  }

  // ---- bamboo -------------------------------------------------------------

  function culmXAt(x, lean, wid, t) {
    return x + lean * t * t + Math.sin(t * 3.1 + x * 0.013) * wid * 0.4;
  }

  function bambooLeaf(g, rng, x, y, ang, len, wid, color, alpha) {
    var dx = Math.cos(ang), dy = Math.sin(ang);
    var nx = -dy, ny = dx;
    var bend = (rng() * 2 - 1) * len * 0.17;
    brush(g, rng, {
      pts: [
        { x: x, y: y },
        { x: x + dx * len * 0.34 + nx * bend * 0.65, y: y + dy * len * 0.34 + ny * bend * 0.65 },
        { x: x + dx * len * 0.72 + nx * bend, y: y + dy * len * 0.72 + ny * bend },
        { x: x + dx * len, y: y + dy * len + len * 0.05 },
      ],
      w: wid, p0: 0.14, pm: 1, p2: 0.02, wob: 0.10, lat: 0.02,
      alpha: alpha, color: color, dry: 0.25, samples: 22,
    });
  }

  function leafCluster(g, rng, x, y, ang, n, len, wid, color, alpha) {
    for (var i = 0; i < n; i++) {
      var a = ang + (i - (n - 1) / 2) * (0.36 + rng() * 0.14) + (rng() * 2 - 1) * 0.08;
      bambooLeaf(g, rng, x, y, a, len * (0.68 + rng() * 0.62),
        wid * (0.72 + rng() * 0.56), color, alpha * (0.72 + rng() * 0.32));
    }
  }

  function bamboo(g, rng, x, footY, topY, wid, color, alpha, leafy) {
    /* Lean scales with the culm's own height, not its width — otherwise thin
     * distant stems come out dead vertical and read as ruled lines. */
    var lean = (rng() * 2 - 1) * Math.abs(topY - footY) * (0.05 + rng() * 0.11);
    var segs = 6, i, t, pts = [];
    for (i = 0; i <= segs; i++) {
      t = i / segs;
      pts.push({ x: culmXAt(x, lean, wid, t), y: footY + (topY - footY) * t });
    }
    brush(g, rng, {
      pts: pts, w: wid, p0: 1.0, pm: 0.88, p2: 0.52, wob: 0.09, lat: 0.02,
      alpha: alpha, color: color, dry: 0.55, bleed: true,
      samples: Math.max(40, Math.round(Math.abs(topY - footY) / 8)),
    });

    // joints: a swollen band with a hairline gap above it
    var nodes = 5 + Math.floor(rng() * 3);
    for (i = 0; i < nodes; i++) {
      t = (i + 0.55) / nodes * 0.94;
      var cx = culmXAt(x, lean, wid, t);
      var cy = footY + (topY - footY) * t;
      var hwid = wid * 0.68;
      brush(g, rng, {
        pts: [
          { x: cx - hwid * 1.2, y: cy + wid * 0.22 },
          { x: cx, y: cy - wid * 0.12 },
          { x: cx + hwid * 1.2, y: cy + wid * 0.22 },
        ],
        w: wid * 0.44, p0: 0.45, pm: 1, p2: 0.45, wob: 0.22, lat: 0.05,
        alpha: Math.min(1, alpha * 1.2), color: color, dry: 0.3, samples: 16,
      });
      g.save();
      g.globalCompositeOperation = "destination-out";
      g.globalAlpha = 0.45;
      g.fillStyle = "#000";
      g.fillRect(cx - hwid * 0.9, cy - wid * 0.60, hwid * 1.8, wid * 0.20);
      g.restore();
    }

    if (!leafy) return;
    var nb = 2 + Math.floor(rng() * 3);
    for (i = 0; i < nb; i++) {
      t = 0.52 + rng() * 0.42;
      var bx = culmXAt(x, lean, wid, t);
      var by = footY + (topY - footY) * t;
      var right = rng() < 0.5;
      var ba = right ? -(0.30 + rng() * 0.55) : -(Math.PI - 0.30 - rng() * 0.55);
      var bl = wid * (5 + rng() * 5.5);
      var tip = { x: bx + Math.cos(ba) * bl, y: by + Math.sin(ba) * bl + bl * 0.16 };
      brush(g, rng, {
        pts: [
          { x: bx, y: by },
          { x: bx + Math.cos(ba) * bl * 0.55, y: by + Math.sin(ba) * bl * 0.55 + bl * 0.05 },
          tip,
        ],
        w: wid * 0.30, p0: 1, pm: 0.55, p2: 0.05, wob: 0.24, lat: 0.06,
        alpha: alpha, color: color, dry: 0.45, samples: 24,
      });
      leafCluster(g, rng, tip.x, tip.y, ba + (rng() * 2 - 1) * 0.35,
        3 + Math.floor(rng() * 3), wid * (3.2 + rng() * 2.4), wid * 0.60, color, alpha);
    }
  }

  /* Distant grove: pale, thin, sparse. Kept deliberately open — a fighting
   * stage needs air behind the fighters, and a painting needs empty paper. */
  function paintMidFar(g, rng, W, h, refY) {
    var n = Math.max(3, Math.round(W / 260));
    for (var i = 0; i < n; i++) {
      var x = (i + 0.15 + rng() * 0.7) * (W / n);
      var wid = 4.5 + rng() * 4;
      // half of them stop inside the frame and finish in a leafy top
      var top = rng() < 0.5 ? h * (0.06 + rng() * 0.26) : -h * (0.04 + rng() * 0.14);
      bamboo(g, rng, x, refY, top, wid, pal.inkWash,
        0.15 + rng() * 0.12, rng() < 0.7);
    }
  }

  // Near grove: dark, confident, a couple of clumps with plenty of gap between.
  function paintMidNear(g, rng, W, h, refY) {
    var clumps = Math.max(2, Math.round(W / 620)), i, j;
    for (i = 0; i < clumps; i++) {
      var base = (i + 0.5) * (W / clumps) + (rng() * 2 - 1) * W * 0.14;
      var count = 2 + Math.floor(rng() * 2);
      for (j = 0; j < count; j++) {
        var x = base + (j - (count - 1) / 2) * (34 + rng() * 52);
        var wid = 9 + rng() * 7;
        var top = rng() < 0.45 ? h * (0.08 + rng() * 0.22) : -h * (0.03 + rng() * 0.12);
        // feet stop on the line; the terrace and the floor stroke bury them
        bamboo(g, rng, x, refY - 1, top, wid,
          rng() < 0.5 ? pal.ink : pal.inkSoft, 0.46 + rng() * 0.32, true);
      }
    }
    // a couple of ink flecks where the brush was loaded too heavily
    g.save();
    g.fillStyle = pal.ink;
    for (i = 0; i < 22; i++) {
      g.globalAlpha = 0.10 + rng() * 0.22;
      g.beginPath();
      g.arc(rng() * W, h * (0.15 + rng() * 0.6), 0.7 + rng() * 2.2, 0, 6.2832);
      g.fill();
    }
    g.restore();
  }

  // ---- gnarled pine, framing the top-left corner --------------------------

  function needles(g, rng, x, y, ang, n, len, alpha) {
    for (var i = 0; i < n; i++) {
      var a = ang + ((i / (n - 1)) - 0.5) * 1.7 + (rng() * 2 - 1) * 0.1;
      var L = len * (0.55 + rng() * 0.6);
      brush(g, rng, {
        pts: [
          { x: x, y: y },
          { x: x + Math.cos(a) * L * 0.5, y: y + Math.sin(a) * L * 0.5 },
          { x: x + Math.cos(a) * L, y: y + Math.sin(a) * L },
        ],
        w: 2.3, p0: 0.95, pm: 0.6, p2: 0.02, wob: 0.16, lat: 0.03,
        alpha: alpha * (0.6 + rng() * 0.4), color: pal.ink, dry: 0, samples: 10,
      });
    }
  }

  function paintFrame(g, rng, w, h) {
    var x = -16, y = -12, a = 0.40, i;
    var len = w * 0.95;
    var pts = [{ x: x, y: y }];
    for (i = 0; i < 5; i++) {
      // gnarled, but kept heading across the corner so the framing survives
      a = clamp(a + (rng() * 2 - 1) * 0.5, 0.02, 0.78);
      var L = (len / 5) * (0.72 + rng() * 0.55);
      x += Math.cos(a) * L;
      y += Math.sin(a) * L;
      pts.push({ x: x, y: y });
    }
    brush(g, rng, {
      pts: pts, w: 20, p0: 1.0, pm: 0.58, p2: 0.10, wob: 0.32, lat: 0.05,
      alpha: 0.88, color: pal.ink, dry: 0.9, bleed: true, samples: 80,
    });

    for (i = 1; i < pts.length; i++) {
      var p = pts[i];
      var ta = 0.40 + (rng() * 2 - 1) * 1.25;
      var tl = len * (0.14 + rng() * 0.20);
      var tip = { x: p.x + Math.cos(ta) * tl, y: p.y + Math.sin(ta) * tl + tl * 0.18 };
      brush(g, rng, {
        pts: [
          p,
          { x: p.x + Math.cos(ta) * tl * 0.55, y: p.y + Math.sin(ta) * tl * 0.55 + tl * 0.06 },
          tip,
        ],
        w: 8, p0: 1, pm: 0.55, p2: 0.06, wob: 0.30, lat: 0.08,
        alpha: 0.82, color: pal.inkSoft, dry: 0.65, samples: 30,
      });
      needles(g, rng, tip.x, tip.y, ta + 0.15, 11 + Math.floor(rng() * 6), 24 + rng() * 26, 0.72);
      if (rng() < 0.7) {
        needles(g, rng, p.x, p.y, ta - 1.5 - rng() * 0.6,
          8 + Math.floor(rng() * 5), 18 + rng() * 20, 0.6);
      }
    }
  }

  // ---- terrace ------------------------------------------------------------

  function paintGround(g, rng, W, gh, fy) {
    var i, gr;

    // air darkening as it meets the ground
    gr = g.createLinearGradient(0, 0, 0, fy);
    gr.addColorStop(0, rgba(pal.inkWash, 0));
    gr.addColorStop(1, rgba(pal.inkWash, 0.17));
    g.fillStyle = gr;
    g.fillRect(0, 0, W, fy);

    // the terrace slab, and the dark riser right under the lip
    var depth = gh - fy;
    gr = g.createLinearGradient(0, fy, 0, gh);
    gr.addColorStop(0, rgba(pal.inkWash, 0.46));
    gr.addColorStop(0.035, rgba(pal.inkWash, 0.30));
    gr.addColorStop(0.14, rgba(pal.inkWash, 0.19));
    gr.addColorStop(0.55, rgba(pal.inkWash, 0.15));
    gr.addColorStop(0.78, rgba(pal.inkWash, 0.17));
    gr.addColorStop(1, rgba(pal.inkWash, 0.26));
    g.fillStyle = gr;
    g.fillRect(0, fy, W, depth);

    // broad wet washes laid across the stone, so it is not a flat tint
    for (i = 0; i < 26; i++) {
      var wt = rng();
      softEllipse(g, rng() * W, fy + depth * (0.04 + wt * wt * 0.9),
        70 + rng() * 240, 8 + rng() * 26, pal.inkWash, 0.045 + rng() * 0.075);
    }

    /* Long dry drags along the boards. These are what stop the terrace reading
     * as a flat tint with two ruled lines under it. */
    for (i = 0; i < 16; i++) {
      var dt = rng();
      var dy2 = fy + depth * (0.05 + dt * dt * 0.92);
      var dx0 = -40 + rng() * W * 0.7;
      var dx1 = dx0 + W * (0.25 + rng() * 0.6);
      var dpts = [];
      for (var q = 0; q <= 5; q++) {
        dpts.push({ x: dx0 + (dx1 - dx0) * (q / 5), y: dy2 + (rng() * 2 - 1) * 2.2 });
      }
      brush(g, rng, {
        pts: dpts, w: 2 + rng() * 7 * (0.3 + dt), p0: 0.1, pm: 1, p2: 0.08,
        wob: 0.55, lat: 0, alpha: 0.05 + rng() * 0.07,
        color: pal.inkSoft, dry: 1, samples: Math.round((dx1 - dx0) / 7),
      });
    }

    // stone courses, bunching up toward the horizon
    var rows = 6;
    var ys = [];
    for (i = 1; i <= rows; i++) {
      ys.push(fy + depth * Math.pow(i / (rows + 0.4), 1.75));
    }
    for (i = 0; i < ys.length; i++) {
      var ry = ys[i];
      var pts = [];
      for (var k = 0; k <= 6; k++) {
        pts.push({ x: -20 + (W + 40) * (k / 6), y: ry + (rng() * 2 - 1) * 1.4 });
      }
      brush(g, rng, {
        pts: pts, w: 1.8 + i * 0.7, p0: 0.5, pm: 1, p2: 0.4, wob: 0.5, lat: 0,
        alpha: 0.24 + i * 0.055, color: pal.inkSoft, dry: 0.9,
        samples: Math.round(W / 6),
      });
      // vertical joints, offset course to course
      var step = 90 + i * 34;
      var off = (i % 2) * step * 0.5;
      for (var jx = off; jx < W; jx += step) {
        var y0 = i === 0 ? fy + 3 : ys[i - 1];
        if (rng() < 0.25) continue;
        brush(g, rng, {
          pts: [{ x: jx + (rng() * 2 - 1) * 4, y: y0 }, { x: jx, y: ry }],
          w: 1.6 + i * 0.45, p0: 0.2, pm: 0.9, p2: 0.35, wob: 0.5, lat: 0.1,
          alpha: 0.18 + i * 0.035, color: pal.inkSoft, dry: 0.5, samples: 12,
        });
      }
    }

    // scuffs and grit
    g.save();
    g.fillStyle = pal.ink;
    for (i = 0; i < 220; i++) {
      var t = rng();
      var sy = fy + depth * (0.02 + t * t * 0.98);
      g.globalAlpha = 0.06 + rng() * 0.16;
      g.beginPath();
      g.ellipse(rng() * W, sy, 1 + rng() * 7 * (0.3 + t), 0.5 + rng() * 1.8, 0, 0, 6.2832);
      g.fill();
    }
    g.restore();

    // a damp wash pooling just under the lip
    for (i = 0; i < 14; i++) {
      softEllipse(g, rng() * W, fy + 4 + rng() * depth * 0.20,
        40 + rng() * 150, 5 + rng() * 13, pal.inkWash, 0.08 + rng() * 0.10);
    }

    /* THE line. Fighters' feet sit on it, so its centreline is exactly fy. Two
     * laps: a heavy one and a lighter drag underneath for weight. */
    var lpts = [];
    for (i = 0; i <= 14; i++) {
      lpts.push({ x: -24 + (W + 48) * (i / 14), y: fy + wig(i / 14 * 4, 1.3) * 0.8 });
    }
    brush(g, rng, {
      pts: lpts, w: 5.2, p0: 0.55, pm: 1, p2: 0.5, wob: 0.34, lat: 0,
      alpha: 0.92, color: pal.ink, dry: 1, bleed: true, samples: Math.round(W / 5),
    });
    var l2 = [];
    for (i = 0; i <= 10; i++) {
      l2.push({ x: -24 + (W + 48) * (i / 10), y: fy + 4.5 + wig(i / 10 * 5, 4.1) * 1.6 });
    }
    brush(g, rng, {
      pts: l2, w: 2.6, p0: 0.2, pm: 1, p2: 0.2, wob: 0.6, lat: 0,
      alpha: 0.34, color: pal.inkSoft, dry: 1, samples: Math.round(W / 7),
    });
  }

  // ---- foreground grass ---------------------------------------------------

  function paintFore(g, rng, W, fh, fy) {
    var depth = fh - fy;
    var clumps = Math.round(W / 190);
    for (var i = 0; i < clumps; i++) {
      var cx = (i + 0.2 + rng() * 0.6) * (W / clumps);
      var rootT = 0.18 + rng() * 0.75;
      var ry = fy + depth * rootT;
      var near = 0.35 + rootT * 0.8;
      var blades = 4 + Math.floor(rng() * 5);
      for (var b = 0; b < blades; b++) {
        var bx = cx + (rng() * 2 - 1) * 26 * near;
        var hgt = (34 + rng() * 62) * near;
        var side = rng() < 0.5 ? -1 : 1;
        var sway = side * hgt * (0.22 + rng() * 0.42);
        brush(g, rng, {
          pts: [
            { x: bx, y: ry + 4 },
            { x: bx + sway * 0.25, y: ry - hgt * 0.45 },
            { x: bx + sway * 0.72, y: ry - hgt * 0.82 },
            { x: bx + sway, y: ry - hgt },
          ],
          w: 3.2 + rng() * 3.6 * near, p0: 1, pm: 0.62, p2: 0.02,
          wob: 0.18, lat: 0.03, alpha: (0.45 + rng() * 0.4) * Math.min(1, near),
          color: rng() < 0.6 ? pal.ink : pal.inkSoft, dry: 0.35, samples: 22,
        });
      }
      // a couple of seed heads
      if (rng() < 0.45) {
        var sxx = cx + (rng() * 2 - 1) * 20;
        var sh = (60 + rng() * 50) * near;
        brush(g, rng, {
          pts: [{ x: sxx, y: ry + 4 }, { x: sxx + 10, y: ry - sh * 0.6 }, { x: sxx + 22, y: ry - sh }],
          w: 2.6, p0: 1, pm: 0.5, p2: 0.05, wob: 0.2, lat: 0.04,
          alpha: 0.55, color: pal.ink, dry: 0.3, samples: 18,
        });
        for (var s = 0; s < 7; s++) {
          bambooLeaf(g, rng, sxx + 22, ry - sh + s * 2.5,
            -0.9 + (rng() * 2 - 1) * 0.9, 8 + rng() * 9, 3.4, pal.ink, 0.5);
        }
      }
    }
  }

  // ---- painter's seal -----------------------------------------------------

  function paintSeal(rng, s) {
    var pad = 8;
    var c = layer("seal", s + pad * 2, s * 1.16 + pad * 2);
    var g = ctxOf(c);
    var cw = c.width, ch = c.height;
    g.translate(cw / 2, ch / 2);
    g.rotate(-0.035);

    var hw = s / 2, hh = (s * 1.16) / 2;
    // the block, with a slightly chewed edge
    g.beginPath();
    var steps = 48;
    for (var i = 0; i <= steps; i++) {
      var t = i / steps;
      var px, py, e = 1 + wig(t * 7, 1.9) * 0.022;
      if (t < 0.25) { px = -hw + (t / 0.25) * s; py = -hh; }
      else if (t < 0.5) { px = hw; py = -hh + ((t - 0.25) / 0.25) * hh * 2; }
      else if (t < 0.75) { px = hw - ((t - 0.5) / 0.25) * s; py = hh; }
      else { px = -hw; py = hh - ((t - 0.75) / 0.25) * hh * 2; }
      px *= e; py *= e;
      if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
    }
    g.closePath();
    g.fillStyle = rgba(pal.seal, 0.92);
    g.fill();
    g.strokeStyle = rgba(pal.sealDeep, 0.55);
    g.lineWidth = 2.2;
    g.stroke();

    // carve two columns of seal-script marks out of the block
    g.save();
    g.globalCompositeOperation = "destination-out";
    g.fillStyle = "#000";
    var gw = s * 0.40, gh2 = s * 0.46;
    for (var cx2 = 0; cx2 < 2; cx2++) {
      for (var cy2 = 0; cy2 < 2; cy2++) {
        var ox = -hw + s * 0.10 + cx2 * (s * 0.42);
        var oy = -hh + s * 0.12 + cy2 * (s * 0.52);
        var bars = 2 + Math.floor(rng() * 3);
        g.globalAlpha = 1;
        for (var b = 0; b < bars; b++) {
          var by = oy + gh2 * (0.16 + (b / bars) * 0.72);
          var bw2 = gw * (0.55 + rng() * 0.45);
          g.fillRect(ox + (gw - bw2) * rng() * 0.6, by, bw2, Math.max(1.6, s * 0.055));
        }
        var vbars = 1 + Math.floor(rng() * 2);
        for (var v = 0; v < vbars; v++) {
          var vx = ox + gw * (0.20 + rng() * 0.55);
          g.fillRect(vx, oy + gh2 * 0.10, Math.max(1.6, s * 0.055), gh2 * (0.55 + rng() * 0.35));
        }
      }
    }
    // ageing: the stamp never took evenly
    for (var k = 0; k < 150; k++) {
      g.globalAlpha = 0.18 + rng() * 0.55;
      g.beginPath();
      g.arc((rng() * 2 - 1) * hw, (rng() * 2 - 1) * hh, 0.5 + rng() * 1.7, 0, 6.2832);
      g.fill();
    }
    g.restore();
    return c;
  }

  // ---- vignette + agitation ----------------------------------------------

  function paintVig(g, rng, w, h) {
    var r = Math.max(w, h) * 0.78;
    var rg = g.createRadialGradient(w * 0.5, h * 0.46, h * 0.40, w * 0.5, h * 0.46, r);
    rg.addColorStop(0, rgba(pal.inkWash, 0));
    rg.addColorStop(0.6, rgba(pal.inkWash, 0.10));
    rg.addColorStop(1, rgba(pal.inkWash, 0.30));
    g.fillStyle = rg;
    g.fillRect(0, 0, w, h);
    edgeWash(g, w, h, pal.paperShade, 0.14, 0.16);

    // the faintest hanging-scroll rule, inset from the sheet edge
    var m = Math.round(Math.min(w, h) * 0.028);
    var sides = [
      [{ x: m, y: m }, { x: w - m, y: m }],
      [{ x: m, y: h - m }, { x: w - m, y: h - m }],
      [{ x: m, y: m }, { x: m, y: h - m }],
      [{ x: w - m, y: m }, { x: w - m, y: h - m }],
    ];
    for (var i = 0; i < 4; i++) {
      var a = sides[i][0], b = sides[i][1];
      brush(g, rng, {
        pts: [a, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, b],
        w: 2.2, p0: 0.3, pm: 1, p2: 0.3, wob: 0.5, lat: 0,
        alpha: 0.10, color: pal.inkSoft, dry: 0, samples: 60,
      });
    }
  }

  // Ink lash-marks around the border; blitted over everything when the fight
  // gets loud. Pre-rendered, so a super costs one drawImage.
  function paintAgitate(g, rng, w, h) {
    for (var i = 0; i < 36; i++) {
      var side = i % 4, t = rng(), x, y, ang;
      if (side === 0) { x = t * w; y = -8; ang = Math.PI / 2 + (rng() * 2 - 1) * 0.55; }
      else if (side === 1) { x = w + 8; y = t * h; ang = Math.PI + (rng() * 2 - 1) * 0.55; }
      else if (side === 2) { x = t * w; y = h + 8; ang = -Math.PI / 2 + (rng() * 2 - 1) * 0.55; }
      else { x = -8; y = t * h; ang = (rng() * 2 - 1) * 0.55; }
      // border-hugging lashes: long enough to read as motion, not as smudges
      var L = h * (0.13 + rng() * 0.22);
      brush(g, rng, {
        pts: [
          { x: x, y: y },
          { x: x + Math.cos(ang) * L * 0.5 + (rng() * 2 - 1) * 7, y: y + Math.sin(ang) * L * 0.5 + (rng() * 2 - 1) * 7 },
          { x: x + Math.cos(ang) * L, y: y + Math.sin(ang) * L },
        ],
        w: 4.5 + rng() * 10, p0: 1, pm: 0.42, p2: 0.02, wob: 0.4, lat: 0.05,
        alpha: 0.42 + rng() * 0.38, color: pal.ink, dry: 0.75, samples: 26,
      });
    }
  }

  // ---- drifting motes -----------------------------------------------------

  var MOTE = [];
  function buildMotes(rng) {
    MOTE.length = 0;
    var i, k;
    // 0..2 ink specks, 3..4 petals
    for (k = 0; k < 5; k++) {
      var sz = k < 3 ? 12 + k * 5 : 20 + (k - 3) * 6;
      // via layer() so repeated rebuilds reuse the element instead of leaking
      var c = layer("mote" + k, sz, sz);
      var g = ctxOf(c);
      var h = sz / 2;
      if (k < 3) {
        brush(g, rng, {
          pts: [{ x: h * 0.35, y: h * 0.4 }, { x: h, y: h * 0.85 }, { x: h * 1.55, y: h * 1.5 }],
          w: sz * 0.34, p0: 0.9, pm: 0.7, p2: 0.05, wob: 0.3, lat: 0.1,
          alpha: 1, color: pal.ink, dry: 0.4, samples: 14,
        });
      } else {
        g.save();
        g.translate(h, h);
        g.rotate(0.5);
        g.fillStyle = rgba(pal.seal, 0.85);
        g.beginPath();
        g.moveTo(-h * 0.85, 0);
        g.quadraticCurveTo(0, -h * 0.72, h * 0.85, 0);
        g.quadraticCurveTo(0, h * 0.5, -h * 0.85, 0);
        g.closePath();
        g.fill();
        g.globalCompositeOperation = "destination-out";
        g.globalAlpha = 0.5;
        g.beginPath();
        g.ellipse(h * 0.55, -h * 0.06, h * 0.28, h * 0.16, 0.4, 0, 6.2832);
        g.fill();
        g.restore();
      }
      MOTE.push(c);
    }
    S.motes = [];
    for (i = 0; i < 30; i++) {
      var petal = rng() < 0.3;
      S.motes.push({
        x: rng(), y: rng(),
        vx: (petal ? -12 : -5) - rng() * 16,
        vy: (petal ? 16 : 4) + rng() * 20,
        sw: 0.4 + rng() * 1.5,
        ph: rng() * 9,
        amp: 6 + rng() * 20,
        rot: rng() * 6.2832,
        spin: (rng() * 2 - 1) * (petal ? 1.5 : 0.5),
        a: (petal ? 0.16 : 0.10) + rng() * 0.20,
        par: 0.25 + rng() * 0.7,
        spr: MOTE[petal ? 3 + Math.floor(rng() * 2) : Math.floor(rng() * 3)],
      });
    }
  }

  // ------------------------------------------------------------------ state

  var S = {
    seed: 1337,
    w: 0, h: 0,
    refY: 0, gndTop: 0, foreTop: 0,
    sealX: 0, sealY: 0,
    built: false,
    t: 0,
    intensity: 0,
    flash: 0,
    shake: 0,
    motes: [],
  };

  function span(p) { return Math.ceil(STAGE_W * p) + 120; }

  function build() {
    var w = S.w, h = S.h;
    if (!(w > 0 && h > 0)) return;
    var seed = S.seed;

    S.refY = Math.round(h * 0.795);
    S.gndTop = S.refY - Math.round(h * 0.17);
    S.foreTop = S.refY - Math.round(h * 0.10);

    var g;

    g = ctxOf(layer("paper", w, h));
    paintPaper(g, mulberry(seed + 11), w, h);

    var wFar = w + span(P.far);
    g = ctxOf(layer("far", wFar, h));
    paintFar(g, mulberry(seed + 23), wFar, w, h, S.refY, span(P.far) / 2);

    var wMF = w + span(P.midF);
    g = ctxOf(layer("midF", wMF, h));
    paintMidFar(g, mulberry(seed + 37), wMF, h, S.refY);

    var wMN = w + span(P.midN);
    g = ctxOf(layer("midN", wMN, h));
    paintMidNear(g, mulberry(seed + 53), wMN, h, S.refY);

    var fw = Math.round(w * 0.52), fh = Math.round(h * 0.50);
    g = ctxOf(layer("frame", fw, fh));
    paintFrame(g, mulberry(seed + 67), fw, fh);

    var wG = w + span(P.gnd);
    var gh = h - S.gndTop + 150;
    g = ctxOf(layer("gnd", wG, gh));
    paintGround(g, mulberry(seed + 71), wG, gh, S.refY - S.gndTop);

    var wF = w + span(P.fore);
    var fhh = h - S.foreTop + 150;
    g = ctxOf(layer("fore", wF, fhh));
    paintFore(g, mulberry(seed + 89), wF, fhh, S.refY - S.foreTop);

    var sealSz = Math.max(34, Math.round(h * 0.105));
    var seal = paintSeal(mulberry(seed + 97), sealSz);
    S.sealX = Math.round(w - seal.width - h * 0.09);
    S.sealY = Math.round(S.refY - seal.height - h * 0.055);

    g = ctxOf(layer("vig", w, h));
    paintVig(g, mulberry(seed + 101), w, h);

    g = ctxOf(layer("agit", w, h));
    paintAgitate(g, mulberry(seed + 113), w, h);

    // the brightening wash is minted lazily, on the caller's own context
    S.glow = null;

    buildMotes(mulberry(seed + 127));
    S.built = true;
  }

  function ensure(ctx) {
    if (S.built) return true;
    if (!(S.w > 0 && S.h > 0)) {
      var cv = ctx && ctx.canvas;
      if (cv && cv.width > 0 && cv.height > 0) { S.w = cv.width; S.h = cv.height; }
      else return false;
    }
    build();
    return S.built;
  }

  // Parallax offset for a layer, clamped so its edges never come into view.
  function ox(camX, p, lw, vw) {
    var x = -camX * p;
    var min = vw - lw;
    if (x < min) x = min;
    if (x > 0) x = 0;
    return Math.round(x);
  }

  // --------------------------------------------------------------- the API

  INK.Stage = {
    init: function (seed) {
      var s = seed == null ? 1337 : seed;
      s = (typeof s === "number" ? s : 1337) >>> 0;
      if (!s) s = 1337;
      if (s !== S.seed) S.built = false;
      S.seed = s;
      S.t = 0;
      S.intensity = 0;
      S.flash = 0;
      S.shake = 0;
      if (S.w > 0 && S.h > 0) build(); // safe to call twice: rebuilds in place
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
      if (!S.motes.length) return;
      var w = S.w || 1120, h = S.h || 520;
      var boost = 1 + S.intensity * 1.8;
      for (var i = 0; i < S.motes.length; i++) {
        var m = S.motes[i];
        m.x += (m.vx + Math.sin(S.t * m.sw + m.ph) * m.amp) * dt * boost / w;
        m.y += (m.vy * dt * boost) / h;
        m.rot += m.spin * dt * boost;
        if (m.y > 1.05) { m.y -= 1.1; }
        else if (m.y < -0.05) { m.y += 1.1; }
        if (m.x > 1.05) { m.x -= 1.1; }
        else if (m.x < -0.05) { m.x += 1.1; }
      }
    },

    drawBack: function (ctx, camX, floorY) {
      if (!ensure(ctx)) return;
      camX = camX || 0;
      var w = S.w, h = S.h;
      var dy = (floorY == null ? S.refY : Math.round(floorY)) - S.refY;

      ctx.save();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";

      ctx.drawImage(CV.paper, 0, 0);
      ctx.drawImage(CV.far, ox(camX, P.far, CV.far.width, w), dy);
      ctx.drawImage(CV.midF, ox(camX, P.midF, CV.midF.width, w), dy);
      ctx.drawImage(CV.midN, ox(camX, P.midN, CV.midN.width, w), dy);
      ctx.drawImage(CV.frame, clamp(Math.round(-camX * P.frame), -70, 0), Math.round(dy * 0.3));
      ctx.drawImage(CV.gnd, ox(camX, P.gnd, CV.gnd.width, w), S.gndTop + dy);
      ctx.drawImage(CV.seal, S.sealX, S.sealY + dy);

      // dramatic moments lift the whole painting a touch
      if (S.intensity > 0.02) {
        if (!S.glow) {
          var cy = S.refY - h * 0.22;
          S.glow = ctx.createRadialGradient(w * 0.5, cy, 0, w * 0.5, cy, Math.max(w, h) * 0.6);
          S.glow.addColorStop(0, rgba(pal.paper, 1));
          S.glow.addColorStop(0.5, rgba(pal.paper, 0.45));
          S.glow.addColorStop(1, rgba(pal.paper, 0));
        }
        ctx.globalAlpha = 0.13 * S.intensity;
        ctx.fillStyle = S.glow;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.restore();
    },

    drawFore: function (ctx, camX, floorY) {
      if (!ensure(ctx)) return;
      camX = camX || 0;
      var w = S.w, h = S.h, i;
      var dy = (floorY == null ? S.refY : Math.round(floorY)) - S.refY;

      ctx.save();
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";

      // grasses get a little extra judder from the shake, sold as parallax
      var jud = S.shake ? Math.round(Math.sin(S.t * 61) * S.shake * 0.30) : 0;
      ctx.drawImage(CV.fore, ox(camX, P.fore, CV.fore.width, w) + jud, S.foreTop + dy);

      for (i = 0; i < S.motes.length; i++) {
        var m = S.motes[i];
        var mx = mod(m.x - (camX * m.par) / w, 1.1) * w - w * 0.05;
        var my = m.y * h;
        ctx.save();
        ctx.globalAlpha = m.a * (0.75 + S.intensity * 0.6);
        ctx.translate(mx, my);
        ctx.rotate(m.rot);
        ctx.drawImage(m.spr, -m.spr.width * 0.5, -m.spr.height * 0.5);
        ctx.restore();
      }

      if (S.intensity > 0.02) {
        ctx.globalAlpha = 0.62 * S.intensity;
        ctx.drawImage(CV.agit, 0, 0);
        ctx.globalAlpha = 1;
      }

      ctx.drawImage(CV.vig, 0, 0);

      if (S.flash > 0.003) {
        ctx.globalAlpha = Math.min(0.92, S.flash * 0.9);
        ctx.fillStyle = pal.paper;
        ctx.fillRect(0, 0, w, h);
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    },
  };
})();
