/* NEON DRIFT — audio.js
 * Self-contained WebAudio sound engine. 100% synth-generated, zero asset files,
 * no network. Muted by DEFAULT (the player is on a phone call).
 * Attaches to window.NEON.Sound. Depends on nothing; fails safe everywhere.
 *
 * Design notes:
 *  - No AudioContext is created until unlock() runs from a real user gesture.
 *  - Everything routes: <voice> -> master(gain) -> compressor(limiter) -> speakers.
 *  - While muted, play()/music create no nodes at all (cheap + silent), and the
 *    master gain is pinned to 0 as a belt-and-suspenders for any ringing tails.
 */
(function () {
  "use strict";
  var NEON = (window.NEON = window.NEON || {});

  // --- constants ------------------------------------------------------------
  var AC = window.AudioContext || window.webkitAudioContext || null;
  var MASTER_VOL = 0.5;   // headroom so several overlapping SFX don't clip
  var MUSIC_VOL = 0.5;    // note peaks are already low; this stays under SFX
  var STORE_KEY = "neon.muted";

  // --- state (all private; only NEON.Sound is exported) ---------------------
  var ctx = null;         // AudioContext, created lazily in unlock()
  var master = null;      // GainNode — the single mute/volume choke point
  var comp = null;        // DynamicsCompressor — gentle master limiter
  var musicGain = null;   // GainNode — background music sits under master
  var noiseBuf = null;    // cached white-noise buffer for the crash hit
  var muted = readMuted();// default true when never set

  // background-music scheduler state
  var musicWanted = false;
  var musicTimer = null;
  var mStep = 0;
  var mNext = 0;
  var STEP_DUR = 0.30;    // eighth-note length — slow, chill synthwave
  // classic i-VI-III-VII in A minor; each entry = arp tones + a bass root
  var CHORDS = [
    { arp: [220.00, 261.63, 329.63], bass: 110.00 }, // Am
    { arp: [174.61, 220.00, 261.63], bass: 87.31 },  // F
    { arp: [261.63, 329.63, 392.00], bass: 130.81 }, // C
    { arp: [196.00, 246.94, 293.66], bass: 98.00 },  // G
  ];
  var ARP_PATTERN = [0, 1, 2, 1, 0, 1, 2, 1];        // up/down over 8 steps

  // --- tiny helpers ---------------------------------------------------------
  function readMuted() {
    try {
      var v = localStorage.getItem(STORE_KEY);
      if (v === null || v === undefined) return true; // unset => muted
      return v === "1" || v === "true";
    } catch (e) {
      return true;
    }
  }

  function safeResume() {
    if (!ctx) return;
    try {
      if (ctx.state === "suspended") {
        var p = ctx.resume();
        if (p && p.catch) p.catch(function () {});
      }
    } catch (e) {}
  }

  function getNoise() {
    if (noiseBuf) return noiseBuf;
    var len = Math.floor(ctx.sampleRate * 0.5);
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = noiseBuf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return noiseBuf;
  }

  // Build the persistent output graph once, right after the context exists.
  function buildGraph() {
    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER_VOL;

    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 24;
    comp.ratio.value = 12;
    comp.attack.value = 0.003;
    comp.release.value = 0.25;

    master.connect(comp);
    comp.connect(ctx.destination);

    musicGain = ctx.createGain();
    musicGain.gain.value = MUSIC_VOL;
    musicGain.connect(master);
  }

  // --- SFX voices (each takes an absolute start time t) ---------------------
  // graze: quick bright zip — frequent, so keep it very short & low-gain.
  function sfxGraze(t) {
    var o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(1300, t);
    o.frequency.exponentialRampToValueAtTime(2200, t + 0.05);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.10, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + 0.08);
  }

  // overdrive: rising saw stack through an opening low-pass — a power-up sweep.
  function sfxOverdrive(t) {
    var dur = 0.5;
    var filt = ctx.createBiquadFilter();
    filt.type = "lowpass";
    filt.frequency.setValueAtTime(500, t);
    filt.frequency.exponentialRampToValueAtTime(5000, t + dur);
    filt.Q.value = 6;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.28, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    filt.connect(g); g.connect(master);
    [1, 1.5, 2].forEach(function (m) {
      var o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.setValueAtTime(180 * m, t);
      o.frequency.exponentialRampToValueAtTime(720 * m, t + dur);
      o.connect(filt);
      o.start(t); o.stop(t + dur + 0.02);
    });
  }

  // shield: soft high shimmer — staggered sine partials, gentle attack.
  function sfxShield(t) {
    var dur = 0.6;
    var bus = ctx.createGain();
    bus.gain.setValueAtTime(0.0001, t);
    bus.gain.exponentialRampToValueAtTime(0.14, t + 0.08);
    bus.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    bus.connect(master);
    [880, 1320, 1760].forEach(function (f, i) {
      var st = t + i * 0.05;
      var o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.setValueAtTime(f, st);
      o.detune.setValueAtTime(i * 5, st); // faint beating = shimmer
      var og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, st);
      og.gain.exponentialRampToValueAtTime(1.0, st + 0.06);
      og.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(og); og.connect(bus);
      o.start(st); o.stop(t + dur + 0.02);
    });
  }

  // crash: short noisy descending hit + low thump — the game-over impact.
  function sfxCrash(t) {
    var dur = 0.45;
    // noise burst through a downward-sweeping low-pass
    var src = ctx.createBufferSource();
    src.buffer = getNoise();
    var nf = ctx.createBiquadFilter();
    nf.type = "lowpass";
    nf.frequency.setValueAtTime(3200, t);
    nf.frequency.exponentialRampToValueAtTime(300, t + dur);
    var ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.exponentialRampToValueAtTime(0.35, t + 0.01);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(nf); nf.connect(ng); ng.connect(master);
    src.start(t); src.stop(t + dur + 0.02);
    // low sine thump falling away
    var o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(200, t);
    o.frequency.exponentialRampToValueAtTime(50, t + dur);
    var og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(0.40, t + 0.01);
    og.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(og); og.connect(master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  // start: confident ascending chime (A - E - A).
  function sfxStart(t) {
    [440, 660, 880].forEach(function (f, i) {
      var st = t + i * 0.07;
      var o = ctx.createOscillator();
      o.type = "triangle";
      o.frequency.setValueAtTime(f, st);
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, st);
      g.gain.exponentialRampToValueAtTime(0.22, st + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, st + 0.22);
      o.connect(g); g.connect(master);
      o.start(st); o.stop(st + 0.24);
    });
  }

  // ui: tiny percussive click.
  function sfxUi(t) {
    var o = ctx.createOscillator();
    o.type = "square";
    o.frequency.setValueAtTime(660, t);
    o.frequency.exponentialRampToValueAtTime(880, t + 0.02);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.08, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + 0.05);
  }

  // newbest: triumphant little arpeggio (C - E - G) with a high octave sparkle.
  function sfxNewbest(t) {
    var notes = [523.25, 659.25, 783.99];
    notes.forEach(function (f, i) {
      var st = t + i * 0.10;
      var last = i === notes.length - 1;
      var filt = ctx.createBiquadFilter();
      filt.type = "lowpass";
      filt.frequency.value = 3500;
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, st);
      g.gain.exponentialRampToValueAtTime(0.20, st + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, st + (last ? 0.5 : 0.22));
      filt.connect(g); g.connect(master);
      var o = ctx.createOscillator();
      o.type = "triangle";
      o.frequency.setValueAtTime(f, st);
      o.connect(filt);
      o.start(st); o.stop(st + 0.6);
      var o2 = ctx.createOscillator();
      o2.type = "sawtooth";
      o2.frequency.setValueAtTime(f, st);
      o2.detune.value = 6;
      var o2g = ctx.createGain();
      o2g.gain.value = 0.4;
      o2.connect(o2g); o2g.connect(filt);
      o2.start(st); o2.stop(st + 0.6);
    });
    // sparkle: an octave above the final note, a touch later
    var sp = ctx.createOscillator();
    var spt = t + 0.30;
    sp.type = "triangle";
    sp.frequency.setValueAtTime(1567.98, spt);
    var spg = ctx.createGain();
    spg.gain.setValueAtTime(0.0001, spt);
    spg.gain.exponentialRampToValueAtTime(0.14, spt + 0.01);
    spg.gain.exponentialRampToValueAtTime(0.0001, spt + 0.45);
    sp.connect(spg); spg.connect(master);
    sp.start(spt); sp.stop(spt + 0.5);
  }

  var VOICES = {
    graze: sfxGraze,
    overdrive: sfxOverdrive,
    shield: sfxShield,
    crash: sfxCrash,
    start: sfxStart,
    ui: sfxUi,
    newbest: sfxNewbest,
  };

  // --- background music -----------------------------------------------------
  // short triangle pluck for the arpeggio
  function musicPluck(f, t) {
    var o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(f, t);
    var filt = ctx.createBiquadFilter();
    filt.type = "lowpass";
    filt.frequency.value = 1800;
    filt.Q.value = 2;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.10, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(filt); filt.connect(g); g.connect(musicGain);
    o.start(t); o.stop(t + 0.4);
  }

  // slow low pad that swells across a bar — two detuned saws under a low-pass
  function musicPad(f, t, dur) {
    var filt = ctx.createBiquadFilter();
    filt.type = "lowpass";
    filt.frequency.value = 700;
    filt.Q.value = 1;
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.08, t + 0.4);
    g.gain.setValueAtTime(0.08, t + dur - 0.5);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    filt.connect(g); g.connect(musicGain);
    [-6, 6].forEach(function (d) {
      var o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.setValueAtTime(f, t);
      o.detune.setValueAtTime(d, t);
      o.connect(filt);
      o.start(t); o.stop(t + dur + 0.05);
    });
  }

  // lookahead scheduler: fill the next ~0.2s of notes on the audio clock
  function musicTick() {
    if (!ctx || muted || !musicWanted) return;
    var ahead = ctx.currentTime + 0.2;
    while (mNext < ahead) {
      var bar = Math.floor(mStep / 8) % CHORDS.length;
      var pos = mStep % 8;
      var chord = CHORDS[bar];
      musicPluck(chord.arp[ARP_PATTERN[pos]], mNext);
      if (pos === 0) musicPad(chord.bass, mNext, STEP_DUR * 8);
      mNext += STEP_DUR;
      mStep++;
    }
  }

  function ensureMusic() {
    if (!ctx || muted || !musicWanted || musicTimer) return;
    try {
      musicGain.gain.cancelScheduledValues(ctx.currentTime);
      musicGain.gain.setValueAtTime(MUSIC_VOL, ctx.currentTime);
    } catch (e) {}
    mStep = 0;
    mNext = ctx.currentTime + 0.1;
    musicTick();
    musicTimer = setInterval(musicTick, 60);
  }

  function killMusic(fade) {
    if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
    if (musicGain && ctx) {
      try {
        var tt = ctx.currentTime;
        musicGain.gain.cancelScheduledValues(tt);
        musicGain.gain.setValueAtTime(musicGain.gain.value, tt);
        musicGain.gain.linearRampToValueAtTime(0.0001, tt + (fade || 0.12));
      } catch (e) {}
    }
  }

  // --- public API -----------------------------------------------------------
  var Sound = {
    // Safe anytime. Must NOT create an AudioContext — only re-reads mute state.
    init: function () {
      muted = readMuted();
    },

    // Create/resume the context. Call from the first real gesture. Idempotent.
    unlock: function () {
      if (!AC) return; // no WebAudio => stay a no-op
      try {
        if (!ctx) {
          ctx = new AC();
          buildGraph();
        }
        safeResume();
        if (musicWanted) ensureMusic();
      } catch (e) {
        ctx = null; // degrade cleanly if anything went wrong
      }
    },

    setMuted: function (m) {
      muted = !!m;
      try { localStorage.setItem(STORE_KEY, muted ? "1" : "0"); } catch (e) {}
      if (!ctx) return;
      try {
        var tt = ctx.currentTime;
        master.gain.cancelScheduledValues(tt);
        master.gain.setValueAtTime(master.gain.value, tt);
        master.gain.linearRampToValueAtTime(muted ? 0 : MASTER_VOL, tt + 0.05);
      } catch (e) {}
      if (muted) killMusic(0.05);
      else { safeResume(); ensureMusic(); }
    },

    isMuted: function () {
      return muted;
    },

    play: function (name) {
      if (muted || !ctx) return;      // silent + cheap while muted / locked
      var fn = VOICES[name];
      if (!fn) return;
      safeResume();
      try { fn(ctx.currentTime + 0.005); } catch (e) {}
    },

    startMusic: function () {
      musicWanted = true;
      ensureMusic(); // no-op if muted or not yet unlocked; resumes later
    },

    stopMusic: function () {
      musicWanted = false;
      killMusic(0.2);
    },
  };

  NEON.Sound = Sound;
})();
