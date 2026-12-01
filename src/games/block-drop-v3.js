// V3 changes awards, not physics: old saves keep the exact v2 engine.
import * as previous from "./block-drop-v2.js";
import { DROP } from "./block-drop-engine.js";

export const {
  INPUTS,
  MODES,
  rankedDrop,
  handling,
  customRules,
  defaultHandling,
  defaultCustom,
  metrics,
  clearInput,
  insertGarbage,
} = previous;

export function awardFor({ lines, kind, combo, chain, perfect, level }) {
  const base =
    (kind === "full"
      ? [400, 900, 1400, 2000]
      : kind === "mini"
        ? [100, 250, 500]
        : [0, 100, 300, 500, 800])[lines] ?? 0;
  const difficult = lines === 4 || (kind !== "none" && lines > 0);
  return (
    (base * (difficult && chain > 1 ? 1.5 : 1) +
      100 * Math.max(0, combo) +
      (perfect ? 2000 : 0)) *
    level
  );
}
export function attack({ lines, kind, combo, chain, perfect } = {}) {
  if (!lines) return 0;
  const base =
    (kind === "full"
      ? [0, 2, 5, 7]
      : kind === "mini"
        ? [0, 0, 1]
        : [0, 0, 1, 2, 4])[lines] ?? 0;
  const difficult = lines === 4 || kind !== "none";
  const b2b = difficult
    ? chain >= 7
      ? 3
      : chain >= 4
        ? 2
        : chain >= 2
          ? 1
          : 0
    : 0;
  return (
    base +
    b2b +
    (combo > 0 ? Math.min(8, 1 + Math.floor(combo / 2)) : 0) +
    (perfect ? 8 : 0)
  );
}
export function create(game, difficulty, seed, _version = 3, options) {
  return { ...previous.create(game, difficulty, seed, 2, options), version: 3 };
}
function awarded(s, before, level, oldAward, onLock) {
  if (s.moves === before || s.lastAward === oldAward) return;
  const gain = awardFor({ ...s.lastAward, level });
  s.score += gain - s.lastGain;
  s.lastGain = gain;
  // A callback is transient. It never becomes part of a save or input log.
  onLock?.({
    ...s.lastAward,
    gain,
    tick: s.ticks,
    lock: s.moves,
    cells: s.lastLock.map((cell) => [...cell]),
    rows: [...s.lastClear],
  });
}
export function advanceDrop(s, target, onLock) {
  if (!Number.isSafeInteger(target) || target < s.ticks || target > 4320000)
    throw Error("Invalid Block Drop tick.");
  while (s.ticks < target && s.status === "playing") {
    const before = s.moves,
      level = s.level,
      oldAward = s.lastAward;
    previous.advanceDrop(s, s.ticks + 1);
    awarded(s, before, level, oldAward, onLock);
  }
  return s;
}
export function apply(s, event, onLock) {
  if (
    s.status !== "playing" ||
    event.type !== "drop-input" ||
    !INPUTS.includes(event.input) ||
    !Number.isSafeInteger(event.tick) ||
    event.tick < s.ticks
  )
    return false;
  advanceDrop(s, event.tick, onLock);
  const before = s.moves,
    level = s.level,
    oldAward = s.lastAward;
  const result = previous.apply(s, event);
  awarded(s, before, level, oldAward, onLock);
  return result;
}
export function validate(s) {
  if (s.version !== 3) throw Error("Invalid Block Drop version.");
  return previous.validate(s);
}
export function replayDrop(
  difficulty,
  seed,
  events,
  finalTick,
  duration,
  format,
  options,
) {
  if (
    !rankedDrop(difficulty) ||
    format !== "block-drop-v3" ||
    !Array.isArray(events) ||
    events.length > 20000 ||
    !Number.isSafeInteger(finalTick) ||
    finalTick < 1 ||
    finalTick > DROP.maxTicks ||
    !Number.isFinite(duration) ||
    duration < 0 ||
    duration > 7200000 ||
    (finalTick * 1000) / 60 > duration + 250
  )
    throw Error("Invalid Block Drop replay limits.");
  const s = create("block-drop", difficulty, seed, 3, { handling: options });
  for (const item of events) {
    if (
      !Array.isArray(item) ||
      item.length !== 2 ||
      !Number.isSafeInteger(item[0]) ||
      item[0] < s.ticks ||
      item[0] > finalTick ||
      !Number.isInteger(item[1]) ||
      !INPUTS[item[1]] ||
      !apply(s, { type: "drop-input", tick: item[0], input: INPUTS[item[1]] })
    )
      throw Error("Invalid Block Drop action.");
  }
  advanceDrop(s, finalTick);
  if (s.status === "playing" || s.ticks !== finalTick)
    throw Error("Block Drop has not ended at this tick.");
  return {
    ...metrics(s),
    elapsed_ms: Math.max(1, Math.round((finalTick * 1000) / 60)),
  };
}
