/* MY LITTLE ARCADE — build-standalone.js
 * Bundles the whole arcade (shell + every cabinet) into ONE self-contained
 * HTML file. Each game is inlined and handed to its iframe via `srcdoc`, so
 * the games stay isolated exactly as they are on the real site.
 *
 *   node build-standalone.js
 *
 * Outputs:
 *   my-little-arcade.standalone.html   full document (open it anywhere)
 *   <scratch>/arcade.artifact.html     body-only (for the Artifact host)
 */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const SCRATCH =
  "/private/tmp/claude-501/-Users-amir-Workspace-BrowserGame/2baf8989-fecb-4d1a-9fc4-0d82aff4254b/scratchpad";

const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

/* Pull the <div id="stage">…</div> style body out of a game page and inline
   its stylesheet + scripts into a complete standalone document. */
function buildGame(dir, scripts, opts) {
  opts = opts || {};
  const html = read(`${dir}/index.html`);
  const css = read(`${dir}/styles.css`);
  const fontCss = read("font.css");

  // body = everything from the first <div ...> up to the first <script src=
  const start = html.indexOf("<div ");
  const scriptsAt = html.indexOf("<script src=");
  const body = html.slice(start, scriptsAt).trim();

  const js = scripts
    .map((f) => {
      let src = read(`${dir}/js/${f}`);
      if (opts.strip) src = opts.strip(src, f);
      return `<script>\n${src}\n</script>`;
    })
    .join("\n");

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<title>${opts.title || dir}</title>
<style>${fontCss}</style>
<style>${css}</style>
</head><body>
${body}
${js}
</body></html>`;
}

// ---- NEON DRIFT (drop the PWA calls: no sw.js/manifest inside a srcdoc)
const neon = buildGame(
  "games/neon-drift",
  ["palette.js", "input.js", "audio.js", "background.js", "entities.js", "ui.js", "game.js", "main.js"],
  {
    title: "NEON DRIFT",
    strip: (src, f) =>
      f === "main.js"
        ? src.replace(/\n\s*registerSW\(\);/, "").replace(/\n\s*appleTouchIcon\(\);/, "")
        : src,
  }
);

// ---- HELLBOUND
const hell = buildGame(
  "games/hellbound",
  ["config.js", "art-tex.js", "art-sprites.js", "audio.js", "level.js", "raycast.js", "entities.js", "hud.js", "game.js", "main.js"],
  { title: "HELLBOUND" }
);

// ---- DRAGON FURY
const dragon = buildGame(
  "games/dragon-fury",
  ["config.js", "art.js", "stage.js", "audio.js", "fighter.js", "ai.js", "game.js", "hud.js", "main.js"],
  { title: "DRAGON FURY" }
);

// ---- the shell
const shellHtml = read("index.html");
const shellCss = read("arcade.css");
const fontCss = read("font.css");
let shellJs = read("arcade.js");
// no service worker inside a single file
shellJs = shellJs.replace(/navigator\.serviceWorker\.register\("sw\.js"\)[^;]*;/, "void 0;");

const bodyStart = shellHtml.indexOf('<div id="screen">');
const bodyEnd = shellHtml.indexOf('<script src="arcade.js">');
const shellBody = shellHtml.slice(bodyStart, bodyEnd).trim();

// The inlined pages contain their own </script> tags; left raw they would
// close the wrapper script early, so neutralise every "</" in the JSON.
const inlineMap =
  "<script>window.__ARCADE_INLINE=" +
  JSON.stringify({ "neon-drift": neon, hellbound: hell, "dragon-fury": dragon })
    .replace(/<\//g, "<\\/")
    .replace(/<!--/g, "<\\!--") +
  ";</script>";

const bodyOnly = `<style>${fontCss}</style>
<style>${shellCss}</style>
${shellBody}
${inlineMap}
<script>
${shellJs}
</script>`;

const full = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>My Little Arcade</title>
<meta name="theme-color" content="#0d0b1a">
</head><body>
${bodyOnly}
</body></html>`;

fs.writeFileSync(path.join(ROOT, "my-little-arcade.standalone.html"), full);
try {
  fs.writeFileSync(path.join(SCRATCH, "arcade.artifact.html"), bodyOnly);
} catch (e) {
  /* scratchpad is optional */
}

console.log("neon-drift inlined :", neon.length.toLocaleString(), "bytes");
console.log("hellbound  inlined :", hell.length.toLocaleString(), "bytes");
console.log("dragon-fury inlined:", dragon.length.toLocaleString(), "bytes");
console.log("standalone total   :", full.length.toLocaleString(), "bytes");
