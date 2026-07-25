# NEON DRIFT — Design & Module Contract

_Date: 2026-07-24. A synthwave graze-dodger built for one-handed play during phone calls._

## Player answers that drove this
- **Genre:** Dodge & weave arcade (reflex, real-time, one signature twist).
- **Replay hook:** Beat your high score (pure chase, no persistent unlocks/meta).
- **Pace:** "Waits for me" — nothing bad happens while you are not looking.
- **Theme:** Neon retro arcade (synthwave).

## Core loop
Pilot a glowing craft up an endless neon corridor. Neon obstacles scroll toward the
player. Steer horizontally by dragging a thumb. Survive; distance travelled = score.
Single objective: beat the stored best.

## The "waits for me" reconciliation (most important design pillar)
The simulation only advances **while a pointer is held down** (thumb on glass, or mouse
button down on desktop). Releasing the pointer freezes the world instantly — this is the
pause. Re-touching resumes (short "3·2·1" or instant, configurable). A manual Pause
button and auto-pause on `visibilitychange`/blur also exist. Never punish the player for
looking away.

## The twist: Graze & Overdrive (depth without heavy cognition)
- **Graze:** passing within the graze radius of an obstacle without colliding triggers a
  graze: +score, increments the multiplier, and charges the Flow meter. Risk/reward —
  hug obstacles for more.
- **Multiplier:** rises with graze streak, shown in HUD. Higher = braver play.
- **Flow / Overdrive meter:** fills from grazes (0..1). When full, player may trigger
  Overdrive (auto when `autoOverdrive` on, else via tap/space): ~3s slow-motion, big
  score multiplier, and a one-hit shield. Slow-mo is the built-in bail-out for divided
  attention.

## Fail state
Collision between the craft **core hitbox** (small, forgiving) and an obstacle = game
over, unless a shield is active (shield absorbs one hit, then breaks). Show run summary
+ celebrate a new best. No unlocks.

## Controls
- **Touch/mouse:** hold and drag anywhere; craft eases toward pointer X (clamped to play
  area). Release = pause.
- **Overdrive:** auto when meter full (default), or tap the HUD Overdrive button / Space.
- **Desktop fallback:** Arrow keys / A-D also steer; `P` pause; `Space` overdrive;
  `Enter` start/restart. (Keyboard steering keeps world advancing while a key is held.)

## Non-goals (YAGNI)
No accounts, no network calls, no server, no persistent unlock economy, no ads, no
analytics. Everything runs offline, self-contained.

---

## Architecture

Single-page static site. Canvas 2D. **Classic `<script>` tags** (no ES modules) so it
also runs from `file://` on a phone. Everything hangs off one global namespace `NEON`.

### Layered canvases (stacked, same size)
1. `#bg` — background layer (grid, sun, stars, vignette, scanlines). Owned by Background.
2. `#game` — gameplay layer (player, obstacles). Owned by Game.
3. `#fx` — foreground effects (particles, graze sparks, flashes, screen text). Owned by Game.

DOM overlay on top holds HUD + menus (`ui.js` + `styles.css`).

### Load order (index.html)
`palette.js → input.js → audio.js → background.js → entities.js → ui.js → game.js → main.js`

Each module attaches to `window.NEON`. Modules must **fail safe**: if a dependency is a
no-op stub, the game still runs.

### Global namespace shape
```
window.NEON = {
  palette,        // palette.js  — colors + tunables (see below)
  input,          // input.js    — live pointer/keyboard state
  Sound,          // audio.js    — SUBAGENT A
  Background,     // background.js— SUBAGENT B
  entities,       // entities.js — player + obstacle pool + spawner
  UI,             // ui.js       — HUD/menu controller
  Game,           // game.js     — state machine + simulation
};
```

### Coordinate system
Logical units = CSS pixels. Canvases are sized to the viewport and scaled by
`devicePixelRatio` (capped at 2) for crispness. All modules receive/read logical
width/height from `NEON.view = { w, h, dpr }` (set by main.js on resize). Origin top-left,
+y down. Player sits near the bottom; obstacles spawn above (negative-ish y off top... no:
spawn at y<0 and move **down** toward increasing y). Player travels "up" is faked by the
world scrolling down. `worldSpeed` is px/sec downward.

### Fixed-timestep game loop (main.js)
Accumulator with `STEP = 1/120`s max ~5 substeps; render interpolation optional. `dt`
passed to updates is scaled by `timeScale` (Overdrive slow-mo) and is `0` when paused
(pointer up / menu / hidden). rAF-driven. Cap devicePixelRatio and particle counts for
perf on phones. Target 60fps, degrade gracefully.

---

## Palette & tunables (palette.js) — the contract every module reads

```
NEON.palette = {
  bgTop:'#0a0420', bgBot:'#1b0a3e',
  grid:'#ff2e97', gridFar:'#00e5ff', sun1:'#ff2e97', sun2:'#ffd166',
  player:'#00e5ff', playerCore:'#eafcff', trail:'#00e5ff',
  obstacle:'#ff2e97', obstacleAlt:'#b026ff', danger:'#ff4d4d',
  flow:'#39ff14', overdrive:'#ffe66d', shield:'#00e5ff',
  text:'#eafcff', dim:'#8a7bc8', ok:'#39ff14',
};
NEON.tune = {
  dprCap:2, targetFps:60,
  startSpeed:260, maxSpeed:900, speedRamp:7,   // world px/s, ramp per second
  playerEase:0.22, playerRadius:13, coreRadius:8,
  grazeRadius:34, grazeScore:12, grazeFlow:0.09, multiPerGraze:0.15, multiMax:9,
  overdriveTime:3.0, overdriveScale:0.45, overdriveScoreMult:2,
  spawnEvery:0.9, spawnMin:0.34,               // seconds between spawns, shrinks w/ speed
  gapMin:130, gapMax:230,                       // corridor gap widths (logical px)
  resumeCountdown:0,                            // seconds; 0 = instant resume
};
```
Sub-agents: read these; do not hardcode colors. If you need a new tunable, add it here.

---

## SUBAGENT CONTRACTS

### Subagent A — `js/audio.js` → `window.NEON.Sound`
WebAudio only, **zero asset files**, synth-generated. Muted by default. Lazily create the
`AudioContext` on the first user gesture (call `Sound.unlock()` from a pointer/key handler;
Game will call it). Expose exactly:
```
NEON.Sound = {
  init(),                       // safe, no context yet
  unlock(),                     // create/resume AudioContext (called on first gesture)
  setMuted(bool), isMuted(),    // persists to localStorage 'neon.muted'
  play(name),                   // name in: 'graze','overdrive','shield','crash','start','ui','newbest'
  startMusic(), stopMusic(),    // optional low synthwave arpeggio loop; respects mute
};
```
SFX brief & punchy (synthwave flavor). Must never throw if WebAudio missing. Default muted
because the player is on a call.

### Subagent B — `js/background.js` → `window.NEON.Background`
Owns the `#bg` canvas. Synthwave: vertical gradient, scrolling perspective grid floor,
retro sun with horizontal scanlines, parallax starfield, subtle vignette + moving scanlines.
Read colors from `NEON.palette`. Expose exactly:
```
NEON.Background = {
  init(canvas),                 // store ctx
  resize(w, h, dpr),            // logical w/h + dpr; set transform so drawing uses logical px
  update(dt, state),            // state: { speed(px/s), intensity(0..1), shake(px), flash(0..1) }
  render(),                     // draw one frame
};
```
No dependency on gameplay objects. `intensity` rises in Overdrive (make it pulse/brighten).
Keep it cheap: precompute where possible, cap star count ~120. Must run at 60fps on a phone.

### Subagent C — PWA scaffold: `manifest.webmanifest`, `sw.js`, `icons/`
- `manifest.webmanifest`: name "NEON DRIFT", short_name "Neon Drift", `display:"standalone"`,
  `orientation:"portrait"`, `background_color:"#0a0420"`, `theme_color:"#0a0420"`, start_url
  `"./"`, scope `"./"`, and icons (192, 512, plus a maskable 512).
- `icons/`: generate a neon app icon (a glowing craft/chevron on dark). Provide real PNG
  files at 192 & 512 (maskable variant too). If PNG generation isn't feasible without libs,
  provide a crisp `icon.svg` and reference it, PLUS an `apple-touch-icon` PNG (192) — iOS
  needs PNG. Do whatever yields working installable icons; keep total size tiny.
- `sw.js`: cache-first, versioned cache (`neon-drift-v1`), precache the app shell
  (`./`, `index.html`, `styles.css`, all `js/*.js`, `manifest.webmanifest`, icons).
  On activate, delete old caches. Network-fallback to cache. Must no-op safely.
- Registration itself is done in `main.js` (feature-detected, wrapped in try/catch; skipped
  on `file://`). Subagent C only writes the manifest, sw.js, and icons, and returns the exact
  `<link rel="manifest">` / `<link rel="apple-touch-icon">` / `<meta name="theme-color">` tags
  to place in index.html `<head>`.

---

## Testing / acceptance
- Runs by opening `index.html` (file://) with no console errors; SW just skipped there.
- Served over http: PWA installable, offline works, 60fps on a mid phone viewport (390×844).
- Pointer-up pauses within one frame; re-touch resumes. Steering feels tight but eased.
- Graze registers on close passes; multiplier + Flow climb; Overdrive triggers slow-mo +
  shield; shield absorbs one hit.
- High score persists across reloads (localStorage `neon.best`). New-best celebrated.
- Sound muted by default; toggle works and persists.
