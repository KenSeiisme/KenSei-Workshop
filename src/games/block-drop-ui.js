import {
  pieceCells,
  occupied,
  ghost,
  clearInput,
} from "./block-drop-engine.js";
import { createDropFeedback } from "./block-drop-feedback.js";
import { defaultKeys } from "./block-drop-settings.js";
import { patchMarkup } from "./dom.js";
import {
  animateElement as animate,
  effectsMode as effectiveEffects,
} from "./effects.js";
import { uiMsg, uiText, uiHtml, uiJoin } from "../site/ui.js";

const COLORS = [
  "#83e9f0",
  "#a999ff",
  "#ffc78a",
  "#f4df91",
  "#9ce7c5",
  "#d7b4f2",
  "#f5a8c6",
];
export function createDropUI(ctx) {
  let boardNode,
    canvasFailed = false,
    lastMoves = -1;
  const fx = createDropFeedback(() => boardNode?.querySelector(".drop-well"));
  let run = 0;
  const held = new Map();
  const playing = () => ctx.isRunning() && ctx.getState()?.status === "playing";
  function send(input) {
    if (!playing()) return false;
    return ctx.act({ type: "drop-input", input, tick: ctx.getState().ticks });
  }
  function press(input, source) {
    if (input === "pause") return ctx.pause();
    if (input === "restart") return ctx.restart();
    if (!["left", "right", "down"].includes(input)) {
      send(input);
      return;
    }
    const current = held.get(input);
    if (current) {
      current.add(source);
      return;
    }
    if (send(input + "-down")) held.set(input, new Set([source]));
  }
  function release(source) {
    for (const [input, sources] of held) {
      if (!sources.delete(source) || sources.size) continue;
      held.delete(input);
      send(input + "-up");
    }
  }
  function clear() {
    for (const source of [...held.values()].flatMap((s) => [...s]))
      release(source);
  }
  function mini(id) {
    if (id === null || id === undefined)
      return uiHtml('<span class="drop-hold-empty">Empty</span>');
    const cells = new Set(pieceCells(id).map(([x, y]) => y * 4 + x));
    return uiHtml`<span class="drop-mini" style="--drop-color:${COLORS[id]}" aria-label="${["I", "J", "L", "O", "S", "T", "Z"][id]} piece">${Array.from({ length: 16 }, (_, i) => uiHtml`<i class="${cells.has(i) ? "filled" : ""}"></i>`).join("")}</span>`;
  }
  function paint(canvas, s) {
    const g = canvas.getContext("2d");
    if (!g) return false;
    const cell = 24,
      w = 240,
      h = 480;
    g.clearRect(0, 0, w, h);
    g.fillStyle = "#0d101c";
    g.fillRect(0, 0, w, h);
    g.strokeStyle = "#ffffff0a";
    g.lineWidth = 1;
    for (let x = 0; x <= 10; x++) {
      g.beginPath();
      g.moveTo(x * cell + 0.5, 0);
      g.lineTo(x * cell + 0.5, h);
      g.stroke();
    }
    for (let y = 0; y <= 20; y++) {
      g.beginPath();
      g.moveTo(0, y * cell + 0.5);
      g.lineTo(w, y * cell + 0.5);
      g.stroke();
    }
    function tile(x, y, id, outline = false) {
      if (y < 0) return;
      const px = x * cell + 2,
        py = y * cell + 2;
      g.fillStyle = outline
        ? (COLORS[id] || "#a395aa") + "19"
        : COLORS[id] || "#a395aa";
      g.fillRect(px, py, 20, 20);
      if (outline) {
        g.strokeStyle = (COLORS[id] || "#a395aa") + "99";
        g.strokeRect(px + 0.5, py + 0.5, 19, 19);
      } else {
        g.fillStyle = "#ffffff45";
        g.fillRect(px, py, 20, 3);
        g.fillStyle = "#00000025";
        g.fillRect(px, py + 17, 20, 3);
      }
    }
    for (let y = 0; y < 20; y++)
      for (let x = 0; x < 10; x++) {
        const id = s.board[(y + 4) * 10 + x];
        if (id) tile(x, y, id - 1);
      }
    if (s.status === "playing") {
      if (s.config?.ghost !== false)
        for (const [x, y] of ghost(s)) tile(x, y, s.piece.id, true);
      for (const [x, y] of occupied(s)) tile(x, y, s.piece.id);
    }
    return true;
  }
  function render(board) {
    boardNode = board;
    const s = ctx.getState();
    board.classList.add("drop-board");
    if (!board.querySelector(".drop-canvas")) {
      patchMarkup(
        board,
        uiHtml`<div class="drop-stage"><aside class="drop-hold"><h3>Hold</h3><div id="drop-hold-piece"></div><p id="drop-hold-note"></p></aside><div class="drop-well"><canvas class="drop-canvas" width="240" height="480" role="img" aria-label="Block Drop, ten columns and twenty rows"></canvas><div class="drop-clear-effects" aria-hidden="true"></div></div><aside class="drop-next"><h3>Next</h3><div id="drop-next-pieces"></div><dl><dt>Lines</dt><dd id="drop-lines">0</dd><dt>Level</dt><dd id="drop-level">1</dd></dl></aside></div><p class="drop-target" id="drop-target"></p><p class="drop-award" id="drop-award"></p><div class="drop-touch" role="group" aria-label="Block Drop controls"><button type="button" data-drop-input="hold" aria-label="Hold piece">Hold</button><button type="button" data-drop-input="ccw" aria-label="Rotate counterclockwise">↶</button><button type="button" data-drop-input="cw" aria-label="Rotate clockwise">↷</button><button type="button" data-drop-input="flip" aria-label="Rotate 180°">↔</button><button type="button" data-drop-input="left" aria-label="Move piece left">←</button><button type="button" data-drop-input="down" aria-label="Soft drop">↓</button><button type="button" data-drop-input="right" aria-label="Move piece right">→</button><button type="button" data-drop-input="hard" aria-label="Hard drop">Drop ⤓</button></div><p class="arcade-control-note">Change key bindings and handling in Game settings.</p>`,
      );
    }
    const canvas = board.querySelector(".drop-canvas");
    try {
      if (!paint(canvas, s)) canvasFailed = true;
    } catch {
      canvasFailed = true;
    }
    if (canvasFailed) {
      ctx.announce(
        uiMsg("Canvas drawing is unavailable. Try another browser."),
      );
      return false;
    }
    const hold = board.querySelector("#drop-hold-piece"),
      next = board.querySelector("#drop-next-pieces");
    const upcoming = s.queue.slice(0, s.config?.next ?? 3);
    const holdSignature = String(s.hold),
      nextSignature = upcoming.join();
    if (hold.dataset.signature !== holdSignature) {
      hold.innerHTML = mini(s.hold);
      hold.dataset.signature = holdSignature;
    }
    if (next.dataset.signature !== nextSignature) {
      next.innerHTML = upcoming.map(mini).join("");
      next.dataset.signature = nextSignature;
    }
    uiText(
      board.querySelector("#drop-hold-note"),
      s.holdUsed ? uiMsg("Hold used") : uiMsg("Ready"),
    );
    uiText(board.querySelector("#drop-lines"), s.lines);
    uiText(board.querySelector("#drop-level"), s.level);
    const pps = ((s.moves * 60) / Math.max(s.ticks, 60)).toFixed(2);
    const labels = [];
    if (s.config?.seconds)
      labels.push(
        uiMsg("{0} seconds left", [
          Math.max(0, Math.ceil(s.config.seconds - s.ticks / 60)),
        ]),
      );
    if (s.config?.lines || s.difficulty === "sprint") {
      const goal = s.config?.lines || 40;
      labels.push(uiMsg("{0} / {1} lines", [Math.min(s.lines, goal), goal]));
    }
    labels.push(uiMsg("{0} pieces · {1} PPS", [s.moves, pps]));
    uiText(
      board.querySelector("#drop-target"),
      uiJoin(
        labels.flatMap((label, index) => (index ? [" · ", label] : [label])),
      ),
    );
    const award = s.lastAward;
    const result = award?.perfect
      ? uiMsg("Perfect Clear")
      : award?.kind === "full"
        ? uiMsg("T-Spin")
        : award?.kind === "mini"
          ? uiMsg("T-Spin Mini")
          : award?.lines === 4
            ? uiMsg("Four-line clear")
            : "";
    const counters = [];
    if (s.combo > 0) counters.push(uiMsg("Combo ×{0}", [s.combo]));
    if (s.backToBack > 1) counters.push(uiMsg("B2B ×{0}", [s.backToBack]));
    const feedback = counters.length
      ? uiJoin(
          counters.flatMap((label, index) =>
            index ? [" · ", label] : [label],
          ),
        )
      : "";
    uiText(
      board.querySelector("#drop-award"),
      result && feedback
        ? uiMsg("{0} · {1}", [result, feedback])
        : result || feedback,
    );
    for (const b of board.querySelectorAll("[data-drop-input]")) {
      b.hidden = b.dataset.dropInput === "flip" && s.version < 2;
      b.disabled =
        !playing() ||
        (b.dataset.dropInput === "hold" &&
          (s.holdUsed || s.config?.hold === false));
    }
    if (
      lastMoves !== -1 &&
      s.moves !== lastMoves &&
      s.lastClear.length &&
      effectiveEffects() !== "off"
    ) {
      const fx = board.querySelector(".drop-clear-effects");
      fx.replaceChildren();
      for (const y of s.lastClear) {
        const line = document.createElement("i");
        line.style.top = `${y * 5}%`;
        fx.append(line);
        const a = animate(
          line,
          [
            { opacity: 1, transform: "scaleX(.2)" },
            { opacity: 0, transform: "scaleX(1.2)" },
          ],
          { duration: 240 },
        );
        a?.finished.then(
          () => line.remove(),
          () => line.remove(),
        );
      }
    }
    lastMoves = s.moves;
    return true;
  }
  function handleKey(e) {
    const keys = ctx.dropKeys?.() ?? defaultKeys;
    const input = Object.keys(keys).find((key) => keys[key].includes(e.code));
    if (
      !input ||
      (input === "flip" && ctx.getState()?.version < 2) ||
      (!playing() && input !== "restart")
    )
      return false;
    e.preventDefault();
    if (!e.repeat) press(input, e.code);
    return true;
  }
  function bind(board) {
    board.addEventListener("pointerdown", (e) => {
      const b = e.target.closest("[data-drop-input]");
      if (!b || b.disabled) return;
      e.preventDefault();
      board.focus({ preventScroll: true });
      b.setPointerCapture(e.pointerId);
      press(b.dataset.dropInput, e.pointerId);
    });
    for (const event of ["pointerup", "pointercancel", "lostpointercapture"])
      board.addEventListener(event, (e) => release(e.pointerId));
    board.addEventListener("click", (e) => {
      const b = e.target.closest("[data-drop-input]");
      if (b && e.detail === 0) {
        press(b.dataset.dropInput, "click");
        release("click");
      }
    });
    window.addEventListener("keyup", (e) => release(e.code));
    board.addEventListener("focusout", (e) => {
      if (!board.contains(e.relatedTarget)) clear();
    });
    window.addEventListener("blur", clear);
  }
  function stop() {
    held.clear();
    const s = ctx.getState();
    if (s?.game === "block-drop") clearInput(s);
    boardNode?.querySelector(".drop-clear-effects")?.replaceChildren();
  }
  return {
    paint,
    mini,
    render,
    handleKey,
    handleClick: () => false,
    bind,
    stop,
    feedback(event) {
      fx.show(event, run + ":" + event.lock);
    },
    reset() {
      fx.reset(String(++run));
      stop();
      lastMoves = -1;
      canvasFailed = false;
    },
  };
}
