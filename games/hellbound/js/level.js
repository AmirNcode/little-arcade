/* HELLBOUND — level.js
 * The arena. A 24x24 tile grid: solid outer wall, scattered pillars for cover,
 * wide open lanes so you can kite a horde in circles.
 * Digits pick the wall texture; '.' is open floor.
 * Attaches to window.HELL.Level.
 */
(function () {
  "use strict";
  var HELL = (window.HELL = window.HELL || {});

  var ROWS = [
    "444444444444444444444444",
    "4......................4",
    "4..111..........111....4",
    "4....1..............1..4",
    "4......................4",
    "4.......22....22.......4",
    "4.......22....22.......4",
    "4......................4",
    "4..3................3..4",
    "4..3................3..4",
    "4......................4",
    "4.......22....22.......4",
    "4.......22....22.......4",
    "4......................4",
    "4..3................3..4",
    "4..3................3..4",
    "4......................4",
    "4.......22....22.......4",
    "4.......22....22.......4",
    "4......................4",
    "4....1..............1..4",
    "4..111..........111....4",
    "4......................4",
    "444444444444444444444444",
  ];

  var W = ROWS[0].length,
    H = ROWS.length;

  // flat Int8 grid for fast lookups
  var grid = new Int8Array(W * H);
  for (var y = 0; y < H; y++) {
    for (var x = 0; x < W; x++) {
      var ch = ROWS[y][x];
      grid[y * W + x] = ch === "." ? 0 : parseInt(ch, 10);
    }
  }

  // map value -> texture name in HELL.ArtTex.tex
  var TEXNAME = {
    1: "techwall",
    2: "bloodbrick",
    3: "hellstone",
    4: "skullwall",
    5: "door",
  };

  function at(x, y) {
    if (x < 0 || y < 0 || x >= W || y >= H) return 4; // out of bounds is solid
    return grid[(y | 0) * W + (x | 0)];
  }
  function solid(x, y) {
    return at(x, y) !== 0;
  }
  /* circle-vs-grid test used for movement and spawning */
  function blocked(x, y, r) {
    return (
      solid(x - r, y - r) ||
      solid(x + r, y - r) ||
      solid(x - r, y + r) ||
      solid(x + r, y + r) ||
      solid(x, y)
    );
  }

  // Places demons can appear: spread around the arena, never on top of cover.
  var SPAWNS = [
    [3.5, 3.5], [12.5, 2.5], [20.5, 3.5],
    [2.5, 8.5], [21.5, 8.5],
    [2.5, 12.5], [21.5, 12.5],
    [2.5, 16.5], [21.5, 16.5],
    [3.5, 20.5], [12.5, 21.5], [20.5, 20.5],
    [7.5, 9.5], [16.5, 9.5], [7.5, 16.5], [16.5, 16.5],
  ].filter(function (p) {
    return !blocked(p[0], p[1], 0.35);
  });

  HELL.Level = {
    W: W,
    H: H,
    grid: grid,
    rows: ROWS,
    at: at,
    solid: solid,
    blocked: blocked,
    texName: function (v) {
      return TEXNAME[v] || "techwall";
    },
    spawns: SPAWNS,
    playerStart: { x: 12.5, y: 19.5, dirX: 0, dirY: -1 },
  };
})();
