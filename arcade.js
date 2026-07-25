/* MY LITTLE ARCADE — arcade.js
 * The cabinet: game registry, pixel-art tile rendering, console-style
 * keyboard navigation, and the iframe host that runs each game.
 * Games stay fully isolated in their own iframe, so adding one is just
 * another entry in GAMES below.
 */
(function () {
  "use strict";

  // ------------------------------------------------------------- registry
  // icon: 16x16 pixel-art rows; each char maps to a colour in `keys`.
  var GAMES = [
    {
      id: "neon-drift",
      title: "NEON DRIFT",
      cat: "ARCADE",
      tint: "#00e5ff",
      desc: "Graze the neon. Hold to fly, let go to pause.",
      path: "games/neon-drift/index.html",
      bestKey: "neon.best",
      keys: { A: "#00e5ff", W: "#eafcff", T: "#0a6b7d", P: "#ff2e97" },
      icon: [
        "................",
        "................",
        ".......AA.......",
        ".......AA.......",
        "......AAAA......",
        "......AWWA......",
        ".....AAWWAA.....",
        ".....AAWWAA.....",
        "....AAAWWAAA....",
        "....AA.WW.AA....",
        "...AA..WW..AA...",
        "...A...WW...A...",
        ".......TT.......",
        ".......TT.......",
        "..P.P..T..P.P...",
        ".PPPPPPPPPPPPPP.",
      ],
    },
    {
      id: "hellbound",
      title: "HELLBOUND",
      cat: "FPS",
      tint: "#ff2e97",
      desc: "Hold the arena. Shotgun the horde. Wave after wave.",
      path: "games/hellbound/index.html",
      bestKey: "hell.best",
      keys: {
        R: "#963e1e",
        D: "#561e0e",
        Y: "#ff9428",
        W: "#d6c8a8",
        K: "#1a0c0e",
      },
      icon: [
        "................",
        "..D..........D..",
        "..DD........DD..",
        "..DRD......DRD..",
        "..DRRRRRRRRRRD..",
        "..DRRRRRRRRRRD..",
        "..DRRRRRRRRRRD..",
        "..DYYDRRRRDYYD..",
        "..DYYDRRRRDYYD..",
        "..DRRRRRRRRRRD..",
        "..DRRWWWWWWRRD..",
        "..DRRWKWKWKWRD..",
        "..DRRWWWWWWRRD..",
        "...DRRRRRRRRD...",
        "....DRRRRRRD....",
        ".....DDDDDD.....",
      ],
    },
    {
      id: "dragon-fury",
      title: "DRAGON FURY",
      cat: "FIGHTING",
      tint: "#c0392b",
      desc: "Four fighters, best of two rounds. Pick your trial.",
      path: "games/dragon-fury/index.html",
      bestKey: "dragon.wins",
      bestLabel: "WINS",
      keys: {
        S: "#e0662f", // sunset sky
        K: "#150f14", // outline
        T: "#e8b07f", // skin
        W: "#f2efe2", // gi
        R: "#e0392b", // headband
        G: "#c8a06a", // terrace
      },
      icon: [
        "SSSSSSSSSSSSSSSS",
        "SSSSSSSSSSSSSSSS",
        "SSSSSRRRRSSSSSSS",
        "SSSSKTTTTKSSSSSS",
        "SSSSKTTTTKSSSSSS",
        "SSSSSKKKKSSSSSSS",
        "SSSKKWWWWKKSSSSS",
        "SSKWWWWWWWKKKKKS",
        "SSKWWWWWWWKKKTKS",
        "SSSKWWWWWWKSSSSS",
        "SSSSKWWWWKSSSSSS",
        "SSSSKWWKWKSSSSSS",
        "SSSKWWKSKWKSSSSS",
        "SSKKWKSSSKWKKSSS",
        "SSSKKSSSSSKKSSSS",
        "GGGGGGGGGGGGGGGG",
      ],
    },
    {
      id: "soon",
      title: "COMING SOON",
      cat: "???",
      tint: "#6a6296",
      desc: "Cabinet reserved. Next game drops here.",
      locked: true,
      keys: { L: "#6a6296", K: "#2a2450" },
      icon: [
        "................",
        "................",
        ".....LLLLLL.....",
        "....LLKKKKLL....",
        "...LL......LL...",
        "...LL......LL...",
        "...KK......LL...",
        "..........LL....",
        ".........LL.....",
        "........LL......",
        "........LL......",
        "........KK......",
        "................",
        "........LL......",
        "........LL......",
        "................",
      ],
    },
  ];

  // ------------------------------------------------------------ tiny sound
  // A couple of arcade blips. Shares the site-wide mute key with the games.
  var actx = null;
  function muted() {
    try {
      return localStorage.getItem("arcade.muted") === "1";
    } catch (e) {
      return false;
    }
  }
  function setMuted(m) {
    try {
      localStorage.setItem("arcade.muted", m ? "1" : "0");
    } catch (e) {}
  }
  function unlockAudio() {
    try {
      if (!actx) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        actx = new AC();
      }
      if (actx.state === "suspended" && actx.resume) actx.resume();
    } catch (e) {
      actx = null;
    }
  }
  /* kind: 'move' | 'select' | 'back' | 'coin' */
  function blip(kind) {
    if (muted()) return;
    unlockAudio();
    if (!actx) return;
    try {
      var t = actx.currentTime;
      var seq =
        kind === "coin"
          ? [[880, 0.06], [1320, 0.07], [1760, 0.12]]
          : kind === "select"
          ? [[520, 0.05], [780, 0.09]]
          : kind === "back"
          ? [[420, 0.06], [300, 0.08]]
          : [[660, 0.045]];
      var at = t;
      for (var i = 0; i < seq.length; i++) {
        var o = actx.createOscillator();
        var g = actx.createGain();
        o.type = "square";
        o.frequency.setValueAtTime(seq[i][0], at);
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(0.16, at + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, at + seq[i][1]);
        o.connect(g);
        g.connect(actx.destination);
        o.start(at);
        o.stop(at + seq[i][1] + 0.02);
        at += seq[i][1];
      }
    } catch (e) {}
  }

  // --------------------------------------------------------- pixel artwork
  function drawIcon(canvas, game) {
    var rows = game.icon,
      n = rows.length;
    var cell = 6; // 16 * 6 = 96 backing px, upscaled by CSS
    canvas.width = n * cell;
    canvas.height = n * cell;
    var c = canvas.getContext("2d");
    c.imageSmoothingEnabled = false;
    for (var y = 0; y < n; y++) {
      for (var x = 0; x < rows[y].length; x++) {
        var ch = rows[y][x];
        if (ch === ".") continue;
        var col = game.keys[ch];
        if (!col) continue;
        c.fillStyle = col;
        c.fillRect(x * cell, y * cell, cell, cell);
      }
    }
  }

  function readBest(key) {
    if (!key) return null;
    try {
      var v = parseInt(localStorage.getItem(key) || "0", 10);
      return isNaN(v) ? 0 : v;
    } catch (e) {
      return 0;
    }
  }

  // ---------------------------------------------------------------- state
  var grid = document.getElementById("grid");
  var home = document.getElementById("home");
  var player = document.getElementById("player");
  var frame = document.getElementById("frame");
  var loading = document.getElementById("loading");
  var npTitle = document.getElementById("npTitle");
  var muteChip = document.getElementById("muteChip");
  var sel = 0;
  var current = null;
  var tiles = [];

  function buildTiles() {
    GAMES.forEach(function (g, i) {
      var b = document.createElement("button");
      b.className = "tile" + (g.locked ? " locked" : "");
      b.style.setProperty("--tint", g.tint);
      b.disabled = !!g.locked;
      b.setAttribute("data-id", g.id);

      var cv = document.createElement("canvas");
      cv.className = "art";
      drawIcon(cv, g);

      var name = document.createElement("div");
      name.className = "name";
      name.textContent = g.title;

      var cat = document.createElement("div");
      cat.className = "cat";
      cat.textContent = g.cat;

      var desc = document.createElement("div");
      desc.className = "desc";
      desc.textContent = g.desc;

      b.appendChild(cv);
      b.appendChild(name);
      b.appendChild(cat);
      b.appendChild(desc);

      if (!g.locked) {
        var hi = document.createElement("div");
        var best = readBest(g.bestKey);
        hi.className = "hi" + (best ? "" : " none");
        hi.textContent = bestText(g, best);
        hi.setAttribute("data-hi", g.bestKey || "");
        hi.setAttribute("data-lbl", g.bestLabel || "HI");
        hi.setAttribute("data-empty", g.bestLabel ? "NOT PLAYED YET" : "NO SCORE YET");
        b.appendChild(hi);
      }

      b.addEventListener("mouseenter", function () {
        if (sel !== i && !g.locked) {
          sel = i;
          paintSel();
          blip("move");
        }
      });
      b.addEventListener("click", function () {
        if (g.locked) return;
        sel = i;
        paintSel();
        launch(g.id);
      });
      grid.appendChild(b);
      tiles.push(b);
    });
    paintSel();
  }

  function paintSel() {
    for (var i = 0; i < tiles.length; i++)
      tiles[i].classList.toggle("sel", i === sel && !GAMES[i].locked);
  }

  /* Cabinets keep different kinds of record — a high score, or a win count. */
  function bestText(g, best) {
    if (!best) return g.bestLabel ? "NOT PLAYED YET" : "NO SCORE YET";
    return (g.bestLabel || "HI") + " " + best.toLocaleString("en-US");
  }

  function refreshScores() {
    var els = grid.querySelectorAll("[data-hi]");
    for (var i = 0; i < els.length; i++) {
      var best = readBest(els[i].getAttribute("data-hi"));
      var lbl = els[i].getAttribute("data-lbl") || "HI";
      els[i].textContent = best
        ? lbl + " " + best.toLocaleString("en-US")
        : els[i].getAttribute("data-empty") || "NO SCORE YET";
      els[i].className = "hi" + (best ? "" : " none");
    }
  }

  function moveSel(d) {
    var n = GAMES.length,
      i = sel,
      guard = 0;
    do {
      i = (i + d + n) % n;
      guard++;
    } while (GAMES[i].locked && guard <= n);
    if (i !== sel) {
      sel = i;
      paintSel();
      blip("move");
      tiles[sel].scrollIntoView({ block: "nearest" });
    }
  }

  // --------------------------------------------------------------- routing
  function gameById(id) {
    for (var i = 0; i < GAMES.length; i++) if (GAMES[i].id === id) return GAMES[i];
    return null;
  }

  function launch(id, skipHash) {
    var g = gameById(id);
    if (!g || g.locked) return;
    current = g;
    blip("coin");
    npTitle.textContent = g.title;
    loading.classList.remove("hidden");
    player.classList.remove("hidden");
    home.classList.add("hidden");
    // The single-file build ships each cabinet inlined; the normal site loads
    // it from disk. Either way the game runs isolated in its own frame.
    var inline = window.__ARCADE_INLINE && window.__ARCADE_INLINE[g.id];
    if (inline) {
      frame.removeAttribute("src");
      frame.srcdoc = inline;
    } else {
      frame.removeAttribute("srcdoc");
      frame.src = g.path;
    }
    if (!skipHash) location.hash = "#" + id;
    // hand keyboard focus to the game so WASD/arrows reach it immediately
    setTimeout(function () {
      try {
        frame.focus();
      } catch (e) {}
    }, 60);
  }

  function goHome(skipHash) {
    if (current) blip("back");
    current = null;
    // unload the game so it stops running
    frame.removeAttribute("srcdoc");
    frame.src = "about:blank";
    player.classList.add("hidden");
    home.classList.remove("hidden");
    npTitle.textContent = "—";
    refreshScores();
    if (!skipHash && location.hash) location.hash = "";
    try {
      if (document.fullscreenElement && document.exitFullscreen)
        document.exitFullscreen();
    } catch (e) {}
  }

  function applyHash(initial) {
    var id = (location.hash || "").replace(/^#/, "");
    if (id && gameById(id) && !gameById(id).locked) {
      if (!current || current.id !== id) {
        // sync the cursor to the routed game
        for (var i = 0; i < GAMES.length; i++) if (GAMES[i].id === id) sel = i;
        paintSel();
        launch(id, true);
      }
    } else if (current || initial) {
      if (current) goHome(true);
    }
  }

  // ----------------------------------------------------------- fullscreen
  function toggleFullscreen() {
    try {
      var el = document.documentElement;
      if (!document.fullscreenElement) {
        (el.requestFullscreen || el.webkitRequestFullscreen).call(el);
      } else {
        (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      }
    } catch (e) {}
  }

  function reflectMute() {
    var m = muted();
    muteChip.textContent = "SOUND: " + (m ? "OFF" : "ON");
    muteChip.className = "chip " + (m ? "off" : "on");
    // tell a running game about the change
    try {
      if (frame.contentWindow)
        frame.contentWindow.postMessage({ type: "arcade:mute", muted: m }, "*");
    } catch (e) {}
  }

  // ---------------------------------------------------------------- wiring
  function boot() {
    buildTiles();
    reflectMute();

    document.getElementById("homeBtn").addEventListener("click", function () {
      goHome();
    });
    document.getElementById("reloadBtn").addEventListener("click", function () {
      if (!current) return;
      blip("select");
      var id = current.id;
      goHome(true);
      launch(id, true);
    });
    document.getElementById("fsBtn").addEventListener("click", toggleFullscreen);
    document.getElementById("fsChip").addEventListener("click", function () {
      blip("select");
      toggleFullscreen();
    });
    muteChip.addEventListener("click", function () {
      setMuted(!muted());
      reflectMute();
      blip("select");
    });

    frame.addEventListener("load", function () {
      loading.classList.add("hidden");
      try {
        if (frame.contentWindow)
          frame.contentWindow.postMessage(
            { type: "arcade:mute", muted: muted() },
            "*"
          );
        frame.focus();
      } catch (e) {}
    });

    window.addEventListener("keydown", function (e) {
      // Esc always returns to the arcade
      if (e.key === "Escape" && current) {
        goHome();
        return;
      }
      if (current) return; // otherwise the game owns the keyboard
      switch (e.key) {
        case "ArrowRight":
        case "ArrowDown":
          moveSel(1);
          e.preventDefault();
          break;
        case "ArrowLeft":
        case "ArrowUp":
          moveSel(-1);
          e.preventDefault();
          break;
        case "Enter":
        case " ":
          if (!GAMES[sel].locked) launch(GAMES[sel].id);
          e.preventDefault();
          break;
      }
    });

    // a game can ask to go home (e.g. its own back button)
    window.addEventListener("message", function (e) {
      if (!e.data || typeof e.data !== "object") return;
      if (e.data.type === "arcade:home") goHome();
      if (e.data.type === "arcade:score") refreshScores();
    });

    window.addEventListener("hashchange", function () {
      applyHash(false);
    });
    window.addEventListener("pointerdown", unlockAudio, { once: true });

    applyHash(true);

    // power-on flicker, once per load
    var screen = document.getElementById("screen");
    screen.classList.add("boot");
    setTimeout(function () {
      screen.classList.remove("boot");
    }, 800);

    // service worker (skipped on file://)
    try {
      if ("serviceWorker" in navigator && location.protocol !== "file:")
        navigator.serviceWorker.register("sw.js").catch(function () {});
    } catch (e) {}
  }

  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
