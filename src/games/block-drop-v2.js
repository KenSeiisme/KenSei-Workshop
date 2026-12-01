import {
  fits,
  occupied,
  wallKicks,
  clearInput,
  create as createLegacy,
  metrics,
  DROP,
  INPUTS as LEGACY_INPUTS,
} from "./block-drop-engine.js";

export const INPUTS = [...LEGACY_INPUTS, "flip"];
export const MODES = {
  classic: { label: "Classic" },
  sprint: { label: "40-line Sprint" },
  score: { label: "120-second Score Attack" },
  practice: { label: "Practice" },
  custom: { label: "Custom" },
};
export const rankedDrop = (mode) =>
  ["classic", "sprint", "score"].includes(mode);
export const defaultHandling = Object.freeze({
  das: 10,
  arr: 3,
  dcd: 0,
  sdf: 30,
});
export const defaultCustom = Object.freeze({
  gravity: 60,
  lock: 30,
  level: 1,
  lines: 0,
  seconds: 0,
  hold: true,
  ghost: true,
  next: 5,
});
const integer = (n, a, b) => Number.isSafeInteger(n) && n >= a && n <= b;
export function handling(input = defaultHandling) {
  if (
    !input ||
    !integer(input.das, 0, 18) ||
    !integer(input.arr, 0, 6) ||
    !integer(input.dcd, 0, 6) ||
    !integer(input.sdf, 1, 40)
  )
    throw Error("Invalid Block Drop handling.");
  const { das, arr, dcd, sdf } = input;
  return { das, arr, dcd, sdf };
}
export function customRules(input = defaultCustom) {
  if (
    !input ||
    !integer(input.gravity, 0, 600) ||
    !integer(input.lock, 0, 180) ||
    !integer(input.level, 1, 15) ||
    !integer(input.lines, 0, 200) ||
    !integer(input.seconds, 0, 600) ||
    (input.lines && input.seconds) ||
    typeof input.hold !== "boolean" ||
    typeof input.ghost !== "boolean" ||
    !integer(input.next, 1, 5)
  )
    throw Error("Invalid custom Block Drop rules.");
  const { gravity, lock, level, lines, seconds, hold, ghost, next } = input;
  return { gravity, lock, level, lines, seconds, hold, ghost, next };
}
function rulesFor(mode, custom) {
  if (mode === "custom") return customRules(custom);
  if (mode === "practice") return { ...defaultCustom, gravity: 0 };
  if (mode === "sprint") return { ...defaultCustom, lines: 40 };
  if (mode === "score") return { ...defaultCustom, seconds: 120 };
  return { ...defaultCustom };
}

const FLIP_KICKS = [
  [
    [0, 0],
    [0, 1],
    [1, 1],
    [-1, 1],
    [1, 0],
    [-1, 0],
  ],
  [
    [0, 0],
    [1, 0],
    [1, 2],
    [1, 1],
    [0, 2],
    [0, 1],
  ],
  [
    [0, 0],
    [0, -1],
    [-1, -1],
    [1, -1],
    [-1, 0],
    [1, 0],
  ],
  [
    [0, 0],
    [-1, 0],
    [-1, 2],
    [-1, 1],
    [0, 2],
    [0, 1],
  ],
];
function random(s, n) {
  let x = s.rng >>> 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  s.rng = x >>> 0;
  return Math.floor((s.rng * n) / 4294967296);
}
function supply(s) {
  if (s.queue.length >= 5) return;
  const bag = [0, 1, 2, 3, 4, 5, 6];
  for (let i = 6; i > 0; i--) {
    const j = random(s, i + 1);
    [bag[i], bag[j]] = [bag[j], bag[i]];
  }
  s.queue.push(...bag);
}
function spawn(s, id) {
  if (id === undefined) {
    supply(s);
    id = s.queue.shift();
    supply(s);
  }
  s.piece = { id, x: id === 3 ? 4 : 3, y: -2, rotation: 0 };
  s.gravity = 0;
  s.grounded = null;
  s.lockResets = 0;
  s.lastRotation = null;
  cutRepeat(s);
  if (!fits(s, s.piece)) topOut(s);
}
function topOut(s) {
  s.status = "lost";
  s.endReason = "top-out";
}
export function create(game, difficulty, seed, _version = 2, options = {}) {
  if (!Object.hasOwn(MODES, difficulty))
    throw Error("Invalid Block Drop game.");
  const state = createLegacy(game, "classic", seed);
  const config = rulesFor(difficulty, options.custom);
  const s = {
    ...state,
    difficulty,
    version: 2,
    config,
    handling: handling(options.handling),
    level: config.level,
    combo: -1,
    backToBack: 0,
    lastRotation: null,
    lastAward: null,
    endReason: null,
  };
  supply(s);
  return s;
}
function cutRepeat(s) {
  if (s.horizontal) s.repeatAt = Math.max(s.repeatAt, s.ticks + s.handling.dcd);
}
function move(s, dx, dy) {
  const next = { ...s.piece, x: s.piece.x + dx, y: s.piece.y + dy };
  if (!fits(s, next)) return false;
  s.piece = next;
  if (dx) {
    s.lastRotation = null;
    resetLock(s);
  }
  return true;
}
function resetLock(s) {
  if (s.grounded !== null && s.lockResets < 15) {
    s.grounded = s.ticks;
    s.lockResets++;
  }
}
function rotate(s, dir) {
  if (s.piece.id === 3) return;
  const from = s.piece.rotation,
    to = (from + dir + 4) % 4;
  const kicks = dir === 2 ? FLIP_KICKS[from] : wallKicks(s.piece.id, from, to);
  for (const [i, [x, y]] of kicks.entries()) {
    const p = { ...s.piece, x: s.piece.x + x, y: s.piece.y - y, rotation: to };
    if (!fits(s, p)) continue;
    s.piece = p;
    s.lastRotation = { kick: i, dir };
    resetLock(s);
    cutRepeat(s);
    return;
  }
}
function spin(s) {
  if (s.piece.id !== 5 || !s.lastRotation) return "none";
  const { x, y, rotation } = s.piece;
  const corner = [
    [0, 0],
    [2, 0],
    [2, 2],
    [0, 2],
  ].map(([a, b]) => {
    const col = x + a,
      row = y + b;
    return (
      col < 0 ||
      col >= 10 ||
      row < -4 ||
      row >= 20 ||
      Boolean(s.board[(row + 4) * 10 + col])
    );
  });
  if (corner.filter(Boolean).length < 3) return "none";
  return (corner[rotation] && corner[(rotation + 1) % 4]) ||
    (s.lastRotation.dir !== 2 && s.lastRotation.kick === 4)
    ? "full"
    : "mini";
}
export function awardFor({ lines, kind, combo, chain, perfect, level }) {
  const base =
    (kind === "full"
      ? [400, 800, 1200, 1600]
      : kind === "mini"
        ? [100, 200, 400]
        : [0, 100, 300, 500, 800])[lines] ?? 0;
  return (
    (base *
      (chain > 1 && (lines === 4 || (kind !== "none" && lines > 0)) ? 1.5 : 1) +
      Math.max(0, combo) * 50 +
      (perfect ? 2000 : 0)) *
    level
  );
}
function lock(s) {
  const cells = occupied(s);
  s.lastLock = cells;
  s.lastClear = [];
  s.moves++;
  if (cells.every(([, y]) => y < 0)) {
    topOut(s);
    return;
  }
  let kind = spin(s);
  for (const [x, y] of cells) s.board[(y + 4) * 10 + x] = s.piece.id + 1;
  const remaining = [];
  for (let y = -4; y < 20; y++) {
    const row = s.board.slice((y + 4) * 10, (y + 5) * 10);
    if (row.every(Boolean)) s.lastClear.push(y);
    else remaining.push(...row);
  }
  const lines = s.lastClear.length;
  if (kind === "mini" && lines >= 3) kind = "full";
  s.combo = lines ? s.combo + 1 : -1;
  if (lines)
    s.backToBack = lines === 4 || kind !== "none" ? s.backToBack + 1 : 0;
  s.board = [...Array(lines * 10).fill(0), ...remaining];
  const perfect = lines > 0 && !s.board.some(Boolean);
  s.lastAward = { lines, kind, combo: s.combo, chain: s.backToBack, perfect };
  s.lastGain = awardFor({ ...s.lastAward, level: s.level });
  s.score += s.lastGain;
  s.lines += lines;
  s.level =
    s.config.level + (s.difficulty === "sprint" ? 0 : Math.floor(s.lines / 10));
  if (s.config.lines && s.lines >= s.config.lines) {
    s.status = "won";
    s.endReason = "lines";
    return;
  }
  s.holdUsed = false;
  spawn(s);
}
function gravity(s) {
  return rankedDrop(s.difficulty)
    ? Math.max(6, 60 - (s.level - 1) * 5)
    : s.config.gravity;
}
export function advanceDrop(s, target) {
  if (!Number.isSafeInteger(target) || target < s.ticks || target > 4320000)
    throw Error("Invalid Block Drop tick.");
  while (s.ticks < target && s.status === "playing") {
    s.ticks++;
    if (s.config.seconds && s.ticks >= s.config.seconds * 60) {
      s.status = "won";
      s.endReason = "time";
      break;
    }
    if (s.horizontal && s.ticks >= s.repeatAt) {
      if (s.handling.arr) move(s, s.horizontal, 0);
      else while (move(s, s.horizontal, 0)) {}
      s.repeatAt = s.ticks + (s.handling.arr || 1);
    }
    const interval = gravity(s);
    if (s.held.down || interval) {
      const normal = interval || 60;
      s.gravity += s.held.down ? s.handling.sdf : 1;
      while (s.gravity >= normal) {
        if (!move(s, 0, 1)) {
          s.gravity = 0;
          break;
        }
        s.gravity -= normal;
        if (s.held.down) s.score++;
      }
    }
    if (!fits(s, { ...s.piece, y: s.piece.y + 1 })) {
      if (s.grounded === null) s.grounded = s.ticks;
      if (s.ticks - s.grounded >= s.config.lock && (interval || s.held.down))
        lock(s);
    } else s.grounded = null;
  }
  return s;
}
export function apply(s, e) {
  if (
    s.status !== "playing" ||
    e.type !== "drop-input" ||
    !INPUTS.includes(e.input) ||
    !Number.isSafeInteger(e.tick) ||
    e.tick < s.ticks
  )
    return false;
  advanceDrop(s, e.tick);
  if (s.status !== "playing") return false;
  const [key, edge] = e.input.split("-");
  if (edge) {
    const down = edge === "down";
    if (s.held[key] === down) return false;
    s.held[key] = down;
    if (key === "down") return true;
    const direction = key === "left" ? -1 : 1;
    if (down) {
      s.horizontal = direction;
      move(s, direction, 0);
      s.repeatAt = s.ticks + s.handling.das;
    } else if (s.horizontal === direction) {
      s.horizontal = s.held.left ? -1 : s.held.right ? 1 : 0;
      s.repeatAt = s.ticks + s.handling.das;
    }
    return true;
  }
  if (key === "cw" || key === "ccw" || key === "flip") {
    rotate(s, key === "cw" ? 1 : key === "ccw" ? -1 : 2);
    return true;
  }
  if (key === "hard") {
    while (move(s, 0, 1)) s.score += 2;
    lock(s);
    return true;
  }
  if (!s.config.hold || s.holdUsed) return false;
  const id = s.piece.id,
    old = s.hold;
  s.hold = id;
  spawn(s, old ?? undefined);
  s.holdUsed = true;
  return true;
}
export function insertGarbage(state, holes) {
  if (!holes.length) return;
  const cut = holes.length * 10;
  if (state.board.slice(0, cut).some(Boolean)) {
    topOut(state);
    return;
  }
  state.board = state.board
    .slice(cut)
    .concat(
      holes.flatMap((hole) =>
        Array.from({ length: 10 }, (_, index) => (index === hole ? 0 : 8)),
      ),
    );
  if (!fits(state, state.piece)) topOut(state);
}

export { metrics, clearInput };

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
    format !== "block-drop-v2" ||
    !Array.isArray(events) ||
    events.length > 20000 ||
    !integer(finalTick, 1, DROP.maxTicks) ||
    !Number.isFinite(duration) ||
    duration < 0 ||
    duration > 7200000 ||
    (finalTick * 1000) / 60 > duration + 250
  )
    throw Error("Invalid Block Drop replay limits.");
  const s = create("block-drop", difficulty, seed, 2, { handling: options });
  for (const item of events) {
    if (
      !Array.isArray(item) ||
      item.length !== 2 ||
      !integer(item[0], s.ticks, finalTick) ||
      !integer(item[1], 0, INPUTS.length - 1) ||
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

export function validate(s) {
  handling(s.handling);
  const cfg = rulesFor(s.difficulty, s.config);
  if (
    Object.keys(defaultCustom).some((k) => s.config?.[k] !== cfg[k]) ||
    !Array.isArray(s.board) ||
    s.board.length !== 240 ||
    !s.board.every((n) => integer(n, 0, 8)) ||
    !Array.isArray(s.queue) ||
    !integer(s.queue.length, 5, 11) ||
    !s.queue.every((n) => integer(n, 0, 6)) ||
    !s.piece ||
    !integer(s.piece.id, 0, 6) ||
    !integer(s.piece.rotation, 0, 3) ||
    !integer(s.piece.x, -3, 9) ||
    !integer(s.piece.y, -4, 19) ||
    !(s.hold === null || integer(s.hold, 0, 6)) ||
    typeof s.holdUsed !== "boolean" ||
    !integer(s.lines, 0, 80000) ||
    s.level !==
      cfg.level + (s.difficulty === "sprint" ? 0 : Math.floor(s.lines / 10)) ||
    !integer(s.ticks, 0, 4320000) ||
    !integer(s.gravity, 0, 600) ||
    !(s.grounded === null || integer(s.grounded, 0, s.ticks)) ||
    !integer(s.lockResets, 0, 15) ||
    !s.held ||
    !["left", "right", "down"].every(
      (key) => typeof s.held[key] === "boolean",
    ) ||
    ![-1, 0, 1].includes(s.horizontal) ||
    !integer(s.repeatAt, 0, 4320100) ||
    !integer(s.combo, -1, 20000) ||
    !integer(s.backToBack, 0, 20000) ||
    !Array.isArray(s.lastClear) ||
    s.lastClear.length > 4 ||
    !s.lastClear.every((y) => integer(y, -4, 19)) ||
    !Array.isArray(s.lastLock) ||
    s.lastLock.length > 4 ||
    !s.lastLock.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        integer(p[0], 0, 9) &&
        integer(p[1], -4, 19),
    ) ||
    !integer(s.lastGain, 0, 100000000) ||
    !(
      s.lastRotation === null ||
      (integer(s.lastRotation?.kick, 0, 5) &&
        [-1, 1, 2].includes(s.lastRotation.dir))
    ) ||
    (s.lastAward !== null &&
      (!s.lastAward || !["none", "full", "mini"].includes(s.lastAward.kind))) ||
    (s.status === "playing" && (!fits(s, s.piece) || s.endReason !== null)) ||
    (s.status === "lost" && s.endReason !== "top-out") ||
    (s.status === "won" &&
      !(cfg.lines && s.lines >= cfg.lines && s.endReason === "lines") &&
      !(cfg.seconds && s.ticks === cfg.seconds * 60 && s.endReason === "time"))
  )
    throw Error("Invalid Block Drop save.");
  return s;
}
