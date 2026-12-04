import { textReceiver } from "./handoff.js";
import { uiMsg, uiText, uiError } from "../site/ui.js";
import { checkedText, transformText, textHistory } from "./text-edit-core.js";
export { transformLines } from "./text-edit-core.js";

export function init() {
  const input = document.querySelector("#text-input"),
    toolbar = document.querySelector(".editor-toolbar"),
    undo = document.querySelector("#text-undo"),
    redo = document.querySelector("#text-redo"),
    note = document.querySelector("#text-edit-status"),
    lines = document.querySelector("#text-lines"),
    replacePanel = document.querySelector("#text-replace-panel"),
    toggle = document.querySelector("#text-replace-toggle");
  let restoring = false,
    composing = false,
    actionSelection = null;
  const read = () => ({
    text: input.value,
    start: input.selectionStart,
    end: input.selectionEnd,
    direction: input.selectionDirection,
    top: input.scrollTop,
    left: input.scrollLeft,
  });
  const history = textHistory(read());
  // 工具鈕取得焦點前保存選區，避免原生指標操作改變它。
  toolbar.addEventListener(
    "pointerdown",
    (event) => {
      if (
        event.button === 0 &&
        (!actionSelection ||
          document.activeElement === input ||
          actionSelection.text !== input.value)
      )
        actionSelection = read();
    },
    true,
  );
  const actionState = () => {
    const current = read(),
      saved = actionSelection;
    actionSelection = null;
    return saved?.text === current.text ? saved : current;
  };
  input.addEventListener("focus", () => {
    actionSelection = null;
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Tab") actionSelection = read();
  });

  const buttons = () => {
    undo.disabled = !history.canUndo;
    redo.disabled = !history.canRedo;
  };
  function message(value, error = false) {
    note.classList.toggle("error-text", error);
    note.setAttribute("role", error ? "alert" : "status");
    uiText(note, value);
  }
  function paint(snapshot, notify = true, focusEditor = false) {
    restoring = true;
    // 回到同一編輯框再還原選區，避免 Chromium 延後清除失焦選區。
    if (focusEditor || toolbar.contains(document.activeElement))
      input.focus({ preventScroll: true });
    input.value = snapshot.text;
    input.setSelectionRange(snapshot.start, snapshot.end, snapshot.direction);
    input.scrollTop = snapshot.top;
    input.scrollLeft = snapshot.left;
    if (notify) input.dispatchEvent(new Event("input", { bubbles: true }));
    restoring = false;
    buttons();
  }
  const baseline = () => {
    composing = false;
    actionSelection = null;
    history.reset(read());
    buttons();
    uiText(note, "");
  };
  function edit(mode, label, pairs) {
    if (composing) return false;
    const old = actionState();
    history.capture(old);
    try {
      const text = transformText(input.value, mode, pairs);
      const next = {
        ...old,
        text,
        start: Math.min(old.start, text.length),
        end: Math.min(old.end, text.length),
      };
      if (history.change(next)) {
        paint(next, true, true);
        message(uiMsg("{0} applied.", [label]));
      } else {
        paint(next, false, true);
        message(uiMsg("No text changed."));
      }
      return true;
    } catch (error) {
      paint(old, false);
      message(uiError(error), true);
      return false;
    }
  }
  const labels = {
    upper: uiMsg("UPPERCASE"),
    lower: uiMsg("lowercase"),
    title: uiMsg("Title Case"),
    clean: uiMsg("Clean spaces"),
    unique: uiMsg("Remove duplicate lines"),
    sort: uiMsg("Sort lines A–Z"),
    "reverse-sort": uiMsg("Sort lines Z–A"),
  };
  toolbar.querySelectorAll("[data-transform]").forEach((button) => {
    button.onclick = () => {
      if (edit(button.dataset.transform, labels[button.dataset.transform]))
        showReplace(false);
      if (lines.contains(button)) {
        lines.open = false;
        lines.querySelector("summary").focus({ preventScroll: true });
      }
    };
  });
  function move(kind) {
    if (composing) return;
    history.capture(actionState());
    const snapshot = history[kind]();
    if (snapshot) {
      paint(snapshot, true, true);
      showReplace(false);
      message(uiMsg(kind === "undo" ? "Edit undone." : "Edit redone."));
    }
  }
  undo.onclick = () => move("undo");
  redo.onclick = () => move("redo");
  document.querySelector("#text-clear").onclick = () => {
    if (composing) return;
    history.capture(actionState());
    const next = {
      text: "",
      start: 0,
      end: 0,
      direction: "none",
      top: 0,
      left: 0,
    };
    if (history.change(next)) {
      paint(next, true, true);
      showReplace(false);
      message(uiMsg("Text cleared. Undo is available."));
    } else message(uiMsg("No text changed."));
  };
  function showReplace(show) {
    replacePanel.hidden = !show;
    toggle.setAttribute("aria-expanded", String(show));
  }
  toggle.onclick = () => {
    lines.open = false;
    showReplace(replacePanel.hidden);
  };
  document.querySelector("#text-replace-all").onclick = () => {
    const finds = document.querySelector("#text-find").value.split("\n"),
      replacements = document.querySelector("#text-replace").value.split("\n");
    if (
      edit(
        "replace",
        uiMsg("Batch find and replace"),
        finds.map((value, i) => [value, replacements[i] || ""]),
      )
    ) {
      showReplace(false);
      toggle.focus({ preventScroll: true });
    }
  };
  document.querySelector("#text-replace-close").onclick = () => {
    showReplace(false);
    toggle.focus({ preventScroll: true });
  };
  input.addEventListener("beforeinput", (event) => {
    if (event.isComposing || composing) return;
    if (["historyUndo", "historyRedo"].includes(event.inputType)) {
      if (event.cancelable) {
        event.preventDefault();
        move(event.inputType === "historyUndo" ? "undo" : "redo");
      }
    } else history.capture(read());
  });
  input.addEventListener("input", (event) => {
    if (restoring || composing || event.isComposing) return;
    try {
      // 有些觸控瀏覽器的原生撤銷不能在 beforeinput 取消。
      if (["historyUndo", "historyRedo"].includes(event.inputType)) {
        const kind = event.inputType === "historyUndo" ? "undo" : "redo";
        paint(history[kind]() || history.current);
        message(uiMsg(kind === "undo" ? "Edit undone." : "Edit redone."));
        return;
      }
      checkedText(input.value);
      // 外部載入／恢復建立新基準，不保留上一份文件的撤銷。
      if (!event.inputType) baseline();
      else history.change(read(), event.inputType, performance.now());
      buttons();
    } catch (error) {
      paint(history.current);
      message(uiError(error), true);
    }
  });
  input.addEventListener("compositionstart", () => {
    history.capture(read());
    history.breakGroup();
    composing = true;
  });
  input.addEventListener("compositionend", () => {
    composing = false;
    try {
      history.change(read(), "composition", performance.now());
      buttons();
    } catch (error) {
      paint(history.current);
      message(uiError(error), true);
    }
  });
  input.addEventListener("blur", () => history.breakGroup());
  const keyboard = (event) => {
    if (event.isComposing || composing || event.keyCode === 229) return;
    const source = event.target === input || toolbar.contains(event.target);
    if (
      source &&
      !event.altKey &&
      (event.ctrlKey || event.metaKey) &&
      ["z", "y"].includes(event.key.toLowerCase())
    ) {
      event.preventDefault();
      move(event.key.toLowerCase() === "y" || event.shiftKey ? "redo" : "undo");
    }
    if (event.key === "Escape") {
      if (lines.open) {
        event.preventDefault();
        lines.open = false;
        lines.querySelector("summary").focus({ preventScroll: true });
      } else if (
        !replacePanel.hidden &&
        (toolbar.contains(event.target) || replacePanel.contains(event.target))
      ) {
        event.preventDefault();
        showReplace(false);
        toggle.focus({ preventScroll: true });
      }
    }
  };
  document.querySelector(".text-panel").addEventListener("keydown", keyboard);
  document.addEventListener("pointerdown", (event) => {
    if (!lines.contains(event.target)) lines.open = false;
  });
  window.addEventListener("text-document-loaded", baseline);
  window.addEventListener("tool-recovery-restored", (event) => {
    if (event.detail?.tool === "text-toolkit") baseline();
  });
  window.addEventListener("auth-identity-change", baseline);
  textReceiver("text-toolkit", "#text-input");
  buttons();
}
