// The server advances two boards only when both input windows are complete.
import {
  create,
  advanceDrop,
  apply,
  handling,
  INPUTS,
  insertGarbage,
} from "./block-drop-v2.js";

export const WINDOW = 15;
export const ROUND_TICKS = 18000;
export const BATCH_LIMIT = 48;

export function attack(award) {
  if (!award?.lines) return 0;
  const { lines, kind, chain, combo, perfect } = award;
  const base =
    (kind === "full"
      ? [0, 2, 4, 6]
      : kind === "mini"
        ? [0, 0, 1]
        : [0, 0, 1, 2, 4])[lines] ?? 0;
  return (
    base +
    Number(chain > 1) +
    Math.min(4, Math.floor((combo + 1) / 2)) +
    (perfect ? 6 : 0)
  );
}
export function createRound(seed, handles) {
  return {
    seed,
    rng: (seed ^ 0xb9ae1031) >>> 0 || 1,
    tick: 0,
    winner: null,
    boards: handles.map((value) =>
      create("block-drop", "classic", seed, 2, { handling: handling(value) }),
    ),
    incoming: [[], []],
  };
}
export function releaseInputs(round) {
  for (const board of round.boards) {
    board.held = { left: false, right: false, down: false };
    board.horizontal = 0;
    board.repeatAt = board.ticks;
  }
}
export function validBatch(events, tick, through) {
  if (!Array.isArray(events) || events.length > BATCH_LIMIT)
    throw Error("Invalid input batch.");
  let last = tick + 1,
    atTick = 0;
  for (const event of events) {
    if (
      !Array.isArray(event) ||
      event.length !== 2 ||
      !Number.isSafeInteger(event[0]) ||
      event[0] < last ||
      event[0] > through ||
      !Number.isInteger(event[1]) ||
      !INPUTS[event[1]]
    )
      throw Error("Invalid input batch.");
    atTick = event[0] === last ? atTick + 1 : 1;
    if (atTick > 8) throw Error("Invalid input batch.");
    last = event[0];
  }
}
function hole(round) {
  let x = round.rng >>> 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  round.rng = x >>> 0;
  return Math.floor((round.rng * 10) / 4294967296);
}
export function resolveWindow(round, batches, through) {
  if (
    through !== Math.min(ROUND_TICKS, round.tick + WINDOW) ||
    round.winner !== null
  )
    throw Error("Invalid round window.");
  const pointers = [0, 0];
  for (const batch of batches) validBatch(batch, round.tick, through);
  for (let tick = round.tick + 1; tick <= through; tick++) {
    const output = [0, 0];
    function landed(board, side, previous) {
      if (board.moves === previous || board.status !== "playing") return;
      let sent = attack(board.lastAward);
      const pending = round.incoming[side];
      const cancelled = Math.min(sent, pending.length);
      pending.splice(0, cancelled);
      sent -= cancelled;
      output[side] += sent;
      if (!board.lastClear.length && pending.length)
        insertGarbage(board, pending.splice(0, 8));
    }
    for (const [side, board] of round.boards.entries()) {
      const before = board.moves;
      advanceDrop(board, tick);
      landed(board, side, before);
      while (
        pointers[side] < batches[side].length &&
        batches[side][pointers[side]][0] === tick
      ) {
        const [, action] = batches[side][pointers[side]++];
        const before = board.moves;
        apply(board, { type: "drop-input", tick, input: INPUTS[action] });
        landed(board, side, before);
      }
    }
    for (const [side, amount] of output.entries()) {
      const pending = round.incoming[1 - side];
      for (let n = 0; n < amount; n++) pending.push(hole(round));
    }
    round.tick = tick;
    const lost = round.boards.map((board) => board.status === "lost");
    if (lost[0] || lost[1] || tick === ROUND_TICKS) {
      round.winner = lost[0] === lost[1] ? "draw" : lost[0] ? 1 : 0;
      break;
    }
  }
  return round;
}
