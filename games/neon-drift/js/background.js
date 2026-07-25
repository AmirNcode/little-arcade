/* NEON DRIFT — background.js
 * Synthwave BACKGROUND renderer. Owns the #bg canvas layer and draws the
 * retro-neon scene BEHIND gameplay: gradient sky, parallax starfield, a
 * scanline sun, a scrolling perspective grid floor, vignette + CRT lines.
 * Reads every color from window.NEON.palette (nothing hardcoded).
 * Attaches to window.NEON.Background. No dependencies on gameplay objects.
 * Pure Canvas2D, runs from file://.
 */
(function () {
  "use strict";
  var NEON = (window.NEON = window.NEON || {});

  // ---- tiny helpers -------------------------------------------------------

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }

  // Parse a palette hex ("#rgb" or "#rrggbb") to [r,g,b]. Memoized so we never
  // re-parse the same string every frame.
  var _rgbCache = {};
  function toRgb(hex) {
    var hit = _rgbCache[hex];
    if (hit) return hit;
    var s = hex.charAt(0) === "#" ? hex.slice(1) : hex;
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    var n = parseInt(s, 16);
    var c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    _rgbCache[hex] = c;
    return c;
  }
  // Build an rgba() string from a palette hex + alpha.
  function rgba(hex, a) {
    var c = toRgb(hex);
    return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a + ")";
  }

  // ---- module state (single background instance, kept in closure) ---------

  var canvas = null, ctx = null;
  var W = 0, H = 0, DPR = 1;        // logical size + device pixel ratio
  var P = null;                     // NEON.palette

  var horizonY = 0;                 // y where sky meets the grid floor
  var sunCX = 0, sunCY = 0, sunR = 0;

  var time = 0;                     // accumulated (time-scaled) seconds
  var scroll = 0;                   // grid scroll accumulator (logical px)
  var scanOffset = 0;               // CRT scanline roll offset

  // live state from update()
  var speed = 0, intensity = 0, shake = 0, flash = 0;
  var shakeX = 0, shakeY = 0;

  // tuning constants (kept modest for 60fps on a phone)
  var NH = 14;                      // horizontal grid lines
  var NV = 16;                      // vertical grid lines
  var GRID_CYCLE = 130;             // px of scroll per line cycle
  var SCAN_SPEED = 14;              // CRT line roll speed (px/s)
  var SCAN_TILE = 3;               // CRT line spacing (px)
  var MARGIN = 18;                  // over-scan so screen-shake never bares edges

  // cached, size-dependent objects (rebuilt on resize)
  var skyGrad = null, gridGrad = null, horizonGrad = null;
  var sunGlow = null, sunBody = null, vign = null;
  var scanPattern = null;           // built once (size-independent)
  var vx = [];                      // vertical-line x positions at the bottom edge
  var stars = [];                   // precomputed starfield

  // ---- build helpers ------------------------------------------------------

  // A 1xN offscreen tile: one faint dark row, the rest transparent. Tiled and
  // slowly rolled it reads as CRT scanlines. Built once (independent of size).
  function buildScanPattern() {
    var t = document.createElement("canvas");
    t.width = 1;
    t.height = SCAN_TILE;
    var tc = t.getContext("2d");
    tc.fillStyle = rgba(P.bgTop, 0.1); // darken every SCAN_TILE-th row
    tc.fillRect(0, 0, 1, 1);
    scanPattern = ctx.createPattern(t, "repeat");
  }

  // Precompute a lush but capped starfield across the upper sky. Regenerated on
  // resize so density suits the viewport. Twinkle uses global time (no per-star
  // state), drift is a small per-star velocity for subtle parallax.
  function makeStars() {
    stars.length = 0;
    var count = clamp(Math.round((W * H) / 2800), 70, 120);
    var top = Math.max(4, horizonY * 0.9); // keep stars above the sun/horizon
    for (var i = 0; i < count; i++) {
      var big = Math.random() < 0.22;
      var size = big ? 2 : 1;
      stars.push({
        x: Math.random() * W,
        y: 2 + Math.random() * top,
        size: size,
        base: 0.35 + Math.random() * 0.65,      // peak brightness
        tw: Math.random() * Math.PI * 2,         // twinkle phase
        tws: 0.6 + Math.random() * 1.6,          // twinkle speed
        vx: -(3 + size * 3) * (0.6 + Math.random() * 0.8), // slow leftward drift
      });
    }
  }

  // Rebuild everything that depends on the viewport size.
  function buildLayout() {
    horizonY = Math.round(H * 0.58);

    // retro sun: sits on the horizon (flat bottom via clip), scanlines above it
    sunR = Math.min(W, H) * 0.2;
    sunCX = W * 0.5;
    sunCY = horizonY - sunR * 0.78;

    // vertical gradient sky (top -> bottom)
    skyGrad = ctx.createLinearGradient(0, 0, 0, H);
    skyGrad.addColorStop(0, rgba(P.bgTop, 1));
    skyGrad.addColorStop(1, rgba(P.bgBot, 1));

    // one gradient shared by every grid line: far/cyan + faint near the
    // horizon, near/pink + bright toward the viewer. Because it maps color by
    // absolute y, both horizontal and vertical lines can reuse it and batch.
    gridGrad = ctx.createLinearGradient(0, horizonY, 0, H);
    gridGrad.addColorStop(0, rgba(P.gridFar, 0.08));
    gridGrad.addColorStop(1, rgba(P.grid, 0.95));

    // soft glowing horizon band
    horizonGrad = ctx.createLinearGradient(0, horizonY - 22, 0, horizonY + 18);
    horizonGrad.addColorStop(0, rgba(P.horizon, 0));
    horizonGrad.addColorStop(0.5, rgba(P.horizon, 0.55));
    horizonGrad.addColorStop(1, rgba(P.horizon, 0));

    // sun body: warm core -> pink rim (hard edge, softened by the halo)
    sunBody = ctx.createRadialGradient(sunCX, sunCY, 0, sunCX, sunCY, sunR);
    sunBody.addColorStop(0, rgba(P.sun2, 1));
    sunBody.addColorStop(0.5, rgba(P.sun1, 1));
    sunBody.addColorStop(1, rgba(P.sun1, 1));

    // sun halo (drawn additively for bloom)
    sunGlow = ctx.createRadialGradient(sunCX, sunCY, sunR * 0.3, sunCX, sunCY, sunR * 2.1);
    sunGlow.addColorStop(0, rgba(P.sun1, 0.33));
    sunGlow.addColorStop(0.5, rgba(P.sun1, 0.14));
    sunGlow.addColorStop(1, rgba(P.sun1, 0));

    // vignette: darken the corners toward the deep bg color
    var maxD = Math.sqrt(W * W + H * H);
    vign = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, maxD * 0.62);
    vign.addColorStop(0, rgba(P.bgTop, 0));
    vign.addColorStop(0.6, rgba(P.bgTop, 0));
    vign.addColorStop(1, rgba(P.bgTop, 0.6));

    // vertical grid lines fan out well beyond the screen at the bottom edge and
    // all converge to the vanishing point (W/2, horizonY).
    vx.length = 0;
    var spanHalf = W * 1.4;
    for (var j = 0; j < NV; j++) {
      var frac = NV > 1 ? j / (NV - 1) : 0.5;
      vx.push(W / 2 + (frac - 0.5) * 2 * spanHalf);
    }

    makeStars();
  }

  // ---- draw pieces --------------------------------------------------------

  function drawSky() {
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.fillStyle = skyGrad;
    ctx.fillRect(-MARGIN, -MARGIN, W + 2 * MARGIN, H + 2 * MARGIN);
  }

  function drawStars() {
    ctx.globalCompositeOperation = "source-over";
    var bright = 0.7 + 0.3 * intensity;
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      // subtle twinkle
      var a = s.base * (0.55 + 0.45 * Math.sin(time * s.tws + s.tw)) * bright;
      if (a <= 0.02) continue;
      ctx.globalAlpha = a > 1 ? 1 : a;
      ctx.fillStyle = rgba(P.text, 1);
      ctx.fillRect(s.x, s.y, s.size, s.size);
    }
    ctx.globalAlpha = 1;
  }

  function drawSun() {
    var boost = 1 + intensity * 0.7;
    ctx.save();
    // clip to the sky so the sun has a flat bottom exactly on the horizon and
    // never bleeds onto the grid floor.
    ctx.beginPath();
    ctx.rect(-MARGIN, -MARGIN, W + 2 * MARGIN, horizonY + MARGIN);
    ctx.clip();

    // additive halo
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = Math.min(1, 0.9 * boost);
    ctx.fillStyle = sunGlow;
    ctx.fillRect(sunCX - sunR * 2, sunCY - sunR * 2, sunR * 4, sunR * 4);

    // solid body
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.fillStyle = sunBody;
    ctx.beginPath();
    ctx.arc(sunCX, sunCY, sunR, 0, Math.PI * 2);
    ctx.fill();

    // cut classic horizontal scanline gaps across the lower half by re-filling
    // bands with the sky gradient (exactly reproduces the sky behind). Gaps
    // grow thicker toward the bottom.
    ctx.fillStyle = skyGrad;
    var bands = 8;
    for (var k = 0; k < bands; k++) {
      var f = k / (bands - 1);            // 0 at center -> 1 at bottom
      var yy = sunCY + f * sunR * 0.98;
      var th = 1.2 + f * f * (sunR * 0.18);
      ctx.fillRect(sunCX - sunR - 1, yy, (sunR + 1) * 2, th);
    }
    ctx.restore();
  }

  // Build the whole grid (all horizontal + vertical lines) into the current
  // path. Called twice per frame: once for a wide faint glow pass, once for a
  // thin bright core — cheap layered-stroke neon instead of shadowBlur.
  function gridPath(phase, floorH) {
    ctx.beginPath();
    var i, t, y;
    for (i = 0; i < NH; i++) {
      t = (i + phase) / NH;               // 0 at horizon -> 1 at viewer
      y = horizonY + floorH * t * t;      // t^2 bunches lines toward horizon
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
    }
    for (i = 0; i < NV; i++) {
      ctx.moveTo(vx[i], H);
      ctx.lineTo(W / 2, horizonY);
    }
  }

  function drawGrid() {
    var floorH = H - horizonY;
    var phase = (scroll / GRID_CYCLE) % 1; // seamless 0..1 loop
    ctx.lineCap = "round";

    // glow pass — additive, wide, translucent
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.35 + 0.4 * intensity;
    ctx.strokeStyle = gridGrad;
    ctx.lineWidth = 3.2 + 2 * intensity;
    gridPath(phase, floorH);
    ctx.stroke();

    // core pass — crisp thin lines
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.1;
    gridPath(phase, floorH);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawHorizon() {
    var boost = 1 + intensity * 0.8;
    ctx.globalCompositeOperation = "lighter";
    // soft glow band
    ctx.globalAlpha = Math.min(1, 0.5 * boost);
    ctx.fillStyle = horizonGrad;
    ctx.fillRect(-MARGIN, horizonY - 22, W + 2 * MARGIN, 40);
    // crisp line
    ctx.globalAlpha = Math.min(1, 0.85 * boost);
    ctx.fillStyle = rgba(P.horizon, 1);
    ctx.fillRect(-MARGIN, horizonY - 0.75, W + 2 * MARGIN, 1.5);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }

  function drawVignette() {
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.fillStyle = vign;
    ctx.fillRect(-MARGIN, -MARGIN, W + 2 * MARGIN, H + 2 * MARGIN);
  }

  function drawScanlines() {
    if (!scanPattern) return;
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.translate(0, scanOffset); // slow roll
    ctx.fillStyle = scanPattern;
    ctx.fillRect(-MARGIN, -MARGIN - SCAN_TILE, W + 2 * MARGIN, H + 2 * MARGIN + 2 * SCAN_TILE);
    ctx.restore();
  }

  // Overdrive: a faint pulsing warm veil brightens/hue-shifts the whole scene.
  function drawOverdriveVeil() {
    if (intensity <= 0.001) return;
    var pulse = 0.5 + 0.5 * Math.sin(time * 3.2);
    var a = 0.06 * intensity * (0.55 + 0.45 * pulse);
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 1;
    ctx.fillStyle = rgba(P.overdrive, a);
    ctx.fillRect(-MARGIN, -MARGIN, W + 2 * MARGIN, H + 2 * MARGIN);
    ctx.globalCompositeOperation = "source-over";
  }

  // Transient additive white-ish flash (e.g. on Overdrive trigger).
  function drawFlash() {
    if (flash <= 0.001) return;
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 1;
    ctx.fillStyle = rgba(P.text, Math.min(1, flash));
    ctx.fillRect(-MARGIN, -MARGIN, W + 2 * MARGIN, H + 2 * MARGIN);
    ctx.globalCompositeOperation = "source-over";
  }

  // ---- public API ---------------------------------------------------------

  NEON.Background = {
    // Store the canvas + 2d context and build the (size-independent) CRT tile.
    init: function (cv) {
      canvas = cv;
      ctx = cv.getContext("2d");
      P = NEON.palette;
      buildScanPattern();
    },

    // w,h are LOGICAL css pixels; dpr is the (already capped) devicePixelRatio.
    // Size the backing store to w*dpr x h*dpr and scale the context so all
    // drawing code below can use logical pixels.
    resize: function (w, h, dpr) {
      if (!ctx) return;
      W = w;
      H = h;
      DPR = dpr || 1;
      canvas.width = Math.round(w * DPR);
      canvas.height = Math.round(h * DPR);
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      buildLayout();
    },

    // dt = seconds (already time-scaled by the caller; 0 when paused, so the
    // whole scene freezes). state = { speed, intensity, shake, flash }.
    update: function (dt, state) {
      state = state || {};
      time += dt;
      speed = state.speed || 0;
      intensity = clamp01(state.intensity || 0);
      shake = state.shake || 0;
      flash = clamp01(state.flash || 0);

      // grid scroll (kept modulo the cycle to avoid float drift over long runs)
      scroll = (scroll + speed * dt) % GRID_CYCLE;
      if (scroll < 0) scroll += GRID_CYCLE;

      // CRT lines slowly roll
      scanOffset = (time * SCAN_SPEED) % SCAN_TILE;

      // screen-shake offset (random, gentle, clamped to the over-scan margin)
      var s = shake * 0.5;
      shakeX = clamp((Math.random() * 2 - 1) * s, -MARGIN, MARGIN);
      shakeY = clamp((Math.random() * 2 - 1) * s, -MARGIN, MARGIN);

      // drift + wrap the starfield
      for (var i = 0; i < stars.length; i++) {
        var st = stars[i];
        st.x += st.vx * dt;
        if (st.x < -3) st.x = W + 3;
        else if (st.x > W + 3) st.x = -3;
      }
    },

    // Draw exactly one frame from the current internal state.
    render: function () {
      if (!ctx || W === 0) return;
      ctx.save();
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0); // reset to logical px each frame
      ctx.translate(shakeX, shakeY);          // apply screen-shake

      drawSky();
      drawStars();
      drawSun();
      drawGrid();
      drawHorizon();
      drawVignette();
      drawScanlines();
      drawOverdriveVeil();
      drawFlash();

      ctx.restore();
    },
  };
})();
