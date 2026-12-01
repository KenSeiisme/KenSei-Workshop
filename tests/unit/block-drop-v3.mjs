import assert from "node:assert/strict";
import * as v3 from "../../src/games/block-drop-v3.js";
import { create as oldCreate } from "../../src/games/block-drop-v2.js";
import {
  createRound,
  resolveWindow,
} from "../../src/games/block-versus-engine.js";
import { pieceCells } from "../../src/games/block-drop-engine.js";
import {
  create,
  gameVersion,
  replay,
  validateSave,
} from "../../src/games/engine.js";
const make = () => v3.create("block-drop", "classic", 71);
const move = (s, input = "hard", tick = s.ticks) =>
  v3.apply(s, { type: "drop-input", input, tick });
function setup(s, kind, lines, perfect = false) {
  s.board.fill(0);
  s.status = "playing";
  s.endReason = null;
  s.piece =
    kind === "none"
      ? { id: 0, x: 3, y: 16, rotation: 1 }
      : { id: 5, x: 3, y: 17, rotation: lines > 1 ? 1 : 0 };
  s.lastRotation = kind === "none" ? null : { dir: 1, kick: 0 };
  const cells = pieceCells(s.piece.id, s.piece.rotation).map(([x, y]) => [
    x + s.piece.x,
    y + s.piece.y,
  ]);
  for (let y = 20 - lines; y < 20; y++)
    for (let x = 0; x < 10; x++)
      if (!cells.some((p) => p[0] === x && p[1] === y))
        s.board[(y + 4) * 10 + x] = 2;
  if (kind !== "none") {
    const corners =
      kind === "full"
        ? [
            [3, 17],
            [5, 17],
            [5, 19],
          ]
        : [
            [3, 17],
            [3, 19],
            [5, 19],
          ];
    for (const [x, y] of corners)
      if (!cells.some((p) => p[0] === x && p[1] === y))
        s.board[(y + 4) * 10 + x] = 2;
  }
  if (!perfect) s.board[40] = 2;
  // Stop the I at the floor, and the T at its three-corner pocket.
  return s;
}
assert.equal(gameVersion("block-drop"), 3);
for (const [kind, scores, attacks] of [
  ["none", [0, 100, 300, 500, 800], [0, 0, 1, 2, 4]],
  ["full", [400, 900, 1400, 2000], [0, 2, 5, 7]],
  ["mini", [100, 250, 500], [0, 0, 1]],
])
  for (let lines = 0; lines < scores.length; lines++) {
    const a = { kind, lines, combo: 0, chain: 1, perfect: false, level: 3 };
    assert.equal(v3.awardFor(a), scores[lines] * 3);
    assert.equal(v3.attack(a), attacks[lines]);
  }
for (const [combo, expected] of [
  [0, 0],
  [1, 1],
  [2, 2],
  [3, 2],
  [4, 3],
  [6, 4],
  [8, 5],
  [10, 6],
  [12, 7],
  [14, 8],
  [100, 8],
]) {
  const a = {
    kind: "none",
    lines: 1,
    combo,
    chain: 0,
    perfect: false,
    level: 2,
  };
  assert.equal(v3.attack(a), expected);
  assert.equal(v3.awardFor(a), 200 + 200 * combo);
}
for (const [chain, extra] of [
  [1, 0],
  [2, 1],
  [3, 1],
  [4, 2],
  [6, 2],
  [7, 3],
]) {
  assert.equal(
    v3.attack({ kind: "full", lines: 2, combo: 0, chain, perfect: false }),
    5 + extra,
  );
  assert.equal(
    v3.awardFor({
      kind: "full",
      lines: 2,
      combo: 0,
      chain,
      perfect: false,
      level: 1,
    }),
    chain === 1 ? 1400 : 2100,
  );
}
// Exercise actual T pockets: three corners, front orientation and fifth kick.
for (const [kind, lines] of [
  ["full", 0],
  ["full", 1],
  ["full", 2],
  ["full", 3],
  ["mini", 0],
  ["mini", 1],
  ["mini", 2],
]) {
  const s = setup(make(), kind, lines);
  move(s);
  assert.equal(
    s.lastAward.kind,
    kind,
    JSON.stringify({ kind, lines, award: s.lastAward }),
  );
  assert.equal(s.lastAward.lines, lines);
}
const fifth = setup(make(), "mini", 1);
fifth.lastRotation.kick = 4;
move(fifth);
assert.equal(fifth.lastAward.kind, "full");
const nonRotation = setup(make(), "full", 1);
nonRotation.lastRotation = null;
move(nonRotation);
assert.equal(nonRotation.lastAward.kind, "none");
const s = make(),
  events = [];
for (const [kind, lines] of [
  ["none", 4],
  ["none", 0],
  ["full", 1],
  ["none", 1],
  ["none", 0],
]) {
  setup(s, kind, lines);
  move(s);
  events.push({ ...s.lastAward });
}
assert.deepEqual(
  events.map((e) => e.chain),
  [1, 1, 2, 0, 0],
);
assert.deepEqual(
  events.map((e) => e.combo),
  [0, -1, 0, 1, -1],
);
const pc = setup(make(), "none", 4, true);
move(pc);
assert(pc.lastAward.perfect);
assert.equal(pc.lastGain, 2800);
assert.equal(v3.attack(pc.lastAward), 12);
const legacy = oldCreate("block-drop", "classic", 71);
assert.equal(legacy.version, 2);
assert.equal(create("block-drop", "classic", 71).version, 3);
validateSave({
  game: "block-drop",
  difficulty: "classic",
  state: make(),
  elapsed: 0,
  best: null,
});
// Every lock in one server window survives, and attacks enqueue simultaneously.
const battle = createRound(71, [v3.defaultHandling, v3.defaultHandling], 3);
for (const b of battle.boards) setup(b, "none", 4, true);
battle.incoming[0] = [1, 2, 3];
const hard = v3.INPUTS.indexOf("hard");
resolveWindow(battle, [[[1, hard]], [[1, hard]]], 60);
assert.equal(battle.events.length, 2);
assert.deepEqual(
  battle.events.map((e) => [e.attack, e.blocked, e.sent]),
  [
    [12, 3, 9],
    [12, 0, 12],
  ],
);
assert.deepEqual(
  battle.incoming.map((p) => p.length),
  [12, 9],
);
resolveWindow(
  battle,
  [
    [
      [61, hard],
      [62, hard],
    ],
    [[61, hard]],
  ],
  120,
);
assert.equal(battle.events.length, 3);
assert.equal(new Set(battle.events.map((e) => e.side + ":" + e.lock)).size, 3);
assert.equal(battle.incoming[0].length, 0);
assert.equal(battle.incoming[1].length, 1);
const log = [
  [1, v3.INPUTS.indexOf("left-down")],
  [18, v3.INPUTS.indexOf("left-up")],
  [20, hard],
];
const atFPS = (fps) => {
  const state = v3.create("block-drop", "score", 71),
    observations = [];
  let index = 0;
  for (let time = 0; time <= 120000 + 1000 / fps; time += 1000 / fps) {
    const tick = Math.min(7200, Math.floor((time * 60) / 1000));
    while (index < log.length && log[index][0] <= tick) {
      const [t, a] = log[index++];
      v3.apply(
        state,
        { type: "drop-input", tick: t, input: v3.INPUTS[a] },
        (e) => observations.push(e),
      );
    }
    v3.advanceDrop(state, tick, (e) => observations.push(e));
  }
  return { state, observations };
};
const baseline = atFPS(60);
for (const fps of [30, 120, 144]) assert.deepEqual(atFPS(fps), baseline);
assert.equal(
  replay("block-drop", "score", 71, log, 7200, 120000, "block-drop-v3", 3)
    .score,
  baseline.state.score,
);
assert.throws(() =>
  v3.replayDrop("score", 71, log, 7200, 120000, "block-drop-v2"),
);
assert.throws(() => v3.validate({ ...make(), version: 2 }));
console.log(
  "PASS Block Drop v3 awards, actual T/Mini pockets, chains, perfect clear, simultaneous attacks, multiple lock events and 30/60/120/144 Hz replay.",
);
