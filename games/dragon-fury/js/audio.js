/* DRAGON FURY — audio.js
 * Self-contained WebAudio sound engine. 100% synth-generated: zero asset files,
 * zero network, no external libraries. Attaches to window.INK.Sound and depends
 * on nothing (not even config.js). Fails safe everywhere — if WebAudio is
 * missing the whole module quietly degrades to no-ops.
 *
 * Palette notes: this is brush, wood and drum-skin, not sci-fi. Every voice is
 * built from struck-wood clicks, taiko membranes, breathy air and cloth rustle.
 * Impacts are DRY and SHORT — a fighting game fires these several times a
 * second, so nearly everything is under 250ms and the only long voices are the
 * ones that stop the action (super, ko, the round jingles).
 *
 * Design notes:
 *  - No AudioContext exists until unlock() runs from a real user gesture.
 *  - Routing is: <voice> -> [panner] -> master(gain) -> compressor -> speakers,
 *    with a parallel tap into a tiny convolved room so hits are dry but not
 *    dead. The compressor is a limiter, so a flurry of hits never clips.
 *  - Sound is ON by default. The mute flag lives under 'arcade.muted', shared
 *    with the rest of the arcade site.
 *  - While muted, play() and the music create no nodes at all, and the master
 *    gain is pinned to 0 as a belt-and-braces for any ringing tails.
 */
(function () {
  "use strict";
  var INK = (window.INK = window.INK || {});

  // --- constants ------------------------------------------------------------
  var AC = window.AudioContext || window.webkitAudioContext || null;
  var MASTER_VOL = 0.46; // headroom: hits overlap constantly in a fight
  var MUSIC_VOL = 0.2; // the bed sits well under the SFX
  var ROOM_SEND = 0.14; // a suggestion of a wooden hall, nothing more
  var STORE_KEY = "arcade.muted"; // shared across the whole arcade site
  var NOISE_SECS = 2.0; // one cached buffer serves every noisy voice
  var ROOM_SECS = 0.26; // impulse length — small, dry room

  // music grid: 8 steps to the bar, four bars to the phrase
  var STEP = 0.3; // seconds per step (~100bpm feel)
  var PHRASE = 32; // steps before the pattern repeats (9.6s)
  var LOOKAHEAD = 0.65; // how far ahead the scheduler writes nodes
  var TICK_MS = 180; // how often the scheduler wakes up

  // --- state (all private; only INK.Sound is exported) ----------------------
  var ctx = null; // AudioContext, created lazily in unlock()
  var master = null; // GainNode — the single mute/volume choke point
  var comp = null; // DynamicsCompressor — master limiter
  var roomIn = null; // GainNode feeding the convolver, or null if unavailable
  var noiseBuf = null; // cached white-noise buffer
  var curves = {}; // cached WaveShaper curves, keyed by drive amount
  var muted = readMuted(); // default false when never set

  // music state
  var musicWanted = false;
  var music = null; // { bus, sources[], timer, nextTime, step } while running

  // --- tiny helpers ---------------------------------------------------------
  function readMuted() {
    try {
      var v = localStorage.getItem(STORE_KEY);
      if (v === null || v === undefined) return false; // unset => SOUND ON
      return v === "1" || v === "true";
    } catch (e) {
      return false;
    }
  }

  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }

  function rnd(a, b) {
    return a + Math.random() * (b - a);
  }

  function safeResume() {
    if (!ctx) return;
    try {
      if (ctx.state === "suspended") {
        var p = ctx.resume(); // may be a promise or undefined
        if (p && p.catch) p.catch(function () {});
      }
    } catch (e) {}
  }

  function getNoise() {
    if (noiseBuf) return noiseBuf;
    var len = Math.floor(ctx.sampleRate * NOISE_SECS);
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = noiseBuf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return noiseBuf;
  }

  /* Classic soft-clip curve. Higher k = more grit. Used sparingly here — just
     enough to thicken drum bodies. Cached so each Float32Array is built once. */
  function curve(k) {
    var key = "k" + k;
    if (curves[key]) return curves[key];
    var n = 1024;
    var c = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      var x = (i * 2) / (n - 1) - 1;
      c[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
    }
    curves[key] = c;
    return c;
  }

  // --- node-building shorthands (all assume ctx exists) ---------------------
  function gain(v) {
    var g = ctx.createGain();
    g.gain.value = v === undefined ? 1 : v;
    return g;
  }

  function filt(type, freq, q) {
    var f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    if (q !== undefined) f.Q.value = q;
    return f;
  }

  function shaper(k) {
    var s = ctx.createWaveShaper();
    s.curve = curve(k);
    return s;
  }

  function osc(type, freq, t) {
    var o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    return o;
  }

  function noise(t, rate) {
    var s = ctx.createBufferSource();
    s.buffer = getNoise();
    if (rate !== undefined) s.playbackRate.value = rate;
    // Random offset so repeated pokes never phase-lock into a pattern. Kept
    // well under the buffer length so even the long voices never run dry.
    try {
      s.start(t, Math.random() * (NOISE_SECS * 0.2));
    } catch (e) {
      s.start(t);
    }
    return s;
  }

  /* Anchored exponential sweep. Anchoring with setValueAtTime matters: without
     a preceding event the ramp would start from whenever it was scheduled
     rather than from `t`. */
  function sweep(p, from, to, t, dur) {
    p.setValueAtTime(from, t);
    p.exponentialRampToValueAtTime(to, t + dur);
    return p;
  }

  /* Percussive AD envelope: silence -> peak in `atk` -> silence by `dur`. */
  function env(g, t, peak, atk, dur) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    return g;
  }

  function chain() {
    // chain(a, b, c) -> a.connect(b); b.connect(c); returns the last node
    for (var i = 0; i < arguments.length - 1; i++) {
      arguments[i].connect(arguments[i + 1]);
    }
    return arguments[arguments.length - 1];
  }

  /* Per-hit output bus honouring opts {vol, pan}. Returns a node the voice
     writes into; it lands on master, optionally through a stereo panner, and
     always taps a little into the room. */
  function voiceOut(opts) {
    var v = 1;
    var p = 0;
    if (opts) {
      if (typeof opts.vol === "number" && isFinite(opts.vol)) v = clamp(opts.vol, 0, 1);
      if (typeof opts.pan === "number" && isFinite(opts.pan)) p = clamp(opts.pan, -1, 1);
    }
    var g = gain(v);
    var tail = g;
    if (p !== 0 && ctx.createStereoPanner) {
      try {
        var pan = ctx.createStereoPanner();
        pan.pan.value = p;
        g.connect(pan);
        tail = pan;
      } catch (e) {}
    }
    tail.connect(master);
    if (roomIn) {
      try {
        tail.connect(roomIn);
      } catch (e) {}
    }
    return g;
  }

  /* A short wooden room, synthesised as an exponentially decaying noise burst.
     Deliberately tiny — this is a dojo floor, not a cathedral. Returns the send
     node, or null when ConvolverNode isn't available. */
  function buildRoom() {
    if (!ctx.createConvolver) return null;
    try {
      var rate = ctx.sampleRate;
      var len = Math.max(1, Math.floor(rate * ROOM_SECS));
      var buf = ctx.createBuffer(2, len, rate);
      for (var c = 0; c < 2; c++) {
        var d = buf.getChannelData(c);
        for (var i = 0; i < len; i++) {
          var x = i / len;
          // steep decay = dense early reflections and nothing after
          d[i] = (Math.random() * 2 - 1) * Math.pow(1 - x, 7);
        }
      }
      var conv = ctx.createConvolver();
      conv.buffer = buf;
      var send = gain(ROOM_SEND);
      send.connect(conv);
      conv.connect(master);
      return send;
    } catch (e) {
      return null;
    }
  }

  // Build the persistent output graph once, right after the context exists.
  function buildGraph() {
    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER_VOL;

    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -9;
    comp.knee.value = 16;
    comp.ratio.value = 16; // effectively a limiter
    comp.attack.value = 0.002;
    comp.release.value = 0.2;

    master.connect(comp);
    comp.connect(ctx.destination);

    roomIn = buildRoom();
  }

  // =========================================================================
  // Shared percussive parts. Nearly every impact in the game is some mix of
  // "struck wood" and "drum shell", so those two live here.
  // =========================================================================

  /* clack: a dry noise click squeezed through a resonant band — struck wood.
     This is the transient that makes a hit read as a hit. */
  function clack(t, out, f, q, peak, dur, rate) {
    var n = noise(t, rate === undefined ? 1.2 : rate);
    var bp = filt("bandpass", f, q);
    var g = env(gain(), t, peak, 0.001, dur);
    chain(n, bp, g, out);
    n.stop(t + dur + 0.02);
  }

  /* thump: a sine dropping fast — the body/chest of an impact. */
  function thump(t, out, f0, f1, peak, dur) {
    var o = osc("sine", f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.8);
    var g = env(gain(), t, peak, 0.006, dur);
    chain(o, g, out);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  /* boom: a taiko. Soft-clipped sine drop for the shell, plus a lowpass-swept
     noise slap for the skin. Two sources, so the music loop can afford it. */
  function boom(t, out, f0, f1, peak, dur) {
    var o = osc("sine", f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.55);
    var g = env(gain(), t, peak, 0.005, dur);
    chain(o, shaper(3), g, out);
    o.start(t);
    o.stop(t + dur + 0.02);

    var n = noise(t, 0.8);
    var lp = filt("lowpass", 1500, 0.9);
    sweep(lp.frequency, 1500, 230, t, dur * 0.4);
    var ng = env(gain(), t, peak * 0.38, 0.002, dur * 0.45);
    chain(n, lp, ng, out);
    n.stop(t + dur);
  }

  /* pluck: a koto-ish string. Bright saw through a lowpass that shuts fast,
     a faint octave for the metallic sheen, and a nail transient on top. */
  function pluck(t, out, f, dur, v) {
    var lp = filt("lowpass", Math.min(f * 9, 11000), 3);
    sweep(lp.frequency, Math.min(f * 9, 11000), f * 2.2, t, dur * 0.5);
    var g = env(gain(), t, v, 0.004, dur);
    chain(lp, g, out);

    var o = osc("sawtooth", f, t);
    o.connect(lp);
    o.start(t);
    o.stop(t + dur + 0.02);

    var o2 = osc("triangle", f * 2.008, t); // very slightly sharp = alive
    var o2g = gain(0.24);
    chain(o2, o2g, lp);
    o2.start(t);
    o2.stop(t + dur + 0.02);

    clack(t, out, Math.min(f * 5, 9000), 3, v * 0.32, 0.03, 1.5);
  }

  // =========================================================================
  // SFX voices — each takes an absolute start time `t` and an output node.
  // =========================================================================

  /* swing: a whiffed strike. One band of air moving past the mic, up and away,
     gone in a sixth of a second. Nothing pitched — a whiff must never read as
     a connect. */
  function sfxSwing(t, out) {
    var dur = 0.16;
    var n = noise(t, 1.0);
    var hp = filt("highpass", 320);
    var bp = filt("bandpass", 600, 1.1);
    bp.frequency.setValueAtTime(600, t);
    bp.frequency.exponentialRampToValueAtTime(2700, t + 0.055);
    bp.frequency.exponentialRampToValueAtTime(900, t + dur);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.3, t + 0.028);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    chain(n, hp, bp, g, out);
    n.stop(t + dur + 0.02);
  }

  /* punch: the clean connect. Four layers in ~180ms —
     1. WOOD: a hard noise click through a narrow 1.9k band = the block strike.
     2. TONE: a short triangle falling 780->520 giving the wood its pitch.
     3. BODY: a sine dropped to 58Hz — the thump you feel in the chest.
     4. SLAP: a dark noise smear so it lands on flesh, not on a xylophone. */
  function sfxPunch(t, out) {
    clack(t, out, 1900, 6, 0.34, 0.05, 1.3);

    var o = osc("triangle", 780, t);
    o.frequency.exponentialRampToValueAtTime(520, t + 0.04);
    var og = env(gain(), t, 0.22, 0.002, 0.06);
    chain(o, og, out);
    o.start(t);
    o.stop(t + 0.08);

    thump(t, out, 168, 58, 0.55, 0.14);

    var n = noise(t, 0.95);
    var lp = filt("lowpass", 1500, 0.8);
    var ng = env(gain(), t, 0.2, 0.002, 0.055);
    chain(n, lp, ng, out);
    n.stop(t + 0.09);
  }

  /* kick: the same idea sat two-thirds of an octave lower and given more skin.
     Deeper drop, longer body, duller transient — it should feel like a boot. */
  function sfxKick(t, out) {
    clack(t, out, 900, 3.4, 0.3, 0.06, 1.0);

    var o = osc("sine", 130, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.14);
    var og = env(gain(), t, 0.8, 0.005, 0.22);
    chain(o, shaper(4), og, out);
    o.start(t);
    o.stop(t + 0.24);

    var n = noise(t, 0.8);
    var lp = filt("lowpass", 2200, 1);
    sweep(lp.frequency, 2200, 320, t, 0.1);
    var ng = env(gain(), t, 0.3, 0.002, 0.1);
    chain(n, lp, ng, out);
    n.stop(t + 0.14);
  }

  /* block: absorbed. Everything above 800Hz is gone, the woody knock is damped
     before it can ring, and there is no bright transient at all — the whole
     point is that it sounds like nothing got through. */
  function sfxBlock(t, out) {
    var dur = 0.11;
    var n = noise(t, 0.9);
    var bp = filt("bandpass", 330, 2.2);
    var lp = filt("lowpass", 780, 0.8);
    var g = env(gain(), t, 0.34, 0.002, dur);
    chain(n, bp, lp, g, out);
    n.stop(t + dur + 0.02);

    var o = osc("triangle", 300, t);
    o.frequency.exponentialRampToValueAtTime(205, t + 0.05);
    var olp = filt("lowpass", 900, 1);
    var og = env(gain(), t, 0.22, 0.004, 0.08);
    chain(o, olp, og, out);
    o.start(t);
    o.stop(t + 0.1);

    thump(t, out, 108, 68, 0.2, 0.1);
  }

  /* fireball: ink thrown off the brush. A breath opening from 320Hz to 2.4k,
     with a shakuhachi-ish tone rising underneath it (vibrato + a touch of its
     own breath noise) so the projectile reads as *sent*, not just as air. */
  function sfxFireball(t, out) {
    var dur = 0.44;

    var n = noise(t, 1.0);
    var bp = filt("bandpass", 320, 0.9);
    bp.frequency.setValueAtTime(320, t);
    bp.frequency.exponentialRampToValueAtTime(2400, t + 0.22);
    bp.frequency.exponentialRampToValueAtTime(1100, t + dur);
    var ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.exponentialRampToValueAtTime(0.3, t + 0.07);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    chain(n, bp, ng, out);
    n.stop(t + dur + 0.02);

    var o = osc("triangle", 300, t);
    o.frequency.exponentialRampToValueAtTime(570, t + 0.3);
    var lp = filt("lowpass", 1800, 2);
    sweep(lp.frequency, 1800, 3200, t, 0.28);
    var og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(0.24, t + 0.09);
    og.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    chain(o, lp, og, out);
    o.start(t);
    o.stop(t + dur + 0.02);

    var vib = osc("sine", 5.5, t); // the player's wavering breath
    var vibAmt = gain(9);
    chain(vib, vibAmt, o.frequency);
    vib.start(t);
    vib.stop(t + dur + 0.02);
  }

  /* fireballHit: the splat. A resonant sine collapsing 420->60Hz is the wet
     part, a lowpass-swept burst is the spatter, and a short high fizz on top
     is the droplets. Small and quick — this fires a lot. */
  function sfxFireballHit(t, out) {
    var dur = 0.24;

    var o = osc("sine", 420, t);
    o.frequency.exponentialRampToValueAtTime(60, t + 0.12);
    var og = env(gain(), t, 0.5, 0.003, 0.18);
    chain(o, shaper(6), og, out);
    o.start(t);
    o.stop(t + 0.2);

    var n = noise(t, 1.1);
    var lp = filt("lowpass", 4200, 1);
    sweep(lp.frequency, 4200, 480, t, dur);
    var ng = env(gain(), t, 0.4, 0.002, dur);
    chain(n, lp, ng, out);
    n.stop(t + dur + 0.02);

    var sp = noise(t + 0.015, 1.7);
    var shp = filt("highpass", 2400);
    var spg = env(gain(), t + 0.015, 0.1, 0.004, 0.12);
    chain(sp, shp, spg, out);
    sp.stop(t + 0.18);
  }

  /* spin: the rushing attack. Band-passed air with a fast amplitude tremolo
     that accelerates 17->30Hz — that flutter is the whole trick, it turns a
     plain whoosh into something rotating. */
  function sfxSpin(t, out) {
    var dur = 0.4;

    var bp = filt("bandpass", 700, 1.4);
    bp.frequency.setValueAtTime(700, t);
    bp.frequency.exponentialRampToValueAtTime(1900, t + 0.2);
    bp.frequency.exponentialRampToValueAtTime(800, t + dur);
    var trem = gain(0.62); // base level; the LFO rides on top
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.36, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    chain(bp, trem, g, out);

    var n = noise(t, 1.0);
    n.connect(bp);
    n.stop(t + dur + 0.02);

    var lfo = osc("sine", 17, t);
    lfo.frequency.linearRampToValueAtTime(30, t + dur);
    var lfoAmt = gain(0.38);
    chain(lfo, lfoAmt, trem.gain);
    lfo.start(t);
    lfo.stop(t + dur + 0.02);

    var body = osc("triangle", 88, t); // faint low whir under the air
    body.frequency.linearRampToValueAtTime(150, t + dur * 0.7);
    var blp = filt("lowpass", 400, 1);
    var bg = env(gain(), t, 0.16, 0.04, dur);
    chain(body, blp, bg, out);
    body.start(t);
    body.stop(t + dur + 0.02);
  }

  /* super: the showpiece, and the only voice allowed past a second.
     1. Two taiko strikes, "DON — doko", to stop the action dead.
     2. A choir-ish swell: four detuned voices (root/fifth/octave/third) fed
        through two parallel "ah" formant bands plus a lowpass that opens from
        500Hz to 2.6k, all riding a slow crescendo. That's what makes the
        sawtooth stack read as throats instead of a synth pad.
     3. A payoff boom at the top of the swell. */
  function sfxSuper(t, out) {
    boom(t, out, 108, 33, 0.95, 0.45);
    boom(t + 0.17, out, 134, 44, 0.5, 0.3);

    var cst = t + 0.05;
    var cdur = 1.05;

    var swell = ctx.createGain();
    swell.gain.setValueAtTime(0.0001, cst);
    swell.gain.exponentialRampToValueAtTime(0.3, cst + cdur * 0.55);
    swell.gain.setValueAtTime(0.3, cst + cdur * 0.7);
    swell.gain.exponentialRampToValueAtTime(0.0001, cst + cdur);
    swell.connect(out);

    var lp = filt("lowpass", 500, 1.2);
    sweep(lp.frequency, 500, 2600, cst, cdur * 0.7);
    lp.connect(swell);

    var f1 = filt("bandpass", 720, 4); // "ah" formants
    var f1g = gain(0.5);
    chain(f1, f1g, swell);
    var f2 = filt("bandpass", 1180, 6);
    var f2g = gain(0.3);
    chain(f2, f2g, swell);

    var vs = [110, 164.81, 220, 277.18]; // A2, E3, A3, C#4
    for (var i = 0; i < vs.length; i++) {
      var o = osc(i < 2 ? "sawtooth" : "triangle", vs[i], cst);
      o.detune.value = (i - 1.5) * 9;
      o.frequency.linearRampToValueAtTime(vs[i] * 1.06, cst + cdur * 0.75);
      var og = gain(i === 0 ? 0.5 : 0.3);
      o.connect(og);
      og.connect(lp);
      og.connect(f1);
      og.connect(f2);
      o.start(cst);
      o.stop(cst + cdur + 0.05);
    }

    var riser = noise(cst, 0.9); // air being dragged upward with the voices
    var rbp = filt("bandpass", 300, 1.2);
    sweep(rbp.frequency, 300, 3000, cst, cdur * 0.68);
    var rg = ctx.createGain();
    rg.gain.setValueAtTime(0.0001, cst);
    rg.gain.exponentialRampToValueAtTime(0.14, cst + cdur * 0.6);
    rg.gain.exponentialRampToValueAtTime(0.0001, cst + cdur * 0.82);
    chain(riser, rbp, rg, out);
    riser.stop(cst + cdur);

    boom(t + 0.66, out, 152, 38, 0.75, 0.5); // the payoff
  }

  /* throwGrab: a fistful of cloth. Three overlapping noise grains, each with a
     slightly different rate and length, band-limited to the range fabric
     actually occupies. The randomness is the sound. */
  function sfxThrowGrab(t, out) {
    for (var i = 0; i < 3; i++) {
      var st = t + i * 0.032 + rnd(0, 0.012);
      var d = rnd(0.05, 0.085);
      var n = noise(st, rnd(1.1, 1.8));
      var hp = filt("highpass", 1100);
      var lp = filt("lowpass", 5200, 0.7);
      var g = env(gain(), st, rnd(0.1, 0.17), 0.006, d);
      chain(n, hp, lp, g, out);
      n.stop(st + d + 0.02);
    }
  }

  /* throwLand: a body hitting boards. Taiko-sized low end, a broad slap for the
     flesh, and a short woody floor resonance so it lands on a stage. */
  function sfxThrowLand(t, out) {
    boom(t, out, 122, 30, 0.9, 0.36);

    var n = noise(t, 0.85);
    var lp = filt("lowpass", 2400, 0.9);
    sweep(lp.frequency, 2400, 400, t, 0.09);
    var ng = env(gain(), t, 0.42, 0.002, 0.1);
    chain(n, lp, ng, out);
    n.stop(t + 0.14);

    var o = osc("triangle", 165, t);
    o.frequency.exponentialRampToValueAtTime(115, t + 0.12);
    var og = env(gain(), t, 0.24, 0.005, 0.16);
    chain(o, filt("lowpass", 700, 1), og, out);
    o.start(t);
    o.stop(t + 0.2);
  }

  /* jump: cloth and a foot leaving the floor. Deliberately tiny. */
  function sfxJump(t, out) {
    var n = noise(t, 1.4);
    var hp = filt("highpass", 700);
    var lp = filt("lowpass", 4200, 0.8);
    var g = env(gain(), t, 0.14, 0.005, 0.07);
    chain(n, hp, lp, g, out);
    n.stop(t + 0.1);

    thump(t, out, 130, 72, 0.13, 0.06);
  }

  /* land: a soft footfall on a wooden stage — dull noise pad plus the board's
     own low resonance. Must never compete with a hit. */
  function sfxLand(t, out) {
    var n = noise(t, 0.8);
    var lp = filt("lowpass", 1100, 0.9);
    var g = env(gain(), t, 0.22, 0.003, 0.07);
    chain(n, lp, g, out);
    n.stop(t + 0.1);

    var o = osc("triangle", 190, t);
    o.frequency.exponentialRampToValueAtTime(148, t + 0.09);
    var og = env(gain(), t, 0.2, 0.005, 0.11);
    chain(o, filt("lowpass", 800, 1), og, out);
    o.start(t);
    o.stop(t + 0.14);
  }

  /* hurt: a human grunt. Two parallel band-passes park formants around an "uh"
     vowel over a falling saw, with breath on top. The base pitch, the formants
     and the length are all jittered per call — this fires dozens of times a
     round and identical repeats sound like a machine, not a fighter. */
  function sfxHurt(t, out) {
    var base = rnd(150, 205);
    var dur = rnd(0.15, 0.21);
    var k = base / 175; // shift the vocal tract with the pitch

    var src = osc("sawtooth", base, t);
    src.frequency.exponentialRampToValueAtTime(base * 0.62, t + dur);
    var g = env(gain(), t, 0.36, 0.01, dur);
    g.connect(out);

    var f1 = filt("bandpass", 620 * k, 6); // first formant
    var f2 = filt("bandpass", 1120 * k, 8); // second formant
    var f2g = gain(0.45);
    chain(src, f1, g);
    chain(src, f2, f2g, g);
    src.start(t);
    src.stop(t + dur + 0.02);

    var br = noise(t, 1.0);
    var blp = filt("lowpass", 1600, 0.8);
    var bg = env(gain(), t, 0.09, 0.008, dur * 0.75);
    chain(br, blp, bg, out);
    br.stop(t + dur);
  }

  /* ko: the knockout. A huge taiko, then a dark tone falling two and a half
     octaves over a second while a sub-bass rumble drains away under it. */
  function sfxKo(t, out) {
    boom(t, out, 92, 27, 1.0, 0.8);

    var o = osc("triangle", 240, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 1.15);
    var lp = filt("lowpass", 1500, 3);
    sweep(lp.frequency, 1500, 190, t, 1.15);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.34, t + 0.03);
    g.gain.setValueAtTime(0.34, t + 0.5);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.25);
    chain(o, lp, shaper(6), g, out);
    o.start(t);
    o.stop(t + 1.3);

    var vib = osc("sine", 4.5, t);
    var vibAmt = gain(7);
    chain(vib, vibAmt, o.frequency);
    vib.start(t);
    vib.stop(t + 1.3);

    var rum = noise(t, 0.5);
    var rlp = filt("lowpass", 220, 1);
    sweep(rlp.frequency, 220, 70, t, 1.3);
    var rg = env(gain(), t, 0.2, 0.05, 1.3);
    chain(rum, rlp, rg, out);
    rum.stop(t + 1.35);
  }

  /* roundStart: a struck bell. Inharmonic partials (1 : 2.01 : 2.78 : 4.16 :
     5.43) with the upper ones decaying fastest is what separates a bell from an
     organ; the mallet is a bright click and a soft thump. */
  function sfxRoundStart(t, out) {
    var base = 196; // G3
    var parts = [
      { r: 1, v: 0.32, d: 1.5 },
      { r: 2.01, v: 0.2, d: 1.05 },
      { r: 2.78, v: 0.15, d: 0.8 },
      { r: 4.16, v: 0.09, d: 0.5 },
      { r: 5.43, v: 0.06, d: 0.34 },
    ];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      var o = osc("sine", base * p.r, t);
      // bells bloom slightly flat as the strike energy dissipates
      o.frequency.exponentialRampToValueAtTime(base * p.r * 0.995, t + p.d);
      var g = env(gain(), t, p.v, 0.005, p.d);
      chain(o, g, out);
      o.start(t);
      o.stop(t + p.d + 0.05);
    }
    clack(t, out, 2600, 2, 0.2, 0.04, 1.4); // the mallet
    thump(t, out, 120, 62, 0.3, 0.26);
  }

  /* roundWin: three plucked koto notes climbing a D pentatonic — short,
     bright, over before the next round announcement. */
  function sfxRoundWin(t, out) {
    var notes = [
      { f: 293.66, at: 0.0, d: 0.3 }, // D4
      { f: 440.0, at: 0.11, d: 0.3 }, // A4
      { f: 587.33, at: 0.22, d: 0.75 }, // D5, held
    ];
    for (var i = 0; i < notes.length; i++) {
      pluck(t + notes[i].at, out, notes[i].f, notes[i].d, 0.3);
    }
    boom(t, out, 110, 42, 0.4, 0.34);
  }

  /* matchWin: the same idea, bigger — five notes, a taiko under the first, and
     a bell left ringing at the end. */
  function sfxMatchWin(t, out) {
    var notes = [
      { f: 293.66, at: 0.0, d: 0.26 }, // D4
      { f: 329.63, at: 0.1, d: 0.26 }, // E4
      { f: 440.0, at: 0.2, d: 0.26 }, // A4
      { f: 493.88, at: 0.3, d: 0.3 }, // B4
      { f: 587.33, at: 0.42, d: 0.95 }, // D5
    ];
    for (var i = 0; i < notes.length; i++) {
      pluck(t + notes[i].at, out, notes[i].f, notes[i].d, 0.3);
    }
    boom(t, out, 104, 36, 0.7, 0.5);
    boom(t + 0.42, out, 132, 44, 0.45, 0.4);

    var bst = t + 0.42; // bell partials over the held note
    var parts = [
      { f: 587.33, v: 0.16, d: 1.2 },
      { f: 1174.66, v: 0.09, d: 0.8 },
      { f: 1631.0, v: 0.05, d: 0.5 },
    ];
    for (var j = 0; j < parts.length; j++) {
      var o = osc("sine", parts[j].f, bst);
      var g = env(gain(), bst, parts[j].v, 0.008, parts[j].d);
      chain(o, g, out);
      o.start(bst);
      o.stop(bst + parts[j].d + 0.05);
    }
  }

  /* timerLow: the last-ten-seconds tick. High, dry and slightly sour — a wood
     tick with a falling square blip and a small low bump for weight. */
  function sfxTimerLow(t, out) {
    clack(t, out, 2500, 9, 0.16, 0.035, 1.6);

    var o = osc("square", 1180, t);
    o.frequency.exponentialRampToValueAtTime(870, t + 0.03);
    var lp = filt("lowpass", 4000, 1);
    var g = env(gain(), t, 0.08, 0.002, 0.05);
    chain(o, lp, g, out);
    o.start(t);
    o.stop(t + 0.07);

    thump(t, out, 150, 92, 0.11, 0.06);
  }

  /* select: menu movement — one soft wood tick, nothing more. */
  function sfxSelect(t, out) {
    clack(t, out, 1250, 6, 0.14, 0.03, 1.2);

    var o = osc("triangle", 560, t);
    o.frequency.exponentialRampToValueAtTime(470, t + 0.025);
    var g = env(gain(), t, 0.09, 0.002, 0.04);
    chain(o, g, out);
    o.start(t);
    o.stop(t + 0.06);
  }

  /* confirm: menu accept — a small bright bell, the cheerful cousin of
     roundStart's gong. */
  function sfxConfirm(t, out) {
    var base = 987.77; // B5
    var parts = [
      { r: 1, v: 0.2, d: 0.4 },
      { r: 2.0, v: 0.11, d: 0.26 },
      { r: 3.01, v: 0.06, d: 0.16 },
    ];
    for (var i = 0; i < parts.length; i++) {
      var o = osc("sine", base * parts[i].r, t);
      var g = env(gain(), t, parts[i].v, 0.004, parts[i].d);
      chain(o, g, out);
      o.start(t);
      o.stop(t + parts[i].d + 0.05);
    }
    clack(t, out, 3600, 3, 0.08, 0.02, 1.8);
  }

  var VOICES = {
    swing: sfxSwing,
    punch: sfxPunch,
    kick: sfxKick,
    block: sfxBlock,
    fireball: sfxFireball,
    fireballHit: sfxFireballHit,
    spin: sfxSpin,
    super: sfxSuper,
    throwGrab: sfxThrowGrab,
    throwLand: sfxThrowLand,
    jump: sfxJump,
    land: sfxLand,
    hurt: sfxHurt,
    ko: sfxKo,
    roundStart: sfxRoundStart,
    roundWin: sfxRoundWin,
    matchWin: sfxMatchWin,
    timerLow: sfxTimerLow,
    select: sfxSelect,
    confirm: sfxConfirm,
  };

  // =========================================================================
  // Music — a sparse taiko pattern over a permanent low drone.
  //
  // The drone is a handful of always-on oscillators (no work per frame). The
  // drum pattern is written by a lookahead scheduler on a 180ms timer, which
  // creates a couple of transient nodes per hit and forgets about them. Four
  // bars of eight steps loop forever; at ~3 hits a bar this costs almost
  // nothing and still leaves room for the fight.
  // =========================================================================

  //  O = big "don"   x = mid tone   t = rim tick   "" = rest
  var PAT = [
    "O", "", "", "x", "", "", "t", "",
    "O", "", "t", "", "x", "", "", "",
    "O", "", "", "x", "", "t", "", "",
    "O", "", "x", "", "t", "", "x", "",
  ];

  function musStep(i, t) {
    if (!music) return;
    var bus = music.bus;
    var c = PAT[i];
    if (c === "O") boom(t, bus, 96, 32, 0.7, 0.5);
    else if (c === "x") boom(t, bus, 124, 46, 0.32, 0.3);
    else if (c === "t") clack(t, bus, 1500, 7, 0.09, 0.03, 1.3);

    // Once a phrase, a breathy shakuhachi-ish note drifts across the top.
    if (i === 8) {
      var o = osc("triangle", 220, t);
      var lp = filt("lowpass", 1500, 2);
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.09, t + 0.5);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.2);
      chain(o, lp, g, bus);
      o.start(t);
      o.stop(t + 2.3);

      var br = noise(t, 0.9); // the air around the note
      var bbp = filt("bandpass", 900, 1.2);
      var bg = env(gain(), t, 0.035, 0.4, 2.0);
      chain(br, bbp, bg, bus);
      br.stop(t + 2.1);
    }
  }

  /* Lookahead scheduler: write everything that falls inside the next 650ms and
     leave the clock to the audio thread. Resyncs if the tab was throttled. */
  function musSchedule() {
    if (!ctx || !music) return;
    var now = ctx.currentTime;
    if (music.nextTime < now) music.nextTime = now + 0.05;
    var until = now + LOOKAHEAD;
    var guard = 0;
    while (music.nextTime < until && guard++ < 64) {
      try {
        musStep(music.step, music.nextTime);
      } catch (e) {}
      music.step = (music.step + 1) % PHRASE;
      music.nextTime += STEP;
    }
  }

  function buildMusic() {
    var t = ctx.currentTime;
    var sources = [];

    var bus = ctx.createGain();
    bus.gain.setValueAtTime(0.0001, t);
    bus.gain.linearRampToValueAtTime(MUSIC_VOL, t + 1.6); // creeps in
    bus.connect(master);

    // --- drone: low sines under a slowly breathing lowpass -----------------
    var lp = filt("lowpass", 190, 1.4);
    lp.connect(bus);

    var lfo = osc("sine", 0.045, t); // ~22s cycle
    var lfoAmt = gain(70);
    chain(lfo, lfoAmt, lp.frequency);
    lfo.start(t);
    sources.push(lfo);

    var tones = [
      { f: 36.71, type: "sine", det: 0, v: 0.55 }, // D1
      { f: 36.71, type: "sine", det: -7, v: 0.45 },
      { f: 55.0, type: "triangle", det: 5, v: 0.2 }, // A1, the open fifth
    ];
    for (var i = 0; i < tones.length; i++) {
      var o = osc(tones[i].type, tones[i].f, t);
      o.detune.value = tones[i].det;
      var og = gain(tones[i].v);
      chain(o, og, lp);
      o.start(t);
      sources.push(o);
    }

    // --- air bed: looping dark noise, barely there -------------------------
    var air = ctx.createBufferSource();
    air.buffer = getNoise();
    air.loop = true;
    air.playbackRate.value = 0.6;
    var alp = filt("lowpass", 420, 0.8);
    var ag = gain(0.05);
    chain(air, alp, ag, bus);
    air.start(t);
    sources.push(air);

    var swell = osc("sine", 0.029, t); // ~34s, so it never lines up with the LFO
    var swellAmt = gain(0.025);
    chain(swell, swellAmt, ag.gain);
    swell.start(t);
    sources.push(swell);

    music = { bus: bus, sources: sources, timer: null, nextTime: t + 0.12, step: 0 };
    musSchedule(); // prime the first bar before the timer's first tick
    if (typeof setInterval === "function") {
      music.timer = setInterval(musSchedule, TICK_MS);
    }
  }

  function ensureMusic() {
    if (!ctx || muted || !musicWanted || music) return;
    try {
      buildMusic();
    } catch (e) {
      killMusic(0);
    }
  }

  function killMusic(fade) {
    if (!music) return;
    var m = music;
    music = null; // drop the reference first so a restart builds fresh
    try {
      if (m.timer !== null && typeof clearInterval === "function") clearInterval(m.timer);
    } catch (e) {}
    if (!ctx) return;
    try {
      var t = ctx.currentTime;
      var f = fade === undefined ? 0.5 : fade;
      m.bus.gain.cancelScheduledValues(t);
      m.bus.gain.setValueAtTime(m.bus.gain.value, t);
      m.bus.gain.linearRampToValueAtTime(0.0001, t + f);
      for (var i = 0; i < m.sources.length; i++) {
        try {
          m.sources[i].stop(t + f + 0.05);
        } catch (e) {}
      }
    } catch (e) {}
  }

  // =========================================================================
  // Public API
  // =========================================================================
  var Sound = {
    // Safe anytime. Must NOT create an AudioContext — only re-reads mute state.
    init: function () {
      muted = readMuted();
    },

    // Create/resume the context. Call from the first real gesture. Idempotent:
    // the context is only ever built once.
    unlock: function () {
      if (!AC) return; // no WebAudio => permanent no-op
      try {
        if (!ctx) {
          ctx = new AC();
          buildGraph();
        }
        safeResume();
        ensureMusic(); // no-op unless music was asked for
      } catch (e) {
        ctx = null; // degrade cleanly if anything blew up
        master = null;
        comp = null;
        roomIn = null;
        music = null;
      }
    },

    setMuted: function (m) {
      muted = !!m;
      try {
        localStorage.setItem(STORE_KEY, muted ? "1" : "0");
      } catch (e) {}
      if (!ctx || !master) return;
      try {
        var t = ctx.currentTime;
        master.gain.cancelScheduledValues(t);
        master.gain.setValueAtTime(master.gain.value, t);
        master.gain.linearRampToValueAtTime(muted ? 0 : MASTER_VOL, t + 0.06);
      } catch (e) {}
      if (muted) killMusic(0.1);
      else {
        safeResume();
        ensureMusic();
      }
    },

    isMuted: function () {
      return muted;
    },

    // opts is optional and may carry {vol:0..1, pan:-1..1}.
    play: function (name, opts) {
      if (muted || !ctx) return; // silent and node-free while muted/locked
      var fn = VOICES[name];
      if (!fn) return;
      safeResume();
      try {
        fn(ctx.currentTime + 0.005, voiceOut(opts));
      } catch (e) {}
    },

    startMusic: function () {
      musicWanted = true;
      ensureMusic(); // no-op if muted or still locked; picked up later
    },

    stopMusic: function () {
      musicWanted = false;
      killMusic(0.5);
    },
  };

  INK.Sound = Sound;
})();
