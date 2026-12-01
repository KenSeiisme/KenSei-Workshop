import assert from "node:assert/strict";
import {
  advanceDrop,
  apply,
  awardFor,
  create,
  defaultCustom,
  defaultHandling,
  handling,
  INPUTS,
  insertGarbage,
  replayDrop,
  validate,
} from "../../src/games/block-drop-v2.js";
import {
  attack,
  createRound,
  resolveWindow,
  ROUND_TICKS,
} from "../../src/games/block-versus-engine.js";

const mode = (name, options) => create("block-drop", name, 90, 2, options);
const move = (state, input, tick = state.ticks) =>
  apply(state, { type: "drop-input", input, tick });
const practice = mode("practice");
const initial = structuredClone(practice.piece);
advanceDrop(practice, 600);
assert.deepEqual(practice.piece, initial);
assert(practice.queue.length >= 5);
assert(move(practice, "hold"));
assert(!move(practice, "hold"));
assert(move(practice, "hard"));
assert(!practice.holdUsed);
validate(practice);
assert.throws(() => handling({ ...defaultHandling, sdf: 41 }), /handling/);
assert.throws(
  () => mode("custom", { custom: { ...defaultCustom, lines: 1, seconds: 1 } }),
  /custom/,
);
const custom = mode("custom", {
  custom: { ...defaultCustom, hold: false, ghost: false },
});
assert(!move(custom, "hold"));

const score = mode("score");
score.board.fill(0);
score.piece = { id: 0, x: 3, y: 0, rotation: 0 };
for (const x of [0, 1, 2, 7, 8, 9]) score.board[230 + x] = 2;
move(score, "hard");
assert.deepEqual(score.lastClear, [19]);
assert(score.lastAward.perfect && score.score >= 2100);
assert.equal(
  awardFor({
    lines: 2,
    kind: "full",
    chain: 2,
    perfect: false,
    combo: 1,
    level: 2,
  }),
  3700,
);
assert(
  awardFor({
    lines: 1,
    kind: "mini",
    chain: 1,
    perfect: false,
    combo: 0,
    level: 1,
  }) < 800,
);

const events = [
  [1, INPUTS.indexOf("left-down")],
  [18, INPUTS.indexOf("left-up")],
  [19, INPUTS.indexOf("flip")],
  [21, INPUTS.indexOf("hard")],
];
const run = (fps) => {
  const state = mode("score", {
    handling: { ...defaultHandling, das: 3, arr: 0 },
  });
  let at = 0;
  for (let frame = 1; state.status === "playing"; frame++) {
    const next = Math.min(7200, Math.floor((frame * 60) / fps));
    while (at < events.length && events[at][0] <= next) {
      const [tick, index] = events[at++];
      assert(move(state, INPUTS[index], tick));
    }
    advanceDrop(state, next);
  }
  return state;
};
const state = run(60);
for (const fps of [30, 120, 144]) assert.deepEqual(run(fps), state);
assert.deepEqual(
  replayDrop(
    "score",
    90,
    events.filter(([tick]) => tick <= state.ticks),
    state.ticks,
    state.ticks / 0.06,
    "block-drop-v2",
    state.handling,
  ).score,
  state.score,
);
assert.throws(() =>
  replayDrop("practice", 90, [], state.ticks, 5000, "block-drop-v2"),
);
assert.throws(() => replayDrop("score", 90, [], 2, 33, "block-drop-v2"));

const round = createRound(31, [defaultHandling, defaultHandling]);
assert.deepEqual(round.boards[0].queue, round.boards[1].queue);
const hard = INPUTS.indexOf("hard");
assert.throws(() =>
  resolveWindow(round, [Array.from({ length: 9 }, () => [2, hard]), []], 60),
);
assert.equal(resolveWindow(round, [[[2, hard]], [[2, hard]]], 60).winner, null);
assert.deepEqual(round.boards[0], round.boards[1]);
insertGarbage(round.boards[0], [3, 6]);
assert.deepEqual(
  round.boards[0].board.slice(-10),
  [8, 8, 8, 8, 8, 8, 0, 8, 8, 8],
);
assert(
  attack({ lines: 4, kind: "none", chain: 1, combo: 0, perfect: false }) >= 4,
);
round.tick = ROUND_TICKS - 1;
for (const board of round.boards) board.ticks = round.tick;
assert.equal(resolveWindow(round, [[], []], ROUND_TICKS).winner, "draw");
console.log(
  "PASS Block Drop v2 rules, fixed-step replay at 30/60/120/144Hz, settings, score, and friend battle inputs.",
);
