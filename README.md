# 🕹 My Little Arcade

A little arcade of browser games with the vibe of an early-2000s arcade: CRT
screen, chunky pixel type, cabinets on the home screen. Pick a cabinet, play,
hit **◀◀ ARCADE** in the top-left to come back and pick another.

No build step, no framework, no network. Plain HTML/CSS/JS that runs offline.

## The cabinets

| Game | Kind | What it is |
| --- | --- | --- |
| **NEON DRIFT** | Arcade | A synthwave graze-dodger. Hold to fly, let go to pause — built to play one-handed during phone calls. Skim walls to graze and charge Overdrive. |
| **HELLBOUND** | FPS | A Doom-style raycaster. Hold an arena against escalating waves of demons with a pump shotgun. Desktop-first: WASD + mouse-look. |
| **DRAGON FURY** | Fighting | A 16-bit Street Fighter tribute. Four cel-shaded fighters, best of two rounds, 60 seconds each. Block, throw, and a super meter — against three tiers of CPU. |
| *Coming soon* | ??? | Empty cabinet, reserved for the next game. |

Each game keeps its own record (shown on its tile) in `localStorage`.

## Play it

**Quickest — one file:** open `my-little-arcade.standalone.html`. The entire
arcade and all three games are inlined into that single file; double-click it, or
send it to another machine, and it just runs.

**As a site:**

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000`. Serving over http (rather than opening
`index.html` directly) is what enables install + offline caching.

**On your phone / home screen:** serve it over https — drag the folder onto
[Netlify Drop](https://app.netlify.com/drop), run `vercel`, or use GitHub Pages
— then **Share → Add to Home Screen**. It installs as an app, runs offline, and
hides the browser chrome. There is no server code; any static host works.

## Controls

**NEON DRIFT** — hold and drag anywhere to steer; release to pause. Desktop:
arrows/A-D, `Space` Overdrive, `P` pause, `Enter` start.

**HELLBOUND** — `WASD` move, mouse look, click to fire, `Shift` run, `Esc`
pause. Click the view to capture the mouse. Arrow keys also turn, and there are
on-screen touch controls on phones.

**DRAGON FURY** — `A`/`D` walk, `W` jump, `S` crouch, **hold away from your
opponent to block**. `P` punch, `K` kick, `O` fireball, `L` spinning charge.
`P+K` together throws (throws beat blocking), and `O+L` spends a full super
meter. `Esc` pauses. Lows must be blocked crouching; jump-ins must be blocked
standing. Best of two rounds, 60 seconds each; if time runs out the higher
health bar takes the round.

**The arcade menu** — arrow keys move between cabinets, `Enter` plays, `Esc`
returns from a game. Sound and fullscreen toggles sit at the bottom.

## Layout

```
index.html / arcade.css / arcade.js   the arcade shell (tiles + iframe host)
font.css                              Press Start 2P, embedded as a data URI
manifest.webmanifest / sw.js          installable + offline for the whole site
icons/                                arcade app icons
build-standalone.js                   bundles everything into the single file
my-little-arcade.standalone.html      ^ the output of that
games/
  neon-drift/    palette · input · audio · background · entities · ui · game · main
  hellbound/     config · art-tex · art-sprites · audio · level · raycast ·
                 entities · hud · game · main
  dragon-fury/   config · art · stage · audio · fighter · ai · game · hud · main
docs/superpowers/specs/               design docs
```

### How a game is wired in

Games are **fully isolated in an iframe** — no shared globals, no CSS bleed, and
each one still runs standalone by opening its own `index.html`. Adding a cabinet
is one entry in the `GAMES` array in [arcade.js](arcade.js): id, title,
category, accent colour, blurb, path, `localStorage` high-score key, and a 16×16
pixel-art icon written as rows of characters. Add the file paths to `sw.js` to
keep it offline-cacheable, and it appears on the home screen.

## Notes on how it's built

- **NEON DRIFT** — Canvas 2D, three stacked layers (background / play / effects),
  object pooling, fixed-timestep loop.
- **HELLBOUND** — a from-scratch raycaster. DDA wall casting, textured floor and
  ceiling, depth-buffered sprites, all drawn per-pixel into a 320px-wide RGBA
  buffer that's upscaled with nearest-neighbour — which is what gives the chunky
  1993 look and keeps it cheap. Every texture, demon, and the shotgun are
  generated procedurally at load from maths (no image files at all).
- **DRAGON FURY** — a real fighting-game core: frame data (startup / active /
  recovery per move), centre-anchored hit and hurt boxes, hitstop, combo damage
  scaling, cancels, and blocking that respects attack height. Fighters aren't
  sprites — they're skeletons posed by angle data, drawn limb-by-limb as
  outlined, three-tone cel-shaded capsules, so four different bodies share one
  pose library and a restyle never touches the game logic. The CPU never reads
  your inputs; it watches a *delayed* snapshot of the world, and the size of
  that delay is most of what a difficulty tier is. A difficulty tier also means
  the same thing in every matchup: the two fighters' raw power is equalised
  before the tier multipliers are applied, so picking the heavyweight can't
  win on stats alone.
- **Audio** — all three games synthesize every sound with WebAudio. No audio files.
- **Tuning** — gameplay constants live in one place per game
  (`games/neon-drift/js/palette.js`, `games/hellbound/js/config.js`,
  `games/dragon-fury/js/config.js`). Change a number, reload.
- Sound is muted by default in NEON DRIFT (it's meant for phone calls) and on by
  default in the other two. The arcade's `SOUND` toggle drives all of them via
  the shared `arcade.muted` key.
