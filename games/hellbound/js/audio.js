/* HELLBOUND — audio.js
 * Self-contained WebAudio sound engine. 100% synth-generated: zero asset files,
 * zero network, no external libraries. Attaches to window.HELL.Sound and
 * depends on nothing. Fails safe everywhere — if WebAudio is missing the whole
 * module quietly degrades to no-ops.
 *
 * Palette notes: this is a shotgun-and-demons game, so the voices are built out
 * of saturated noise, collapsing low-pass sweeps and detuned saw growls rather
 * than clean chiptune tones. Everything is heavy, short and dry.
 *
 * Design notes:
 *  - No AudioContext exists until unlock() runs from a real user gesture.
 *  - Routing is: <voice> -> [panner] -> master(gain) -> compressor -> speakers.
 *    The compressor is a limiter so four overlapping shotgun blasts don't clip.
 *  - Sound is ON by default (this is a desktop shooter — the audio *is* the
 *    feedback). The mute flag lives under 'arcade.muted', shared arcade-wide.
 *  - While muted, play() and the ambience create no nodes at all, and the
 *    master gain is pinned to 0 as a belt-and-braces for any ringing tails.
 */
(function () {
  "use strict";
  var HELL = (window.HELL = window.HELL || {});

  // --- constants ------------------------------------------------------------
  var AC = window.AudioContext || window.webkitAudioContext || null;
  var MASTER_VOL = 0.5; // headroom for overlapping blasts
  var AMB_VOL = 0.34; // ambience sits well under the SFX
  var STORE_KEY = "arcade.muted"; // shared across the whole arcade site
  var NOISE_SECS = 2.0; // one cached buffer serves every noisy voice

  // --- state (all private; only HELL.Sound is exported) ---------------------
  var ctx = null; // AudioContext, created lazily in unlock()
  var master = null; // GainNode — the single mute/volume choke point
  var comp = null; // DynamicsCompressor — master limiter
  var noiseBuf = null; // cached white-noise buffer
  var curves = {}; // cached WaveShaper curves, keyed by drive amount
  var muted = readMuted(); // default false when never set

  // ambience state
  var ambWanted = false;
  var amb = null; // { gain, sources[] } while running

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

  /* Classic soft-clip curve. Higher k = more grit. Cached per amount so the
     Float32Arrays are built at most once each. */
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
    // Random offset so repeated shots never phase-lock into a pattern. Kept
    // well under the buffer length so even the 1.6s voices never run dry.
    try {
      s.start(t, Math.random() * (NOISE_SECS * 0.15));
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

  /* Per-shot output bus honouring opts {vol, pan}. Returns a node the voice
     writes into; it lands on master, optionally through a stereo panner. */
  function voiceOut(opts) {
    var v = 1;
    var p = 0;
    if (opts) {
      if (typeof opts.vol === "number" && isFinite(opts.vol)) v = clamp(opts.vol, 0, 1);
      if (typeof opts.pan === "number" && isFinite(opts.pan)) p = clamp(opts.pan, -1, 1);
    }
    var g = gain(v);
    if (p !== 0 && ctx.createStereoPanner) {
      try {
        var pan = ctx.createStereoPanner();
        pan.pan.value = p;
        g.connect(pan);
        pan.connect(master);
        return g;
      } catch (e) {}
    }
    g.connect(master);
    return g;
  }

  // Build the persistent output graph once, right after the context exists.
  function buildGraph() {
    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER_VOL;

    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 18;
    comp.ratio.value = 14;
    comp.attack.value = 0.002;
    comp.release.value = 0.22;

    master.connect(comp);
    comp.connect(ctx.destination);
  }

  // =========================================================================
  // SFX voices — each takes an absolute start time `t` and an output node.
  // =========================================================================

  /* shotgun: the star of the show. Four stacked layers —
     1. BLAST: broadband noise through a low-pass that slams shut in ~200ms,
        soft-clipped for the saturated "meat".
     2. CRACK: a narrow band up top so the shot cuts through the mix.
     3. THUMP: a sine dropped two octaves — the chest punch.
     4. TAIL: a dark, slightly delayed noise slap so it isn't bone dry. */
  function sfxShotgun(t, out) {
    var dur = 0.44;

    var blast = noise(t, 0.85); // slowed noise reads darker/bigger
    var blp = filt("lowpass", 7000, 1.1);
    sweep(blp.frequency, 7000, 300, t, 0.2); // the low-pass slamming shut
    var bhp = filt("highpass", 90);
    var bg = ctx.createGain();
    bg.gain.setValueAtTime(0.0001, t);
    bg.gain.exponentialRampToValueAtTime(0.9, t + 0.004); // near-instant
    bg.gain.exponentialRampToValueAtTime(0.09, t + 0.11);
    bg.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    chain(blast, bhp, blp, shaper(20), bg, out);
    blast.stop(t + dur + 0.02);

    var crack = noise(t, 1.0);
    var cbp = filt("bandpass", 1900, 1.0);
    var cg = env(gain(), t, 0.34, 0.002, 0.1);
    chain(crack, cbp, cg, out);
    crack.stop(t + 0.14);

    var thump = osc("sine", 150, t);
    thump.frequency.exponentialRampToValueAtTime(34, t + 0.22);
    var tg = env(gain(), t, 0.85, 0.006, 0.28);
    chain(thump, tg, out);
    thump.start(t);
    thump.stop(t + 0.3);

    var tail = noise(t, 0.7);
    var tlp = filt("lowpass", 900, 0.7);
    var tailg = ctx.createGain();
    tailg.gain.setValueAtTime(0.0001, t);
    tailg.gain.exponentialRampToValueAtTime(0.12, t + 0.05);
    tailg.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    chain(tail, tlp, tailg, out);
    tail.stop(t + 0.45);
  }

  /* pump: mechanical cha-CHAK. Two dry noise clicks through a metallic
     bandpass, the second lower and a touch heavier (the shell seating). */
  function sfxPump(t, out) {
    var clicks = [
      { at: 0.0, f: 2400, v: 0.2, d: 0.045 },
      { at: 0.1, f: 1500, v: 0.26, d: 0.06 },
    ];
    for (var i = 0; i < clicks.length; i++) {
      var c = clicks[i];
      var st = t + c.at;
      var n = noise(st, 1.2);
      var bp = filt("bandpass", c.f, 3.2);
      var hp = filt("highpass", 600);
      var g = env(gain(), st, c.v, 0.002, c.d);
      chain(n, hp, bp, g, out);
      n.stop(st + c.d + 0.02);
      // faint metal ring on the tail of each click
      var r = osc("square", c.f * 0.62, st);
      var rg = env(gain(), st, 0.045, 0.003, c.d * 0.8);
      chain(r, rg, out);
      r.start(st);
      r.stop(st + c.d);
    }
  }

  /* empty: dry impotent click — filtered noise tick plus a tiny woody blip. */
  function sfxEmpty(t, out) {
    var n = noise(t, 1.5);
    var hp = filt("highpass", 1800);
    var g = env(gain(), t, 0.16, 0.001, 0.03);
    chain(n, hp, g, out);
    n.stop(t + 0.05);

    var o = osc("square", 420, t);
    o.frequency.exponentialRampToValueAtTime(240, t + 0.03);
    var og = env(gain(), t, 0.07, 0.002, 0.04);
    chain(o, og, out);
    o.start(t);
    o.stop(t + 0.06);
  }

  /* imp_sight: guttural rising growl. Detuned saws, heavily saturated, choked
     by a low-pass, with a fast amplitude tremolo doing the "throat" flutter. */
  function sfxImpSight(t, out) {
    var dur = 0.62;
    var lp = filt("lowpass", 480, 5);
    sweep(lp.frequency, 480, 1400, t, dur * 0.8);
    var trem = gain(0.62); // base level; the LFO rides on top
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.4, t + 0.1);
    g.gain.setValueAtTime(0.4, t + dur * 0.6);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    chain(lp, shaper(30), trem, g, out);

    var lfo = osc("sine", 26, t);
    lfo.frequency.linearRampToValueAtTime(38, t + dur);
    var lfoAmt = gain(0.36);
    chain(lfo, lfoAmt, trem.gain);
    lfo.start(t);
    lfo.stop(t + dur + 0.02);

    var tones = [
      { f: 58, to: 132, det: 0 },
      { f: 58, to: 132, det: -14 },
      { f: 87, to: 198, det: 9 },
    ];
    for (var i = 0; i < tones.length; i++) {
      var o = osc("sawtooth", tones[i].f, t);
      o.detune.value = tones[i].det;
      o.frequency.exponentialRampToValueAtTime(tones[i].to, t + dur * 0.85);
      var og = gain(i === 2 ? 0.35 : 0.6);
      chain(o, og, lp);
      o.start(t);
      o.stop(t + dur + 0.02);
    }
  }

  /* imp_attack: fireball launch. A hissing whoosh (band-passed noise swept up
     then away) riding a saw that pitches up hard — air being displaced. */
  function sfxImpAttack(t, out) {
    var dur = 0.42;

    var n = noise(t, 1.0);
    var bp = filt("bandpass", 380, 1.6);
    sweep(bp.frequency, 380, 3200, t, 0.17); // whoosh opening up...
    bp.frequency.exponentialRampToValueAtTime(700, t + dur); // ...then away
    var ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.exponentialRampToValueAtTime(0.4, t + 0.06);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    chain(n, bp, ng, out);
    n.stop(t + dur + 0.02);

    var o = osc("sawtooth", 190, t);
    o.frequency.exponentialRampToValueAtTime(880, t + 0.2);
    var lp = filt("lowpass", 2600, 2);
    var og = env(gain(), t, 0.2, 0.02, dur * 0.8);
    chain(o, lp, shaper(12), og, out);
    o.start(t);
    o.stop(t + dur);
  }

  /* imp_death: descending shriek collapsing into a gurgle. The shriek is a
     saturated saw falling two-and-a-half octaves; the gurgle is a slow
     tremolo on a dark noise bed underneath. */
  function sfxImpDeath(t, out) {
    var dur = 0.95;

    var o = osc("sawtooth", 430, t);
    o.frequency.exponentialRampToValueAtTime(62, t + dur);
    var o2 = osc("sawtooth", 436, t);
    o2.detune.value = -18;
    o2.frequency.exponentialRampToValueAtTime(58, t + dur);
    var lp = filt("lowpass", 2400, 3);
    sweep(lp.frequency, 2400, 400, t, dur);
    var trem = gain(0.7);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.34, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    chain(lp, shaper(24), trem, g, out);
    chain(o, lp);
    chain(o2, lp);
    o.start(t);
    o.stop(t + dur + 0.02);
    o2.start(t);
    o2.stop(t + dur + 0.02);

    var lfo = osc("sine", 9, t); // gurgle
    lfo.frequency.linearRampToValueAtTime(22, t + dur);
    var lfoAmt = gain(0.4);
    chain(lfo, lfoAmt, trem.gain);
    lfo.start(t);
    lfo.stop(t + dur + 0.02);

    var n = noise(t, 0.9); // wet rasp
    var nlp = filt("lowpass", 1600, 1);
    sweep(nlp.frequency, 1600, 240, t, dur);
    var ng = env(gain(), t, 0.13, 0.04, dur);
    chain(n, nlp, ng, out);
    n.stop(t + dur + 0.02);
  }

  /* imp_hurt: short pained bark — a downward saw stab with grit. */
  function sfxImpHurt(t, out) {
    var dur = 0.17;
    var o = osc("sawtooth", 260, t);
    o.frequency.exponentialRampToValueAtTime(110, t + dur);
    var lp = filt("lowpass", 1200, 4);
    var g = env(gain(), t, 0.3, 0.006, dur);
    chain(o, lp, shaper(26), g, out);
    o.start(t);
    o.stop(t + dur + 0.02);

    var n = noise(t, 1.0);
    var bp = filt("bandpass", 900, 1.4);
    var ng = env(gain(), t, 0.12, 0.004, dur * 0.7);
    chain(n, bp, ng, out);
    n.stop(t + dur);
  }

  /* fireball_hit: small fiery splat — a short crackly burst plus a soft low
     thud. Deliberately smaller and wetter than the shotgun. */
  function sfxFireballHit(t, out) {
    var dur = 0.28;

    var n = noise(t, 1.1);
    var lp = filt("lowpass", 3400, 1);
    sweep(lp.frequency, 3400, 420, t, dur);
    var ng = env(gain(), t, 0.42, 0.003, dur);
    chain(n, lp, shaper(14), ng, out);
    n.stop(t + dur + 0.02);

    var o = osc("sine", 110, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.18);
    var og = env(gain(), t, 0.4, 0.005, 0.22);
    chain(o, og, out);
    o.start(t);
    o.stop(t + 0.24);

    // sizzle tail so it reads as fire, not a rock
    var s = noise(t + 0.02, 1.6);
    var shp = filt("highpass", 2600);
    var sg = env(gain(), t + 0.02, 0.09, 0.02, 0.22);
    chain(s, shp, sg, out);
    s.stop(t + 0.3);
  }

  /* player_hurt: human "oof". Two parallel band-passes park formants around
     an "uh" vowel so it reads as a throat, not a demon. Little distortion. */
  function sfxPlayerHurt(t, out) {
    var dur = 0.24;
    var src = osc("sawtooth", 165, t);
    src.frequency.exponentialRampToValueAtTime(96, t + dur);
    var g = env(gain(), t, 0.34, 0.012, dur);
    g.connect(out);

    var f1 = filt("bandpass", 640, 6); // first formant
    var f2 = filt("bandpass", 1120, 8); // second formant
    var f2g = gain(0.45);
    chain(src, f1, g);
    chain(src, f2, f2g, g);
    src.start(t);
    src.stop(t + dur + 0.02);

    var br = noise(t, 1.0); // breath
    var blp = filt("lowpass", 1400);
    var bg = env(gain(), t, 0.07, 0.01, dur * 0.8);
    chain(br, blp, bg, out);
    br.stop(t + dur);
  }

  /* player_death: long agonised descent — the same vowel rig as player_hurt
     but dragged down over 1.6s with vibrato, ending in a body-drop thud. */
  function sfxPlayerDeath(t, out) {
    var dur = 1.6;
    var src = osc("sawtooth", 240, t);
    src.frequency.exponentialRampToValueAtTime(52, t + dur);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.36, t + 0.05);
    g.gain.setValueAtTime(0.36, t + dur * 0.45);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(out);

    var f1 = filt("bandpass", 560, 5); // formants sagging as the voice fails
    sweep(f1.frequency, 560, 300, t, dur);
    var f2 = filt("bandpass", 1050, 7);
    sweep(f2.frequency, 1050, 520, t, dur);
    var f2g = gain(0.4);
    chain(src, f1, shaper(10), g);
    chain(src, f2, f2g, g);
    src.start(t);
    src.stop(t + dur + 0.05);

    var vib = osc("sine", 5.5, t); // wavering, failing breath
    vib.frequency.linearRampToValueAtTime(11, t + dur);
    var vibAmt = gain(14);
    chain(vib, vibAmt, src.frequency);
    vib.start(t);
    vib.stop(t + dur + 0.05);

    var rasp = noise(t, 0.8);
    var rlp = filt("lowpass", 1200, 1);
    sweep(rlp.frequency, 1200, 200, t, dur);
    var rg = env(gain(), t, 0.11, 0.1, dur);
    chain(rasp, rlp, rg, out);
    rasp.stop(t + dur + 0.05);

    var thud = osc("sine", 90, t + dur * 0.78); // hitting the floor
    var tt = t + dur * 0.78;
    thud.frequency.exponentialRampToValueAtTime(36, tt + 0.2);
    var tg = env(gain(), tt, 0.4, 0.008, 0.28);
    chain(thud, tg, out);
    thud.start(tt);
    thud.stop(tt + 0.32);
  }

  /* pickup: the one genuinely bright sound in the whole game — two clean
     ascending triangle blips with a sine sparkle on top. */
  function sfxPickup(t, out) {
    var notes = [880, 1318.51];
    for (var i = 0; i < notes.length; i++) {
      var st = t + i * 0.055;
      var o = osc("triangle", notes[i], st);
      var g = env(gain(), st, 0.24, 0.005, 0.16);
      chain(o, g, out);
      o.start(st);
      o.stop(st + 0.2);
    }
    var sp = osc("sine", 1760, t + 0.1);
    var spg = env(gain(), t + 0.1, 0.11, 0.006, 0.24);
    chain(sp, spg, out);
    sp.start(t + 0.1);
    sp.stop(t + 0.36);
  }

  /* wave_start: ominous low horn. A saw stack a fifth apart, swelling through
     a slowly opening low-pass, over a sub drone. Announces the dread. */
  function sfxWaveStart(t, out) {
    var dur = 1.5;
    var lp = filt("lowpass", 180, 4);
    sweep(lp.frequency, 180, 1100, t, dur * 0.55); // the horn opening up...
    lp.frequency.exponentialRampToValueAtTime(260, t + dur); // ...and closing
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.36, t + 0.3);
    g.gain.setValueAtTime(0.36, t + dur * 0.65);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    chain(lp, shaper(16), g, out);

    var tones = [
      { f: 55, det: 0, v: 0.6 }, // A1
      { f: 55, det: -12, v: 0.6 },
      { f: 82.41, det: 7, v: 0.4 }, // E2 — the horn's fifth
    ];
    for (var i = 0; i < tones.length; i++) {
      var o = osc("sawtooth", tones[i].f, t);
      o.detune.value = tones[i].det;
      var og = gain(tones[i].v);
      chain(o, og, lp);
      o.start(t);
      o.stop(t + dur + 0.05);
    }

    var sub = osc("sine", 36.71, t); // felt more than heard
    var sg = env(gain(), t, 0.3, 0.4, dur);
    chain(sub, sg, out);
    sub.start(t);
    sub.stop(t + dur + 0.05);

    var rum = noise(t, 0.5);
    var rlp = filt("lowpass", 120, 1);
    var rg = env(gain(), t, 0.16, 0.35, dur);
    chain(rum, rlp, rg, out);
    rum.stop(t + dur + 0.05);
  }

  /* wave_clear: short triumphant motif — a rising minor-flavoured three-note
     figure, saw+square through mild drive so it stays in the metal register. */
  function sfxWaveClear(t, out) {
    var notes = [
      { f: 174.61, at: 0.0, d: 0.2 }, // F3
      { f: 233.08, at: 0.12, d: 0.2 }, // Bb3
      { f: 349.23, at: 0.24, d: 0.55 }, // F4, held
    ];
    for (var i = 0; i < notes.length; i++) {
      var n = notes[i];
      var st = t + n.at;
      var lp = filt("lowpass", 2600, 2);
      var g = env(gain(), st, 0.3, 0.008, n.d);
      chain(lp, shaper(8), g, out);

      var o = osc("sawtooth", n.f, st);
      chain(o, lp);
      o.start(st);
      o.stop(st + n.d + 0.02);

      var o2 = osc("square", n.f * 2, st); // octave sparkle
      var o2g = gain(0.22);
      chain(o2, o2g, lp);
      o2.start(st);
      o2.stop(st + n.d + 0.02);
    }
  }

  /* ui: small dry menu click. */
  function sfxUi(t, out) {
    var o = osc("square", 540, t);
    o.frequency.exponentialRampToValueAtTime(760, t + 0.02);
    var g = env(gain(), t, 0.09, 0.003, 0.04);
    chain(o, g, out);
    o.start(t);
    o.stop(t + 0.06);

    var n = noise(t, 1.4);
    var hp = filt("highpass", 3000);
    var ng = env(gain(), t, 0.05, 0.001, 0.02);
    chain(n, hp, ng, out);
    n.stop(t + 0.04);
  }

  var VOICES = {
    shotgun: sfxShotgun,
    pump: sfxPump,
    empty: sfxEmpty,
    imp_sight: sfxImpSight,
    imp_attack: sfxImpAttack,
    imp_death: sfxImpDeath,
    imp_hurt: sfxImpHurt,
    fireball_hit: sfxFireballHit,
    player_hurt: sfxPlayerHurt,
    player_death: sfxPlayerDeath,
    pickup: sfxPickup,
    wave_start: sfxWaveStart,
    wave_clear: sfxWaveClear,
    ui: sfxUi,
  };

  // =========================================================================
  // Ambience — a permanently running drone. Deliberately cheap: 3 oscillators
  // for the drone, 1 looping noise source for the rumble bed, and 3 very slow
  // LFOs. No scheduler, no timers, no per-frame work at all.
  // =========================================================================
  function buildAmbience() {
    var t = ctx.currentTime;
    var sources = [];

    var out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.linearRampToValueAtTime(AMB_VOL, t + 2.5); // creeps in
    out.connect(master);

    // --- drone: detuned saws under a heavy low-pass that breathes ----------
    var lp = filt("lowpass", 135, 3.5);
    lp.connect(out);

    var lfo = osc("sine", 0.055, t); // ~18s cycle
    var lfoAmt = gain(60);
    chain(lfo, lfoAmt, lp.frequency);
    lfo.start(t);
    sources.push(lfo);

    var tones = [
      { f: 36.71, det: 0, v: 0.5 }, // D1
      { f: 36.71, det: -9, v: 0.5 },
      { f: 55.0, det: 6, v: 0.28 }, // fifth above, faint
    ];
    for (var i = 0; i < tones.length; i++) {
      var o = osc("sawtooth", tones[i].f, t);
      o.detune.value = tones[i].det;
      var og = gain(tones[i].v);
      chain(o, og, lp);
      o.start(t);
      sources.push(o);
    }

    // --- rumble bed: looping dark noise whose level is swelled by two slow,
    //     incommensurate LFOs, so distant rumbles arrive irregularly --------
    var rum = ctx.createBufferSource();
    rum.buffer = getNoise();
    rum.loop = true;
    rum.playbackRate.value = 0.55;
    var rlp = filt("lowpass", 95, 1.2);
    // Base level plus two LFO depths; the sum is kept under the base so the
    // gain never swings negative (which would just flip phase, but still).
    var rg = gain(0.22);
    chain(rum, rlp, rg, out);
    rum.start(t);
    sources.push(rum);

    var swellA = osc("sine", 0.037, t); // ~27s
    var swellAAmt = gain(0.12);
    chain(swellA, swellAAmt, rg.gain);
    swellA.start(t);
    sources.push(swellA);

    var swellB = osc("sine", 0.011, t); // ~91s — beats against A, so the
    var swellBAmt = gain(0.08); // rumbles arrive on no discernible cycle
    chain(swellB, swellBAmt, rg.gain);
    swellB.start(t);
    sources.push(swellB);

    amb = { gain: out, sources: sources };
  }

  function ensureAmbience() {
    if (!ctx || muted || !ambWanted || amb) return;
    try {
      buildAmbience();
    } catch (e) {
      amb = null;
    }
  }

  function killAmbience(fade) {
    if (!amb) return;
    var a = amb;
    amb = null; // drop the reference first so a restart builds fresh
    try {
      var t = ctx.currentTime;
      var f = fade === undefined ? 0.6 : fade;
      a.gain.gain.cancelScheduledValues(t);
      a.gain.gain.setValueAtTime(a.gain.gain.value, t);
      a.gain.gain.linearRampToValueAtTime(0.0001, t + f);
      for (var i = 0; i < a.sources.length; i++) {
        try {
          a.sources[i].stop(t + f + 0.05);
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

    // Create/resume the context. Call from the first real gesture. Idempotent.
    unlock: function () {
      if (!AC) return; // no WebAudio => permanent no-op
      try {
        if (!ctx) {
          ctx = new AC();
          buildGraph();
        }
        safeResume();
        ensureAmbience(); // no-op unless ambience was asked for
      } catch (e) {
        ctx = null; // degrade cleanly if anything blew up
        master = null;
        comp = null;
        amb = null;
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
      if (muted) killAmbience(0.1);
      else {
        safeResume();
        ensureAmbience();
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

    startAmbience: function () {
      ambWanted = true;
      ensureAmbience(); // no-op if muted or still locked; picked up later
    },

    stopAmbience: function () {
      ambWanted = false;
      killAmbience(0.6);
    },
  };

  HELL.Sound = Sound;
})();
