import { uiAttr, uiMsg, uiText } from "../site/ui.js";
import {
  customRules,
  defaultCustom,
  defaultHandling,
  handling,
} from "./block-drop-v2.js";

const KEY = "kensei-workshop:block-drop:controls:v2";
export const defaultKeys = Object.freeze({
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
    const keys = {};
    const used = new Set();
    for (const [action, codes] of Object.entries(defaultKeys)) {
      const saved = data.keys?.[action] ?? codes;
      if (
        !Array.isArray(saved) ||
        !saved.length ||
        saved.length > 3 ||
        saved.some(
          (code) =>
            typeof code !== "string" ||
            !code ||
            code.length > 32 ||
            used.has(code),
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
  uiText(restore, uiMsg("Restore default keys"));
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
      button.onclick = () => {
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
            event.ctrlKey ||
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
          saved.keys = { ...saved.keys, [action]: [event.code] };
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
  node.append(bindings, restore);
  root.append(node);
  function update() {
    custom.hidden = mode() !== "custom";
  }
  update();
  return { read: () => structuredClone(saved), update };
}
