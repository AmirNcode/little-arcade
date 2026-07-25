/* DRAGON FURY — hud.js
 * Screens and the in-match readouts. Builds the difficulty cards and the
 * roster (each fighter previewed with the same brush renderer used in the
 * match, so what you pick is what you get).
 * Attaches to window.INK.HUD.
 */
(function () {
  "use strict";
  var INK = (window.INK = window.INK || {});
  var A = INK.Art,
    R = INK.rules;

  var el = {};
  var pick = { diff: "hard", fighter: "sumi", cpu: "oni" };
  var selIdx = 0,
    diffIdx = 1;
  var last = {};

  function $(id) {
    return document.getElementById(id);
  }
  function snd(n) {
    if (INK.Sound && INK.Sound.play) INK.Sound.play(n);
  }
  function show(n) {
    if (n) n.classList.remove("hidden");
  }
  function hide(n) {
    if (n) n.classList.add("hidden");
  }
  function tap(node, fn) {
    if (!node) return;
    node.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      fn(e);
    });
  }

  // -------------------------------------------------------------- previews
  /* Draw a fighter in its idle stance into a small canvas. */
  function drawPreview(cv, def, poseName) {
    var w = 108,
      h = 128,
      dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = w * dpr;
    cv.height = h * dpr;
    var ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    // scale to the fighter's own size so the big bodies aren't cropped
    var s = 0.6 / Math.max(1, def.size);
    ctx.save();
    ctx.scale(s, s);
    var fake = {
      def: def,
      x: w / 2 / s,
      y: 0,
      facing: 1,
      pose: A.poses[poseName || "idle"],
      seed: 5,
    };
    A.drawFighter(ctx, fake, 0, (h - 6) / s);
    ctx.restore();
  }

  // ---------------------------------------------------------------- build
  function buildDiff() {
    var host = el.diffCards;
    host.textContent = "";
    var keys = ["easy", "hard", "impossible"];
    keys.forEach(function (k, i) {
      var d = INK.difficulties[k];
      var b = document.createElement("button");
      b.className = "card" + (i === diffIdx ? " sel" : "");
      b.setAttribute("data-k", k);

      var n = document.createElement("div");
      n.className = "cName";
      n.textContent = d.name;

      var dots = document.createElement("div");
      dots.className = "cDots";
      for (var j = 0; j < 3; j++) {
        var dot = document.createElement("i");
        if (j <= i) dot.className = "on";
        dots.appendChild(dot);
      }

      var bl = document.createElement("div");
      bl.className = "cBlurb";
      bl.textContent = d.blurb;

      b.appendChild(n);
      b.appendChild(dots);
      b.appendChild(bl);
      b.addEventListener("mouseenter", function () {
        diffIdx = i;
        paintDiff();
      });
      tap(b, function () {
        pick.diff = k;
        diffIdx = i;
        snd("confirm");
        toSelect();
      });
      host.appendChild(b);
    });
  }
  function paintDiff() {
    var cards = el.diffCards.querySelectorAll(".card");
    for (var i = 0; i < cards.length; i++)
      cards[i].classList.toggle("sel", i === diffIdx);
  }

  function buildRoster() {
    var host = el.roster;
    host.textContent = "";
    INK.fighters.forEach(function (def, i) {
      var b = document.createElement("button");
      b.className = "fighter" + (i === selIdx ? " sel" : "");
      var cv = document.createElement("canvas");
      var n = document.createElement("div");
      n.className = "fName";
      n.textContent = def.name;
      var t = document.createElement("div");
      t.className = "fTitle";
      t.textContent = def.title;
      b.appendChild(cv);
      b.appendChild(n);
      b.appendChild(t);
      drawPreview(cv, def, "idle");
      b.addEventListener("mouseenter", function () {
        selIdx = i;
        paintRoster();
      });
      tap(b, function () {
        selIdx = i;
        paintRoster();
        confirmFighter();
      });
      host.appendChild(b);
    });
    paintRoster();
  }
  function paintRoster() {
    var items = el.roster.querySelectorAll(".fighter");
    for (var i = 0; i < items.length; i++)
      items[i].classList.toggle("sel", i === selIdx);
    var def = INK.fighters[selIdx];
    if (el.pickName) el.pickName.textContent = def.name + " — " + def.title;
    if (el.pickBlurb) el.pickBlurb.textContent = def.blurb;
  }

  function confirmFighter() {
    var def = INK.fighters[selIdx];
    pick.fighter = def.id;
    pick.cpu = pickCpu(def, pick.diff);
    snd("confirm");
    hideOverlays();
    show(el.hud);
    if (el.cpuTag)
      el.cpuTag.textContent =
        "CPU · " + INK.difficulties[pick.diff].name + " · " + INK.fighterById(pick.cpu).name;
    INK.Game.startMatch(pick.fighter, pick.cpu, pick.diff);
  }

  /* Raw power is equalised in game.js, but reach isn't — so a long-limbed
     pick would still coast against a short one. On the harder tiers the CPU
     answers with someone who isn't out-ranged; on SUPER EASY it just takes
     whoever, because being out-ranged is part of the point there. */
  function pickCpu(playerDef, diffKey) {
    var others = INK.fighters.filter(function (f) {
      return f.id !== playerDef.id;
    });
    var pool = others;
    if (diffKey !== "easy") {
      var fair = others.filter(function (f) {
        return f.reach >= playerDef.reach - 0.04;
      });
      if (fair.length) pool = fair;
    }
    return pool[(Math.random() * pool.length) | 0].id;
  }

  // --------------------------------------------------------------- screens
  function init() {
    [
      "hud", "title", "diff", "select", "over", "paused",
      "diffCards", "roster", "pickName", "pickBlurb",
      "p1name", "p2name", "p1hp", "p2hp", "p1hpChip", "p2hpChip",
      "p1mt", "p2mt", "p1pips", "p2pips",
      "timer", "roundLbl", "banner", "cpuTag",
      "startBtn", "diffBack", "selBack", "againBtn", "reselBtn",
      "quitBtn", "quitBtn2", "resumeBtn", "verdict", "scoreLine", "tally",
    ].forEach(function (id) {
      el[id] = $(id);
    });

    buildDiff();
    buildRoster();

    tap(el.startBtn, function () {
      snd("confirm");
      toDiff();
    });
    tap(el.diffBack, function () {
      snd("select");
      toTitle();
    });
    tap(el.selBack, function () {
      snd("select");
      toDiff();
    });
    tap(el.againBtn, function () {
      snd("confirm");
      hideOverlays();
      show(el.hud);
      INK.Game.startMatch(pick.fighter, pick.cpu, pick.diff);
    });
    tap(el.reselBtn, function () {
      snd("select");
      toSelect();
    });
    tap(el.resumeBtn, function () {
      snd("select");
      if (INK.Main) INK.Main.togglePause();
    });
    tap(el.quitBtn, quit);
    tap(el.quitBtn2, quit);
  }

  function quit() {
    snd("select");
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: "arcade:home" }, "*");
        return;
      }
    } catch (e) {}
    location.reload();
  }

  function hideOverlays() {
    hide(el.title);
    hide(el.diff);
    hide(el.select);
    hide(el.over);
    hide(el.paused);
  }
  function showMenu() {
    toTitle();
  }
  function toTitle() {
    hideOverlays();
    hide(el.hud);
    show(el.title);
    INK.Game.setState("menu");
  }
  function toDiff() {
    hideOverlays();
    hide(el.hud);
    paintDiff();
    show(el.diff);
    INK.Game.setState("menu");
  }
  function toSelect() {
    hideOverlays();
    hide(el.hud);
    paintRoster();
    show(el.select);
    INK.Game.setState("select");
  }
  function showPause() {
    show(el.paused);
  }
  function hidePause() {
    hide(el.paused);
  }

  function showMatchOver(winner, wins) {
    var won = winner === 0;
    if (el.verdict) {
      el.verdict.textContent = winner === -1 ? "DRAW" : won ? "YOU WIN" : "YOU LOSE";
      el.verdict.classList.toggle("lose", !won && winner !== -1);
    }
    if (el.scoreLine) el.scoreLine.textContent = wins[0] + " — " + wins[1];
    var total = 0;
    try {
      total = parseInt(localStorage.getItem("dragon.wins") || "0", 10) || 0;
    } catch (e) {}
    if (el.tally)
      el.tally.textContent =
        "CAREER WINS " + total + "  ·  " + INK.difficulties[pick.diff].name;
    show(el.over);
    hide(el.hud);
  }

  // ---------------------------------------------------------------- update
  function update(s) {
    if (!s.p1 || !s.p2) return;
    setSide("p1", s.p1, s.wins[0]);
    setSide("p2", s.p2, s.wins[1]);

    if (s.timer !== last.timer) {
      last.timer = s.timer;
      if (el.timer) {
        el.timer.textContent = s.timer;
        el.timer.classList.toggle("low", s.timer <= 10);
      }
    }
    if (s.round !== last.round) {
      last.round = s.round;
      if (el.roundLbl) el.roundLbl.textContent = "ROUND " + s.round;
    }
    if (s.banner !== last.banner) {
      last.banner = s.banner;
      if (el.banner) {
        el.banner.textContent = s.banner || "";
        el.banner.classList.toggle("show", !!s.banner);
      }
    }
  }

  function setSide(key, f, wins) {
    var pct = Math.max(0, (f.health / f.maxHealth) * 100);
    var k = key + "hp";
    if (last[k] !== pct) {
      last[k] = pct;
      if (el[key + "hp"]) {
        el[key + "hp"].style.width = pct + "%";
        el[key + "hp"].parentNode.classList.toggle("low", pct <= 28);
      }
      if (el[key + "hpChip"]) el[key + "hpChip"].style.width = pct + "%";
    }
    var mpct = (f.meter / R.maxMeter) * 100;
    var mk = key + "mt";
    if (last[mk] !== mpct) {
      last[mk] = mpct;
      if (el[key + "mt"]) {
        el[key + "mt"].style.width = mpct + "%";
        el[key + "mt"].parentNode.classList.toggle("full", mpct >= 99.5);
      }
    }
    if (last[key + "n"] !== f.def.name) {
      last[key + "n"] = f.def.name;
      if (el[key + "name"]) el[key + "name"].textContent = f.def.name;
    }
    var pk = key + "w";
    if (last[pk] !== wins) {
      last[pk] = wins;
      var host = el[key + "pips"];
      if (host) {
        host.textContent = "";
        for (var i = 0; i < R.roundsToWin; i++) {
          var d = document.createElement("span");
          d.className = "pip" + (i < wins ? " on" : "");
          host.appendChild(d);
        }
      }
    }
  }

  // --------------------------------------------------- keyboard menu nav
  function menuKey(key) {
    var st = INK.Game.getState();
    var onTitle = !el.title.classList.contains("hidden");
    var onDiff = !el.diff.classList.contains("hidden");
    var onSel = !el.select.classList.contains("hidden");
    var onOver = !el.over.classList.contains("hidden");

    if (onTitle) {
      if (key === "Enter" || key === " ") {
        snd("confirm");
        toDiff();
        return true;
      }
      return false;
    }
    if (onDiff) {
      if (key === "ArrowLeft" || key === "a") {
        diffIdx = (diffIdx + 2) % 3;
        paintDiff();
        snd("select");
        return true;
      }
      if (key === "ArrowRight" || key === "d") {
        diffIdx = (diffIdx + 1) % 3;
        paintDiff();
        snd("select");
        return true;
      }
      if (key === "Enter" || key === " ") {
        pick.diff = ["easy", "hard", "impossible"][diffIdx];
        snd("confirm");
        toSelect();
        return true;
      }
      if (key === "Escape") {
        toTitle();
        return true;
      }
      return false;
    }
    if (onSel) {
      if (key === "ArrowLeft" || key === "a") {
        selIdx = (selIdx + INK.fighters.length - 1) % INK.fighters.length;
        paintRoster();
        snd("select");
        return true;
      }
      if (key === "ArrowRight" || key === "d") {
        selIdx = (selIdx + 1) % INK.fighters.length;
        paintRoster();
        snd("select");
        return true;
      }
      if (key === "Enter" || key === " ") {
        confirmFighter();
        return true;
      }
      if (key === "Escape") {
        toDiff();
        return true;
      }
      return false;
    }
    if (onOver) {
      if (key === "Enter" || key === " ") {
        snd("confirm");
        hideOverlays();
        show(el.hud);
        INK.Game.startMatch(pick.fighter, pick.cpu, pick.diff);
        return true;
      }
      return false;
    }
    return false;
  }

  INK.HUD = {
    init: init,
    update: update,
    showMenu: showMenu,
    hideOverlays: hideOverlays,
    showMatchOver: showMatchOver,
    showPause: showPause,
    hidePause: hidePause,
    menuKey: menuKey,
    pickCpu: pickCpu,
    pick: pick,
  };
})();
