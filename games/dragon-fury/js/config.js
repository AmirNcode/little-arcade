/* DRAGON FURY — config.js
 * Palette, match rules, frame data and the four fighters. Everything that
 * defines how the game *feels* lives here, so balance is one file.
 *
 * Frame data is in 60ths of a second (the sim runs at a fixed 60Hz), the way
 * a real fighting game is authored: startup -> active -> recovery.
 * Boxes are in fighter-local space: ox is forward from the fighter's origin
 * (between the feet), oy is UP from the floor. Facing flips ox automatically.
 * Attaches to window.INK. Loads first, depends on nothing.
 */
(function () {
  "use strict";
  var INK = (window.INK = window.INK || {});

  /* ------------------------------------------------------------- palette
   * Arcade-cabinet colour, in the 16-bit fighting-game idiom: saturated flat
   * fills, a hard near-black outline on everything, and cel shading in three
   * tones per material (base / highlight / shadow). */
  INK.pal = {
    line: "#150f14", // the outline every sprite is drawn with
    lineSoft: "#2c2230",
    white: "#fdf6e8",
    gold: "#ffc93c",
    goldDeep: "#c8912f",
    red: "#e0392b",
    redDeep: "#8e2318",
    blue: "#2f6ab0",
    blueDeep: "#1d3f70",
    jade: "#3f9d78",
    violet: "#6a4fa0",
    hpFill: "#ffd23f",
    hpMid: "#f08a24",
    hpLow: "#e0392b",
    hpBack: "#3a1d2c",
    meter: "#37b6e8",
    meterFull: "#ffd23f",
    shadow: "rgba(20,12,18,0.34)",
  };

  /* Cel-shading helper: every material is base + highlight + shadow. */
  function mat(base, hi, lo) {
    return { base: base, hi: hi, lo: lo };
  }
  INK.mat = mat;

  // --------------------------------------------------------- match rules
  INK.rules = {
    roundsToWin: 2, // first to two round wins takes the match
    roundSeconds: 60,
    maxHealth: 100,
    maxMeter: 100,
    meterOnHitDealt: 7, // super meter economy
    meterOnHitTaken: 5,
    meterOnBlock: 2,
    meterOnWhiff: 1,
    superCost: 100,
    comboScaling: 0.86, // damage multiplier per extra hit in a combo
    minScaling: 0.35,
    chipMult: 0.18, // blocked specials still chip
    throwRange: 62,
    throwDamage: 14,
    pushboxW: 44,
    koFreeze: 26, // frames of slow-mo on the KO blow
    hitStop: 5, // frames both fighters freeze on a clean hit
    blockStop: 3,
  };

  // ------------------------------------------------------------- physics
  INK.phys = {
    gravity: 0.92,
    groundY: 0, // fighters live at y >= 0 (y is height above the floor)
    stageW: 1120, // logical stage width
    wallPad: 46,
    friction: 0.72,
    pushForce: 0.9,
  };

  /* ------------------------------------------------------------ hurtboxes
   * EVERY box in this file — hurt and hit alike — is centre-anchored:
   * (ox, oy) is the centre, ox forward from the fighter, oy up from the floor.
   * Each fighter scales them by its `size`. */
  INK.hurt = {
    stand: { ox: -2, oy: 84, w: 58, h: 168 },
    crouch: { ox: -2, oy: 54, w: 64, h: 108 },
    air: { ox: -2, oy: 70, w: 56, h: 140 },
  };

  /* ------------------------------------------------------------- moves
   * Every attack shares this shape. `box` is the hitbox live during `active`.
   * cancel: frames from the START of active during which a hit can be
   *         cancelled into a special (that's what makes combos possible).
   */
  function mv(o) {
    return {
      startup: o.startup,
      active: o.active,
      recovery: o.recovery,
      dmg: o.dmg,
      hitstun: o.hitstun,
      blockstun: o.blockstun,
      kb: o.kb == null ? 3 : o.kb,
      lift: o.lift || 0, // upward knockback (launchers)
      box: o.box,
      type: o.type || "high", // high | low | overhead
      chip: !!o.chip,
      cancel: o.cancel || 0,
      knockdown: !!o.knockdown,
      meterGain: o.meterGain == null ? 1 : o.meterGain,
      sfx: o.sfx || "swing",
      shift: o.shift || 0, // forward drift while attacking
    };
  }

  INK.moves = {
    // ---- standing normals
    punch: mv({
      startup: 4, active: 3, recovery: 9, dmg: 7, hitstun: 15, blockstun: 10,
      kb: 2.4, cancel: 8, box: { ox: 34, oy: 108, w: 62, h: 30 }, sfx: "punch",
    }),
    kick: mv({
      startup: 8, active: 4, recovery: 15, dmg: 12, hitstun: 19, blockstun: 12,
      kb: 4.2, cancel: 9, box: { ox: 40, oy: 74, w: 82, h: 34 }, sfx: "kick",
    }),
    // ---- crouching normals
    cpunch: mv({
      startup: 4, active: 3, recovery: 9, dmg: 6, hitstun: 14, blockstun: 9,
      kb: 2.0, cancel: 8, type: "low",
      box: { ox: 32, oy: 46, w: 60, h: 26 }, sfx: "punch",
    }),
    sweep: mv({
      startup: 9, active: 4, recovery: 20, dmg: 11, hitstun: 24, blockstun: 13,
      kb: 5.0, type: "low", knockdown: true,
      box: { ox: 40, oy: 14, w: 92, h: 28 }, sfx: "kick",
    }),
    // ---- air normals
    jpunch: mv({
      startup: 4, active: 6, recovery: 8, dmg: 8, hitstun: 16, blockstun: 10,
      kb: 2.6, type: "overhead",
      box: { ox: 30, oy: 86, w: 62, h: 40 }, sfx: "punch",
    }),
    jkick: mv({
      startup: 6, active: 8, recovery: 10, dmg: 12, hitstun: 18, blockstun: 11,
      kb: 3.4, type: "overhead",
      box: { ox: 36, oy: 62, w: 74, h: 46 }, sfx: "kick",
    }),
    // ---- specials
    // O — the projectile. Slow recovery: throwing one up close is a real risk.
    fireball: mv({
      startup: 11, active: 2, recovery: 26, dmg: 10, hitstun: 18, blockstun: 12,
      kb: 3.2, chip: true, box: null, sfx: "fireball", meterGain: 2,
    }),
    // L — the rushing spin. Closes distance, punishable if blocked.
    spin: mv({
      startup: 9, active: 10, recovery: 24, dmg: 14, hitstun: 20, blockstun: 14,
      kb: 5.5, chip: true, shift: 9.5,
      box: { ox: 26, oy: 52, w: 84, h: 104 }, sfx: "spin", meterGain: 2,
    }),
    // O+L with a full meter — the big one.
    super: mv({
      startup: 8, active: 16, recovery: 30, dmg: 34, hitstun: 30, blockstun: 20,
      kb: 8, lift: 9, chip: true, shift: 7,
      box: { ox: 30, oy: 40, w: 150, h: 150 }, sfx: "super", meterGain: 0,
      knockdown: true,
    }),
  };

  // ---------------------------------------------------------- projectiles
  INK.projectile = {
    speed: 8.4,
    w: 46,
    h: 34,
    oy: 96,
    life: 150,
  };

  /* --------------------------------------------------------------- roster
   * Four silhouettes that read differently at a glance and play differently.
   * `build` drives the procedural brush renderer (proportions + accents).
   */
  INK.fighters = [
    {
      id: "sumi",
      name: "SUMI",
      title: "THE STEADY FIST",
      blurb: "Balanced. Clean fireball, honest reach.",
      accent: "#e0392b",
      walk: 3.5,
      back: 2.9,
      jump: 16.4,
      health: 100,
      dmg: 1.0,
      reach: 1.0,
      size: 1.0,
      build: { head: 20, torso: 62, limb: 8.5, shoulder: 1.0, bulk: 1.0 },
      // white-gi karateka with a red headband
      colors: {
        skin: mat("#e8b07f", "#f8d2ab", "#bd7f52"),
        cloth: mat("#f2efe2", "#ffffff", "#c2bda9"), // gi
        trim: mat("#1a1a24", "#3a3a4c", "#0c0c14"), // black belt
        hair: mat("#4a3020", "#6d4a30", "#2a1a10"),
        boot: null, // barefoot
        glove: null,
      },
      kit: { headband: "#e0392b", sleeves: "short", pants: "long", hands: "bare", horns: false, mask: false, hood: false, scarf: false, hairStyle: "short" },
    },
    {
      id: "tengu",
      name: "TENGU",
      title: "THE QUICK WING",
      blurb: "Fast and slippery. Light hits, fastest fireball.",
      accent: "#3f9d78",
      walk: 4.6,
      back: 3.9,
      jump: 18.6,
      health: 88,
      dmg: 0.84,
      reach: 0.94,
      size: 0.92,
      build: { head: 18, torso: 56, limb: 7.2, shoulder: 0.92, bulk: 0.88 },
      // green shinobi: masked, scarfed, wrapped forearms
      colors: {
        skin: mat("#e5b48c", "#f6d4b2", "#b8815b"),
        cloth: mat("#2e7d5b", "#43a678", "#1a4d37"),
        trim: mat("#ffc93c", "#ffe08a", "#c8912f"),
        hair: mat("#1c1c26", "#3a3a4e", "#0e0e16"),
        boot: mat("#243447", "#3b5068", "#141d29"),
        glove: mat("#e8e2d0", "#ffffff", "#b5ae99"),
      },
      kit: { headband: null, sleeves: "none", pants: "short", hands: "wrap", horns: false, mask: true, hood: false, scarf: "#3f9d78", hairStyle: "spiky" },
    },
    {
      id: "oni",
      name: "ONI",
      title: "THE IRON CLUB",
      blurb: "Slow and enormous. Everything hurts.",
      accent: "#e0392b",
      walk: 2.6,
      back: 2.1,
      jump: 14.2,
      health: 122,
      dmg: 1.34,
      reach: 1.16,
      size: 1.16,
      build: { head: 23, torso: 72, limb: 11.5, shoulder: 1.22, bulk: 1.3 },
      // red-skinned demon brute, bare chest, horns, iron cuffs
      colors: {
        skin: mat("#c14a33", "#e07352", "#7d2a1c"),
        cloth: mat("#2b3a5c", "#41567f", "#18223a"), // heavy pants
        trim: mat("#c8912f", "#f0bb5e", "#8a5f1c"), // rope belt / cuffs
        hair: mat("#1a1420", "#3a2f44", "#0d0a12"),
        boot: null,
        glove: mat("#6f6f7d", "#9a9aab", "#454552"), // iron cuffs
      },
      kit: { headband: null, sleeves: "none", pants: "long", hands: "cuff", horns: "#efe3c6", mask: false, hood: false, scarf: false, hairStyle: "wild" },
    },
    {
      id: "kage",
      name: "KAGE",
      title: "THE CUT SHADOW",
      blurb: "Long limbs, fast pokes, punishing spin.",
      accent: "#6a4fa0",
      walk: 4.0,
      back: 3.4,
      jump: 17.2,
      health: 94,
      dmg: 0.94,
      reach: 1.12,
      size: 1.02,
      build: { head: 19, torso: 60, limb: 8.0, shoulder: 0.96, bulk: 0.92 },
      // hooded assassin in indigo, silver trim
      colors: {
        skin: mat("#d8ab86", "#efc9a8", "#a97a56"),
        cloth: mat("#3a2f5c", "#544681", "#221b38"),
        trim: mat("#b9c0d0", "#e2e7f0", "#7d8496"),
        hair: mat("#14121c", "#2e2a3c", "#08070c"),
        boot: mat("#2a2438", "#413957", "#171322"),
        glove: mat("#2a2438", "#413957", "#171322"),
      },
      kit: { headband: null, sleeves: "long", pants: "long", hands: "glove", horns: false, mask: true, hood: true, scarf: false, hairStyle: "none" },
    },
  ];

  INK.fighterById = function (id) {
    for (var i = 0; i < INK.fighters.length; i++)
      if (INK.fighters[i].id === id) return INK.fighters[i];
    return INK.fighters[0];
  };

  /* -------------------------------------------------------- difficulty
   * The three tiers the player picks. These are the AI's whole personality:
   * how fast it sees things, how well it blocks, and how hard it punishes.
   */
  INK.difficulties = {
    easy: {
      key: "easy",
      name: "SUPER EASY",
      blurb: "It barely fights back. Learn the buttons.",
      reaction: 30, // frames before it reacts to what you did
      atkCooldown: 78, // extra frames it waits between attacks
      blockChance: 0.06, // chance it decides to block an incoming hit
      antiAir: 0.02,
      punish: 0.05, // chance it punishes your whiffed move
      aggression: 0.14,
      spacing: 0.15, // how much it plays the right distance
      throwChance: 0.0,
      superUse: 0.0,
      fireballUse: 0.1,
      wakeupReversal: 0.0,
      comboFollow: 0.0,
      idleFidget: 0.55, // wanders about instead of committing
      dmgTaken: 1.25,
      dmgDealt: 0.7,
    },
    hard: {
      key: "hard",
      name: "CHALLENGING",
      blurb: "Blocks, punishes and zones. You will need a plan.",
      reaction: 8,
      atkCooldown: 4,
      blockChance: 0.9,
      antiAir: 0.8,
      punish: 0.88,
      aggression: 0.79,
      spacing: 0.85,
      throwChance: 0.4,
      superUse: 0.85,
      fireballUse: 0.55,
      wakeupReversal: 0.35,
      comboFollow: 0.85,
      idleFidget: 0.08,
      dmgTaken: 0.9,
      dmgDealt: 1.2,
    },
    impossible: {
      key: "impossible",
      name: "IMPOSSIBLE",
      blurb: "Near-perfect reactions. It is not being fair.",
      reaction: 1,
      atkCooldown: 0,
      blockChance: 0.995,
      antiAir: 0.95,
      punish: 0.99,
      aggression: 0.88,
      spacing: 0.97,
      throwChance: 0.5,
      superUse: 1.0,
      fireballUse: 0.6,
      wakeupReversal: 0.6,
      comboFollow: 0.95,
      idleFidget: 0.0,
      dmgTaken: 0.74,
      dmgDealt: 1.34,
    },
  };

  INK.clamp = function (v, a, b) {
    return v < a ? a : v > b ? b : v;
  };
  INK.rand = function (a, b) {
    return a + Math.random() * (b - a);
  };
})();
