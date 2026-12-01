import { uiAttr, uiMsg, uiText } from "../site/ui.js";
import {
  customRules,
  defaultCustom,
  defaultHandling,
  handling,
} from "./block-drop-v2.js";

const KEY = "kensei-workshop:block-drop:controls:v2";
const oldKeys = {
  left: ["ArrowLeft", "KeyA"],
  right: ["ArrowRight", "KeyD"],
  down: ["ArrowDown", "KeyS"],
  cw: ["ArrowUp", "KeyX"],
  ccw: ["KeyZ"],
  flip: ["KeyV"],
  hard: ["Space"],
  hold: ["KeyC", "ShiftLeft", "ShiftRight"],
  pause: ["Escape"],
  restart: ["KeyR"],
};
export const defaultKeys = Object.freeze({
  left: ["ArrowLeft", "Numpad4"],
  right: ["ArrowRight", "Numpad6"],
  down: ["ArrowDown", "Numpad2"],
  hard: ["Space", "Numpad8"],
  ccw: ["KeyZ", "ControlLeft", "ControlRight", "Numpad3", "Numpad7"],
  cw: ["KeyX", "ArrowUp", "Numpad1", "Numpad5", "Numpad9"],
  flip: ["KeyA"],
  hold: ["KeyC", "ShiftLeft", "ShiftRight", "Numpad0"],
  pause: ["Escape"],
  restart: ["KeyR"],
});
const keyLabels = {
  left: "Move piece left",
  right: "Move piece right",
  down: "Soft drop",
  cw: "Rotate clockwise",
  ccw: "Rotate counterclockwise",
  flip: "Rotate 180°",
  hard: "Hard drop",
  hold: "Hold piece",
  pause: "Pause",
  restart: "Restart",
};
const keyText = (code) => code.replace(/^Key|^Digit/, "").replace(/^Arrow/, "");
function settings() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY));
    if (!data) throw Error();
    if (
      Object.entries(oldKeys).every(
        ([action, codes]) =>
          JSON.stringify(data.keys?.[action]) === JSON.stringify(codes),
      )
    ) {
      data.keys = structuredClone(defaultKeys);
      try {
        localStorage.setItem(KEY, JSON.stringify(data));
      } catch {}
    }
    const keys = {};
    const used = new Set();
    for (const [action, codes] of Object.entries(defaultKeys)) {
      const saved = data.keys?.[action] ?? codes;
      if (
        !Array.isArray(saved) ||
        !saved.length ||
        saved.length > 8 ||
        saved.some(
          (code) =>
            typeof code !== "string" ||
            !code ||
            code.length > 32 ||
            used.has(code) ||
            saved.indexOf(code) !== saved.lastIndexOf(code),
        )
      )
        throw Error();
      keys[action] = saved;
      saved.forEach((code) => used.add(code));
    }
    return {
      handling: handling(data.handling),
      custom: customRules(data.custom),
      keys,
      seed: typeof data.seed === "string" ? data.seed : "",
    };
  } catch {
    return {
      handling: { ...defaultHandling },
      custom: { ...defaultCustom },
      keys: { ...defaultKeys },
      seed: "",
    };
  }
}
function inputNode(type, value) {
  const node = document.createElement("input");
  node.type = type;
  if (type === "checkbox") node.checked = value;
  else node.value = value;
  return node;
}
function labelNode(label, input) {
  const node = document.createElement("label");
  const name = document.createElement("span");
  uiText(name, uiMsg(label));
  node.append(name, input);
  return node;
}
export function mountDropSettings(root, mode) {
  let saved = settings();
  const commit = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(saved));
    } catch {}
  };
  const node = document.createElement("div");
  node.className = "drop-settings";
  const note = document.createElement("p");
  note.className = "muted small";
  uiText(note, uiMsg("Control and handling changes apply to the next game."));
  node.append(note);
  const inputs = {};
  const handles = document.createElement("div");
  handles.className = "drop-settings-grid";
  function number(
    group,
    container,
    key,
    label,
    min,
    max,
    coerce = (value) => value,
    show = (value) => value,
  ) {
    const input = (inputs[key] = inputNode("number", show(saved[group][key])));
    Object.assign(input, { min, max, step: "1" });
    input.onchange = () => {
      if (!input.validity.valid || !Number.isInteger(input.valueAsNumber)) {
        input.value = show(saved[group][key]);
        return;
      }
      const next = { ...saved[group], [key]: coerce(input.valueAsNumber) };
      if (group === "custom" && next[key] && key === "lines") {
        next.seconds = 0;
        inputs.seconds.value = 0;
      }
      if (group === "custom" && next[key] && key === "seconds") {
        next.lines = 0;
        inputs.lines.value = 0;
      }
      saved[group] = next;
      input.value = show(next[key]);
      commit();
    };
    container.append(labelNode(label, input));
  }
  const ms = (ticks) => Math.round((ticks * 1000) / 60);
  const ticks = (ms) => Math.round((ms * 60) / 1000);
  number(
    "handling",
    handles,
    "das",
    "DAS · repeat delay (ms)",
    0,
    300,
    ticks,
    ms,
  );
  number(
    "handling",
    handles,
    "arr",
    "ARR · repeat interval (ms)",
    0,
    100,
    ticks,
    ms,
  );
  number(
    "handling",
    handles,
    "dcd",
    "DCD · repeat cut delay (ms)",
    0,
    100,
    ticks,
    ms,
  );
  number("handling", handles, "sdf", "SDF · soft drop multiplier", 1, 40);
  node.append(handles);
  const custom = document.createElement("fieldset");
  custom.className = "drop-settings-grid";
  const legend = document.createElement("legend");
  uiText(legend, uiMsg("Custom rules"));
  custom.append(legend);
  number(
    "custom",
    custom,
    "gravity",
    "Gravity interval (ms) · 0 disables",
    0,
    10000,
    ticks,
    ms,
  );
  number("custom", custom, "lock", "Lock delay (ms)", 0, 3000, ticks, ms);
  number("custom", custom, "level", "Starting level", 1, 15);
  number("custom", custom, "lines", "Line target · 0 disables", 0, 200);
  number(
    "custom",
    custom,
    "seconds",
    "Time limit (seconds) · 0 disables",
    0,
    600,
  );
  number("custom", custom, "next", "Next pieces", 1, 5);
  for (const [key, label] of [
    ["hold", "Hold"],
    ["ghost", "Ghost piece"],
  ]) {
    const input = inputNode("checkbox", saved.custom[key]);
    input.onchange = () => {
      saved.custom[key] = input.checked;
      commit();
    };
    custom.append(labelNode(label, input));
  }
  const seed = inputNode("number", saved.seed);
  Object.assign(seed, { min: 1, max: 4294967295, step: 1, placeholder: "" });
  seed.onchange = () => {
    if (seed.validity.valid) {
      saved.seed = seed.value;
      commit();
    } else seed.value = saved.seed;
  };
  custom.append(labelNode("Seed · blank for random", seed));
  node.append(custom);
  const bindings = document.createElement("div");
  bindings.className = "drop-settings-grid";
  const restore = document.createElement("button");
  restore.type = "button";
  restore.className = "button secondary";
  uiText(restore, uiMsg("Apply Guideline keys"));
  restore.onclick = () => {
    saved.keys = { ...defaultKeys };
    commit();
    paint();
  };
  function paint() {
    bindings.replaceChildren();
    for (const [action, label] of Object.entries(keyLabels)) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button secondary";
      const keys = saved.keys[action].map(keyText).join(" / ");
      const message = uiMsg("{0} · {1}", [uiMsg(label), keys]);
      uiText(button, message);
      uiAttr(button, "aria-label", message);
      button.onclick = (click) => {
        const replace = click.shiftKey;
        uiText(button, uiMsg("Press a new key"));
        button.onblur = () => {
          button.onkeydown = null;
          uiText(button, message);
        };
        button.onkeydown = (event) => {
          if (event.isComposing || event.repeat) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          if (event.code === "Escape" && action !== "pause") {
            button.blur();
            return;
          }
          if (
            !event.code ||
            event.code === "Tab" ||
            (event.ctrlKey && !event.code.startsWith("Control")) ||
            event.altKey ||
            event.metaKey
          )
            return;
          if (
            Object.entries(saved.keys).some(
              ([target, codes]) =>
                target !== action && codes.includes(event.code),
            )
          ) {
            uiText(button, uiMsg("Key already assigned. Press another."));
            return;
          }
          saved.keys = {
            ...saved.keys,
            [action]: [
              ...new Set([event.code, ...(replace ? [] : saved.keys[action])]),
            ].slice(0, 8),
          };
          commit();
          const index = [...bindings.children].indexOf(button);
          paint();
          bindings.children[index]?.focus();
        };
      };
      bindings.append(button);
    }
  }
  paint();
  const keyHelp = document.createElement("p");
  keyHelp.className = "muted small";
  uiText(
    keyHelp,
    uiMsg(
      "Select an action and press a key to add it. Shift-click an action to replace its bindings.",
    ),
  );
  node.append(keyHelp, bindings, restore);
  const rules = document.createElement("details");
  const heading = document.createElement("summary");
  uiText(heading, uiMsg("V3 scoring & attacks"));
  rules.append(heading);
  const table = document.createElement("table");
  table.className = "drop-rules-table";
  const rows = [
    ["Clear", "Points × level", "Attack lines"],
    [
      "Single / Double / Triple / Four",
      "100 / 300 / 500 / 800",
      "0 / 1 / 2 / 4",
    ],
    [
      "T-Spin · 0 / 1 / 2 / 3 lines",
      "400 / 900 / 1400 / 2000",
      "0 / 2 / 5 / 7",
    ],
    ["Mini · 0 / 1 / 2 lines", "100 / 250 / 500", "0 / 0 / 1"],
    ["Perfect Clear · bonus", "2000", "8"],
  ];
  rows.forEach((row, index) => {
    const tr = document.createElement("tr");
    for (const text of row) {
      const cell = document.createElement(index ? "td" : "th");
      uiText(cell, uiMsg(text));
      tr.append(cell);
    }
    table.append(tr);
  });
  rules.append(table);
  for (const text of [
    "Combo starts at 0. Each consecutive clear adds 100 × Combo × level; a placement without a clear resets it.",
    "Combo attack: 1 → 1; 2–3 → 2; 4–5 → 3; 6–7 → 4; 8–9 → 5; 10–11 → 6; 12–13 → 7; 14+ → 8.",
    "B2B: four-line and spin clears continue the chain. From the second, base points × 1.5. Attack bonus at chain 2 / 4 / 7: +1 / +2 / +3.",
    "Example: a B2B T-Spin Double at level 2, Combo 1 earns 4,400 points and attacks for 7 lines. Three incoming lines block 3, leaving 4 sent.",
    "Three occupied T corners after a rotation are required. Both front corners or the fifth 90° SRS kick make a full T-Spin; otherwise it is Mini. A three-line Mini becomes a full T-Spin.",
    "Soft drop: 1 point per cell. Hard drop: 2 points per cell. Perfect Clear adds its bonus to the clear, Combo and B2B.",
  ]) {
    const p = document.createElement("p");
    uiText(p, uiMsg(text));
    rules.append(p);
  }
  node.append(rules);
  root.append(node);
  function update() {
    custom.hidden =
      mode() !== "custom" ||
      root.closest("[data-game]")?.dataset.dropMode === "friend";
  }
  root.closest("[data-game]")?.addEventListener("drop-mode-change", update);
  update();
  return { read: () => structuredClone(saved), update };
}
