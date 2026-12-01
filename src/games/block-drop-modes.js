import { uiMsg, uiText, uiHtml, uiAttr } from "../site/ui.js";

const modes = [
  [
    "classic",
    "Classic",
    "Build a high score. Survive the rising speed.",
    "Ranked",
    "win",
  ],
  [
    "sprint",
    "40-line Sprint",
    "Clear 40 lines as fast as you can.",
    "Ranked",
    "timer",
  ],
  [
    "score",
    "Score Attack",
    "Two minutes. Make every placement count.",
    "Ranked",
    "star",
  ],
  [
    "practice",
    "Practice",
    "No gravity. Explore spins and placements.",
    "Local only",
    "grid",
  ],
  [
    "custom",
    "Custom",
    "Choose gravity, goals and handling.",
    "Local only",
    "preset",
  ],
  [
    "friend",
    "Friend match",
    "Best of three. Block attacks and send lines.",
    "Online",
    "friends",
  ],
];
export function mountDropModes(root, { select, versus, settings }) {
  const group = document.createElement("div");
  group.className = "drop-modes";
  group.setAttribute("role", "radiogroup");
  uiAttr(group, "aria-label", uiMsg("Block Drop modes"));
  const buttons = modes.map(([id, label, description, badge, icon], index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "drop-mode-card";
    button.dataset.dropMode = id;
    button.setAttribute("role", "radio");
    const art =
      '<span class="drop-mode-art" aria-hidden="true"><svg viewBox="0 0 24 24"><use href="/assets/ui-icons.svg#' +
      icon +
      '"></use></svg><span class="drop-mode-blocks">' +
      Array.from(
        { length: 12 },
        (_, n) => '<i class="' + ((n + index) % 4 ? "filled" : "") + '"></i>',
      ).join("") +
      "</span></span>";
    button.innerHTML = uiHtml(art);
    const caption = document.createElement("span");
    caption.className = "drop-mode-caption";
    const name = document.createElement("strong"),
      descriptionNode = document.createElement("small"),
      tag = document.createElement("span");
    uiText(name, uiMsg(label));
    uiText(descriptionNode, uiMsg(description));
    uiText(tag, uiMsg(badge));
    tag.className = "drop-mode-badge";
    caption.append(name, descriptionNode);
    button.append(caption, tag);
    button.onclick = async () => {
      if (
        root.dataset.shellState !== "ready" &&
        root.dataset.dropMode !== "friend"
      )
        return;
      if (id === "friend") {
        if (!(await versus.open())) return;
      } else {
        if (!(await versus.close())) return;
        select.value = id;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
      paint();
      if (id === "custom") settings();
    };
    button.onkeydown = (e) => {
      if (
        ![
          "ArrowLeft",
          "ArrowRight",
          "ArrowUp",
          "ArrowDown",
          "Home",
          "End",
        ].includes(e.key)
      )
        return;
      e.preventDefault();
      const next =
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? 5
            : (index + (["ArrowRight", "ArrowDown"].includes(e.key) ? 1 : 5)) %
              6;
      buttons[next].focus();
      buttons[next].click();
    };
    group.append(button);
    return button;
  });
  function paint() {
    const selected =
      root.dataset.dropMode === "friend" ? "friend" : select.value;
    for (const button of buttons) {
      const on = button.dataset.dropMode === selected;
      button.setAttribute("aria-checked", String(on));
      button.tabIndex = on ? 0 : -1;
    }
  }
  root.querySelector(".game-layout").before(group);
  select.closest("label").hidden = true;
  select.addEventListener("change", paint);
  root.addEventListener("drop-mode-change", paint);
  paint();
  const options = document.createElement("button");
  options.type = "button";
  options.className = "button secondary";
  uiText(options, uiMsg("Rules & handling"));
  options.onclick = settings;
  root.querySelector("#game-setup").append(options);
  return { paint };
}
