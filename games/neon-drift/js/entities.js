/* NEON DRIFT — entities.js
 * Player craft + pooled obstacles + spawner + their drawing + collision/graze
 * geometry. Rules (scoring, overdrive, state) live in game.js; this file owns
 * shapes, motion, and hit tests. Attaches to window.NEON.entities.
 */
(function () {
  "use strict";
  var NEON = (window.NEON = window.NEON || {});
  var P = NEON.palette,
    T = NEON.tune;

  // ---------- math helpers ----------
  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }
  // horizontal distance from x to the interval [a,b] (0 if inside)
  function distToInterval(x, a, b) {
    return x < a ? a - x : x > b ? x - b : 0;
  }
  // circle (px,py,r) vs axis-aligned rect (x0,y0,x1,y1)
  function circleRect(px, py, r, x0, y0, x1, y1) {
    var cx = clamp(px, x0, x1),
      cy = clamp(py, y0, y1);
    var dx = px - cx,
      dy = py - cy;
    return dx * dx + dy * dy <= r * r;
  }

  // ---------- player ----------
  var player = {
    x: 0,
    y: 0,
    vx: 0,
    radius: T.playerRadius,
    coreRadius: T.coreRadius,
    shield: false,
    trail: [], // recent x positions for the comet trail (newest first)
    reset: function (view) {
      this.x = view.w * 0.5;
      this.y = view.h * T.playerY;
      this.vx = 0;
      this.shield = false;
      this.trail.length = 0;
    },
    resize: function (view) {
      this.y = view.h * T.playerY;
      this.x = clamp(this.x, this.radius + 6, view.w - this.radius - 6);
    },
  };

  // targetX from pointer (or null), dir from keyboard (-1/0/1)
  player.update = function (dt, targetX, dir, view) {
    var margin = this.radius + 8;
    var prevX = this.x;
    if (targetX != null) {
      // frame-rate independent easing toward the thumb
      var k = 1 - Math.pow(1 - T.playerEase, dt * 60);
      this.x += (targetX - this.x) * k;
    } else if (dir !== 0) {
      this.x += dir * view.w * 1.7 * dt; // keyboard steer speed
    }
    this.x = clamp(this.x, margin, view.w - margin);
    this.vx = (this.x - prevX) / (dt || 0.016);
    // comet trail
    this.trail.unshift(this.x);
    if (this.trail.length > 12) this.trail.pop();
  };

  // ---------- obstacles (pooled) ----------
  var obstacles = [];
  function getFree() {
    for (var i = 0; i < obstacles.length; i++)
      if (!obstacles[i].active) return obstacles[i];
    var o = {
      active: false,
      y: 0,
      th: 0,
      segs: [],
      minDist: Infinity,
      scored: false,
      hit: false,
      grazed: false,
      hue: 0,
    };
    obstacles.push(o);
    return o;
  }

  /* opts = { gapW, th, variant } ; variant: 'gap' | 'block' | 'edge' */
  function spawn(view, opts) {
    var o = getFree();
    var th = opts.th;
    var gapW = opts.gapW;
    var margin = 14;
    var w = view.w;
    o.segs.length = 0;
    var variant = opts.variant || "gap";

    if (variant === "block") {
      // a single floating bar to weave around; guaranteed passable both sides
      var bw = clamp(gapW * 0.9, 60, w - 2 * (margin + 46));
      var bx = margin + 40 + Math.random() * (w - bw - 2 * (margin + 40));
      o.segs.push({ x0: bx, x1: bx + bw });
    } else if (variant === "edge") {
      // gap hugging one side (forces a committed lean)
      var gx = Math.random() < 0.5 ? margin : w - margin - gapW;
      pushGap(o, gx, gapW, w);
    } else {
      // classic centered-ish gap at a random x
      var gapX = margin + Math.random() * (w - gapW - 2 * margin);
      pushGap(o, gapX, gapW, w);
    }

    o.y = -th - 4;
    o.th = th;
    o.minDist = Infinity;
    o.scored = false;
    o.hit = false;
    o.grazed = false;
    o.hue = Math.random() < 0.5 ? 0 : 1;
    o.active = true;
    return o;
  }
  function pushGap(o, gapX, gapW, w) {
    if (gapX > 0) o.segs.push({ x0: 0, x1: gapX });
    if (gapX + gapW < w) o.segs.push({ x0: gapX + gapW, x1: w });
  }

  function advance(dt, speed) {
    for (var i = 0; i < obstacles.length; i++) {
      var o = obstacles[i];
      if (o.active) o.y += speed * dt;
    }
  }
  function recycle(view) {
    for (var i = 0; i < obstacles.length; i++) {
      var o = obstacles[i];
      if (o.active && o.y > view.h + 40) o.active = false;
    }
  }

  /* Idempotent per-frame evaluation. Returns 'hit' | 'graze' | 'none'.
     Marks the obstacle scored once resolved so it fires at most once. */
  function evalObstacle(o, p, grazeR) {
    if (!o.active || o.scored) return "none";
    var top = o.y,
      bot = o.y + o.th;
    var band = p.y + p.coreRadius >= top && p.y - p.coreRadius <= bot;
    if (band) {
      var minGap = Infinity,
        hit = false,
        i,
        s;
      for (i = 0; i < o.segs.length; i++) {
        s = o.segs[i];
        if (circleRect(p.x, p.y, p.coreRadius, s.x0, top, s.x1, bot)) hit = true;
        var d = distToInterval(p.x, s.x0, s.x1);
        if (d < minGap) minGap = d;
      }
      var clear = minGap - p.coreRadius;
      if (clear < o.minDist) o.minDist = clear;
      if (hit) {
        o.scored = true;
        o.hit = true;
        return "hit";
      }
    }
    if (top > p.y + p.coreRadius) {
      // fully passed below the craft
      o.scored = true;
      if (!o.hit && o.minDist <= grazeR) {
        o.grazed = true;
        return "graze";
      }
      return "none";
    }
    return "none";
  }

  // ---------- drawing ----------
  function roundRectPath(ctx, x, y, w, h, r) {
    r = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawObstacles(ctx, view) {
    for (var i = 0; i < obstacles.length; i++) {
      var o = obstacles[i];
      if (!o.active) continue;
      if (o.y > view.h + 20 || o.y + o.th < -20) continue;
      var col = o.hue ? P.obstacleAlt : P.obstacle;
      for (var j = 0; j < o.segs.length; j++) {
        var s = o.segs[j];
        var x = s.x0,
          w = s.x1 - s.x0;
        // glow body
        ctx.save();
        ctx.shadowColor = col;
        ctx.shadowBlur = 16;
        ctx.fillStyle = "rgba(20,6,40,0.72)";
        roundRectPath(ctx, x, o.y, w, o.th, 7);
        ctx.fill();
        ctx.restore();
        // neon edge
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = col;
        roundRectPath(ctx, x + 1, o.y + 1, w - 2, o.th - 2, 6);
        ctx.stroke();
        // bright inner rail facing the gap
        ctx.strokeStyle = "rgba(255,255,255,0.55)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        var railTop = o.y + 3,
          railBot = o.y + o.th - 3;
        if (s.x0 > 1) {
          ctx.moveTo(s.x1 - 3, railTop);
          ctx.lineTo(s.x1 - 3, railBot);
        }
        if (s.x1 < view.w - 1) {
          ctx.moveTo(s.x0 + 3, railTop);
          ctx.lineTo(s.x0 + 3, railBot);
        }
        ctx.stroke();
      }
    }
  }

  function drawPlayer(ctx, opts) {
    var p = player;
    opts = opts || {};
    var r = p.radius;
    var bank = clamp(p.vx * 0.0012, -0.45, 0.45);

    // comet trail (cheap: a few fading chevrons drifting downward)
    for (var i = p.trail.length - 1; i >= 1; i--) {
      var tx = p.trail[i];
      var a = (1 - i / p.trail.length) * 0.28;
      if (a <= 0.02) continue;
      var ty = p.y + i * 3.4;
      var rr = r * (1 - i * 0.05);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = P.trail;
      ctx.beginPath();
      ctx.moveTo(tx, ty - rr);
      ctx.lineTo(tx - rr * 0.7, ty + rr * 0.7);
      ctx.lineTo(tx + rr * 0.7, ty + rr * 0.7);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(bank);

    // shield ring
    if (opts.shield) {
      ctx.save();
      ctx.strokeStyle = P.shield;
      ctx.globalAlpha = 0.55 + 0.25 * Math.sin(Date.now() * 0.012);
      ctx.lineWidth = 2.5;
      ctx.shadowColor = P.shield;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(0, 0, r + 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // craft body (delta / chevron pointing up)
    ctx.shadowColor = P.player;
    ctx.shadowBlur = opts.overdrive ? 26 : 16;
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.25);
    ctx.lineTo(-r, r * 0.85);
    ctx.lineTo(0, r * 0.35);
    ctx.lineTo(r, r * 0.85);
    ctx.closePath();
    ctx.fillStyle = "rgba(0,229,255,0.20)";
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = P.player;
    ctx.stroke();

    // white-hot core (the actual lethal point)
    ctx.shadowBlur = 12;
    ctx.shadowColor = P.playerCore;
    ctx.fillStyle = P.playerCore;
    ctx.beginPath();
    ctx.arc(0, -r * 0.15, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  NEON.entities = {
    player: player,
    obstacles: obstacles,
    spawn: spawn,
    advance: advance,
    recycle: recycle,
    evalObstacle: evalObstacle,
    drawObstacles: drawObstacles,
    drawPlayer: drawPlayer,
    reset: function (view) {
      for (var i = 0; i < obstacles.length; i++) obstacles[i].active = false;
      player.reset(view);
    },
  };
})();
