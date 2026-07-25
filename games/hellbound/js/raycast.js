/* HELLBOUND — raycast.js
 * The Doom-style renderer. Everything is drawn per-pixel into a low-res RGBA
 * buffer (320 wide) that gets upscaled with nearest-neighbour, which is what
 * gives the chunky 1993 look — and keeps the pixel count cheap.
 *
 * Draw order per frame: clear -> floor/ceiling -> walls (fills zbuffer)
 * -> sprites (depth-tested) -> weapon -> tint -> present.
 * Attaches to window.HELL.Raycast.
 */
(function () {
  "use strict";
  var HELL = (window.HELL = window.HELL || {});
  var cfg = HELL.cfg,
    pal = HELL.pal;

  var canvas = null,
    ctx = null;
  var off = null,
    offCtx = null,
    imgData = null,
    buf = null; // Uint8ClampedArray
  var bufW = 320,
    bufH = 200;
  var zbuf = null;
  var horizon = 100;

  function init(cv) {
    canvas = cv;
    ctx = canvas.getContext("2d", { alpha: false });
    ctx.imageSmoothingEnabled = false;
    off = document.createElement("canvas");
    offCtx = off.getContext("2d", { alpha: false });
    resize();
  }

  function resize() {
    if (!canvas) return;
    var cw = canvas.clientWidth || window.innerWidth;
    var ch = canvas.clientHeight || window.innerHeight;
    if (cw < 1 || ch < 1) return;
    // Keep the buffer's aspect identical to the canvas or the upscale stretches.
    // If the derived height leaves the sane range, re-derive the width instead.
    var aspect = cw / ch;
    bufW = cfg.baseW;
    bufH = Math.round(bufW / aspect);
    if (bufH > cfg.maxH) {
      bufH = cfg.maxH;
      bufW = Math.round(bufH * aspect);
    } else if (bufH < cfg.minH) {
      bufH = cfg.minH;
      bufW = Math.round(bufH * aspect);
    }
    bufW = Math.max(120, bufW);
    off.width = bufW;
    off.height = bufH;
    imgData = offCtx.createImageData(bufW, bufH);
    buf = imgData.data;
    zbuf = new Float32Array(bufW);
    // backing store matches CSS size (cap DPR — we're upscaling anyway)
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    ctx = canvas.getContext("2d", { alpha: false });
    ctx.imageSmoothingEnabled = false;
    horizon = bufH >> 1;
  }

  /* distance -> light multiplier (0..1). Doom's "light diminishing". */
  function shadeFor(dist, boost) {
    var f = (cfg.fogEnd - dist) / (cfg.fogEnd - cfg.fogStart);
    if (f > 1) f = 1;
    else if (f < 0) f = 0;
    // keep enough ambient that the arena stays readable, then fall off
    f = 0.26 + 0.74 * f * Math.sqrt(f);
    if (boost) {
      f += boost * Math.max(0, 1 - dist / 9);
      if (f > 1.6) f = 1.6;
    }
    return f;
  }

  function clear() {
    // buffer is fully overwritten by floor/ceiling each frame
  }

  // ------------------------------------------------------------- the world
  function drawWorld(p, light) {
    var L = HELL.Level;
    var tex = HELL.ArtTex && HELL.ArtTex.tex;
    var floorT = HELL.ArtTex && HELL.ArtTex.floor;
    var ceilT = HELL.ArtTex && HELL.ArtTex.ceil;
    var ts = cfg.texSize;
    var hz = horizon | 0;

    var dirX = p.dirX,
      dirY = p.dirY;
    var planeX = p.planeX,
      planeY = p.planeY;

    // ---- floor + ceiling casting (one pass, mirrored about the horizon)
    var rayDirX0 = dirX - planeX,
      rayDirY0 = dirY - planeY;
    var rayDirX1 = dirX + planeX,
      rayDirY1 = dirY + planeY;
    var posZ = 0.5 * bufH;

    for (var y = hz + 1; y < bufH; y++) {
      var pRow = y - hz;
      var rowDist = posZ / pRow;
      var stepX = (rowDist * (rayDirX1 - rayDirX0)) / bufW;
      var stepY = (rowDist * (rayDirY1 - rayDirY0)) / bufW;
      var fx = p.x + rowDist * rayDirX0;
      var fy = p.y + rowDist * rayDirY0;
      var sh = shadeFor(rowDist, light);
      var cy = hz - pRow; // mirrored ceiling row
      var fIdx = (y * bufW) << 2;
      var cIdx = (cy * bufW) << 2;
      var drawCeil = cy >= 0;

      for (var x = 0; x < bufW; x++) {
        var tx = (fx - Math.floor(fx)) * ts | 0;
        var ty = (fy - Math.floor(fy)) * ts | 0;
        var ti = ((ty * ts + tx) << 2);

        if (floorT) {
          var fd = floorT.data;
          buf[fIdx] = fd[ti] * sh;
          buf[fIdx + 1] = fd[ti + 1] * sh;
          buf[fIdx + 2] = fd[ti + 2] * sh;
        } else {
          buf[fIdx] = pal.floor[0] * sh;
          buf[fIdx + 1] = pal.floor[1] * sh;
          buf[fIdx + 2] = pal.floor[2] * sh;
        }
        buf[fIdx + 3] = 255;

        if (drawCeil) {
          if (ceilT) {
            var cd = ceilT.data;
            buf[cIdx] = cd[ti] * sh * 0.82;
            buf[cIdx + 1] = cd[ti + 1] * sh * 0.82;
            buf[cIdx + 2] = cd[ti + 2] * sh * 0.82;
          } else {
            buf[cIdx] = pal.ceil[0] * sh;
            buf[cIdx + 1] = pal.ceil[1] * sh;
            buf[cIdx + 2] = pal.ceil[2] * sh;
          }
          buf[cIdx + 3] = 255;
          cIdx += 4;
        }
        fIdx += 4;
        fx += stepX;
        fy += stepY;
      }
    }
    // any rows above the mirrored ceiling (when horizon is shifted) -> fill dark
    var topFilled = hz - (bufH - 1 - hz);
    for (var yy = 0; yy < topFilled; yy++) {
      var i0 = (yy * bufW) << 2;
      for (var xx = 0; xx < bufW; xx++) {
        buf[i0] = pal.ceil[0] * 0.35;
        buf[i0 + 1] = pal.ceil[1] * 0.35;
        buf[i0 + 2] = pal.ceil[2] * 0.35;
        buf[i0 + 3] = 255;
        i0 += 4;
      }
    }

    // ---- walls (DDA per column)
    for (var col = 0; col < bufW; col++) {
      var cameraX = (2 * col) / bufW - 1;
      var rdX = dirX + planeX * cameraX;
      var rdY = dirY + planeY * cameraX;

      var mapX = p.x | 0,
        mapY = p.y | 0;
      var deltaX = rdX === 0 ? 1e30 : Math.abs(1 / rdX);
      var deltaY = rdY === 0 ? 1e30 : Math.abs(1 / rdY);
      var stepMX, stepMY, sideDistX, sideDistY;

      if (rdX < 0) {
        stepMX = -1;
        sideDistX = (p.x - mapX) * deltaX;
      } else {
        stepMX = 1;
        sideDistX = (mapX + 1 - p.x) * deltaX;
      }
      if (rdY < 0) {
        stepMY = -1;
        sideDistY = (p.y - mapY) * deltaY;
      } else {
        stepMY = 1;
        sideDistY = (mapY + 1 - p.y) * deltaY;
      }

      var hit = 0,
        side = 0,
        tile = 0,
        guard = 0;
      while (hit === 0 && guard++ < 64) {
        if (sideDistX < sideDistY) {
          sideDistX += deltaX;
          mapX += stepMX;
          side = 0;
        } else {
          sideDistY += deltaY;
          mapY += stepMY;
          side = 1;
        }
        tile = L.at(mapX, mapY);
        if (tile !== 0) hit = 1;
      }
      if (!hit) {
        zbuf[col] = 1e9;
        continue;
      }

      var perp =
        side === 0
          ? sideDistX - deltaX
          : sideDistY - deltaY;
      if (perp < 0.0001) perp = 0.0001;
      zbuf[col] = perp;

      var lineH = (bufH / perp) | 0;
      var dStart = (-lineH >> 1) + hz;
      var dEnd = (lineH >> 1) + hz;
      var clipS = dStart < 0 ? 0 : dStart;
      var clipE = dEnd > bufH ? bufH : dEnd;
      if (clipS >= clipE) continue;

      // texture column
      var wallX = side === 0 ? p.y + perp * rdY : p.x + perp * rdX;
      wallX -= Math.floor(wallX);
      var texX = (wallX * cfg.texSize) | 0;
      if ((side === 0 && rdX > 0) || (side === 1 && rdY < 0))
        texX = cfg.texSize - texX - 1;

      var t = tex ? tex[L.texName(tile)] : null;
      var sh2 = shadeFor(perp, light) * (side === 1 ? 0.72 : 1); // darken y-faces
      var stepT = cfg.texSize / lineH;
      var texPos = (clipS - hz + (lineH >> 1)) * stepT;

      var idx = ((clipS * bufW) + col) << 2;
      var rowStride = bufW << 2;
      if (t) {
        var td = t.data,
          tsz = cfg.texSize;
        for (var yy2 = clipS; yy2 < clipE; yy2++) {
          var texY = texPos & (tsz - 1); // tsz is a power of two (64)
          texPos += stepT;
          var si = ((texY * tsz + texX) << 2);
          buf[idx] = td[si] * sh2;
          buf[idx + 1] = td[si + 1] * sh2;
          buf[idx + 2] = td[si + 2] * sh2;
          buf[idx + 3] = 255;
          idx += rowStride;
        }
      } else {
        var base = pal.steel;
        for (var yy3 = clipS; yy3 < clipE; yy3++) {
          buf[idx] = base[0] * sh2;
          buf[idx + 1] = base[1] * sh2;
          buf[idx + 2] = base[2] * sh2;
          buf[idx + 3] = 255;
          idx += rowStride;
        }
      }
    }
  }

  // ---------------------------------------------------------------- sprites
  /* sprites: [{x, y, img, scale, vMove, tintR/G/B (optional), alpha}] */
  function drawSprites(p, sprites, light) {
    if (!sprites || !sprites.length) return;
    var dirX = p.dirX,
      dirY = p.dirY,
      planeX = p.planeX,
      planeY = p.planeY;
    var hz = horizon | 0;

    // far to near
    for (var i = 0; i < sprites.length; i++) {
      var s = sprites[i];
      s._d =
        (s.x - p.x) * (s.x - p.x) + (s.y - p.y) * (s.y - p.y);
    }
    sprites.sort(function (a, b) {
      return b._d - a._d;
    });

    var invDet = 1 / (planeX * dirY - dirX * planeY);

    for (var n = 0; n < sprites.length; n++) {
      var sp = sprites[n];
      var img = sp.img;
      if (!img) continue;
      var relX = sp.x - p.x,
        relY = sp.y - p.y;
      var tX = invDet * (dirY * relX - dirX * relY);
      var tY = invDet * (-planeY * relX + planeX * relY);
      if (tY <= 0.08) continue; // behind camera / too close

      var scale = sp.scale || 1;
      var screenX = ((bufW / 2) * (1 + tX / tY)) | 0;
      var sh = Math.abs((bufH / tY) * scale) | 0;
      var sw = ((sh * img.w) / img.h) | 0;
      if (sw <= 0 || sh <= 0) continue;

      var vMove = ((sp.vMove || 0) / tY) * bufH;
      var yCenter = hz + vMove;
      var dStart = (yCenter - sh / 2) | 0;
      var dEnd = dStart + sh;

      var sx0 = screenX - (sw >> 1);
      var lit = shadeFor(tY, light);
      var alpha = sp.alpha === undefined ? 1 : sp.alpha;
      var td = img.data;

      for (var x = 0; x < sw; x++) {
        var col = sx0 + x;
        if (col < 0 || col >= bufW) continue;
        if (tY >= zbuf[col]) continue; // behind a wall
        var texX = ((x * img.w) / sw) | 0;
        for (var y = 0; y < sh; y++) {
          var py = dStart + y;
          if (py < 0 || py >= bufH) continue;
          var texY = ((y * img.h) / sh) | 0;
          var si = ((texY * img.w + texX) << 2);
          var a = td[si + 3];
          if (a < 24) continue;
          var r = td[si] * lit,
            g = td[si + 1] * lit,
            b = td[si + 2] * lit;
          if (sp.flash) {
            // white hit-flash
            r += (255 - r) * sp.flash;
            g += (255 - g) * sp.flash;
            b += (255 - b) * sp.flash;
          }
          var di = ((py * bufW + col) << 2);
          var ea = (a / 255) * alpha;
          if (ea >= 0.99) {
            buf[di] = r;
            buf[di + 1] = g;
            buf[di + 2] = b;
          } else {
            buf[di] = buf[di] * (1 - ea) + r * ea;
            buf[di + 1] = buf[di + 1] * (1 - ea) + g * ea;
            buf[di + 2] = buf[di + 2] * (1 - ea) + b * ea;
          }
          buf[di + 3] = 255;
        }
      }
    }
  }

  // ---------------------------------------------------------- screen-space
  /* Draw a pixel image straight to the buffer (weapon, muzzle flash). */
  function blit(img, ox, oy, scale) {
    if (!img) return;
    scale = scale || 1;
    var w = (img.w * scale) | 0,
      h = (img.h * scale) | 0;
    var d = img.data;
    for (var y = 0; y < h; y++) {
      var py = oy + y;
      if (py < 0 || py >= bufH) continue;
      var sy = ((y / scale) | 0) * img.w;
      for (var x = 0; x < w; x++) {
        var px2 = ox + x;
        if (px2 < 0 || px2 >= bufW) continue;
        var si = (sy + ((x / scale) | 0)) << 2;
        var a = d[si + 3];
        if (a < 24) continue;
        var di = ((py * bufW + px2) << 2);
        if (a >= 250) {
          buf[di] = d[si];
          buf[di + 1] = d[si + 1];
          buf[di + 2] = d[si + 2];
        } else {
          var ea = a / 255;
          buf[di] = buf[di] * (1 - ea) + d[si] * ea;
          buf[di + 1] = buf[di + 1] * (1 - ea) + d[si + 1] * ea;
          buf[di + 2] = buf[di + 2] * (1 - ea) + d[si + 2] * ea;
        }
        buf[di + 3] = 255;
      }
    }
  }

  /* Full-screen colour wash — damage flash, pickup flash, hell haze. */
  function tint(r, g, b, a) {
    if (a <= 0) return;
    if (a > 1) a = 1;
    var n = bufW * bufH;
    for (var i = 0; i < n; i++) {
      var di = i << 2;
      buf[di] = buf[di] * (1 - a) + r * a;
      buf[di + 1] = buf[di + 1] * (1 - a) + g * a;
      buf[di + 2] = buf[di + 2] * (1 - a) + b * a;
    }
  }

  function present(shakeX, shakeY) {
    if (!imgData) return;
    offCtx.putImageData(imgData, 0, 0);
    var w = canvas.width,
      h = canvas.height;
    ctx.imageSmoothingEnabled = false;
    var sx = shakeX || 0,
      sy = shakeY || 0;
    if (sx || sy) {
      var scale = w / bufW;
      ctx.drawImage(off, sx * scale, sy * scale, w, h);
    } else {
      ctx.drawImage(off, 0, 0, w, h);
    }
  }

  function setHorizon(px) {
    horizon = (bufH >> 1) + (px | 0);
    var lo = 24,
      hi = bufH - 24;
    if (horizon < lo) horizon = lo;
    if (horizon > hi) horizon = hi;
  }

  HELL.Raycast = {
    init: init,
    resize: resize,
    clear: clear,
    drawWorld: drawWorld,
    drawSprites: drawSprites,
    blit: blit,
    tint: tint,
    present: present,
    setHorizon: setHorizon,
    dims: function () {
      return { w: bufW, h: bufH, horizon: horizon };
    },
  };
})();
