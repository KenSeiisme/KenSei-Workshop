import { uiMsg, uiText } from "../site/ui.js";
import { animateElement, effectsMode } from "./effects.js";

// Numeric events come from rules. This controller only draws and deduplicates.
export function createDropFeedback(getHost) {
  const seen = new Set(),
    timers = new Set();
  let scope = "",
    host;
  function clear() {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    host?.parentElement
      ?.querySelectorAll(".drop-score-float")
      .forEach((node) => node.remove());
    host?.replaceChildren();
    host = null;
  }
  function reset(next = "") {
    scope = next;
    seen.clear();
    clear();
  }
  function show(event, key) {
    if (seen.has(key)) return false;
    seen.add(key);
    if (seen.size > 512) seen.delete(seen.values().next().value);
    const target = getHost();
    if (!target || document.hidden) return false;
    host = target.querySelector(".drop-feedback");
    if (!host) {
      host = document.createElement("div");
      host.className = "drop-feedback";
      host.setAttribute("aria-hidden", "true");
      target.append(host);
    }
    const lines = event.lines || 0;
    if (!lines && event.kind === "none" && !event.attack) return false;
    const card = document.createElement("div");
    card.className = "drop-event";
    card.dataset.spin = event.kind;
    card.dataset.perfect = String(!!event.perfect);
    const name = document.createElement("strong");
    const clearName = [
      uiMsg("No lines"),
      uiMsg("Single"),
      uiMsg("Double"),
      uiMsg("Triple"),
      uiMsg("Four-line clear"),
    ][lines];
    const spinName =
      event.kind === "full" ? uiMsg("T-Spin") : uiMsg("T-Spin Mini");
    uiText(
      name,
      event.perfect
        ? uiMsg("Perfect Clear")
        : event.kind !== "none"
          ? lines
            ? uiMsg("{0} · {1}", [spinName, clearName])
            : spinName
          : clearName,
    );
    const detail = document.createElement("span");
    uiText(detail, uiMsg("+{0} points", [event.gain || 0]));
    card.append(name, detail);
    if (event.combo > 0) {
      const badge = document.createElement("b");
      uiText(badge, uiMsg("Combo ×{0}", [event.combo]));
      card.append(badge);
    }
    if (event.chain > 1) {
      const badge = document.createElement("b");
      badge.className = "drop-b2b";
      uiText(badge, uiMsg("B2B ×{0}", [event.chain]));
      card.append(badge);
    }
    for (const [field, label] of [
      ["attack", "Attack {0}"],
      ["blocked", "Blocked {0}"],
      ["sent", "Sent {0}"],
    ]) {
      if (!event[field]) continue;
      const tag = document.createElement("small");
      tag.className = "drop-" + field;
      uiText(tag, uiMsg(label, [event[field]]));
      card.append(tag);
    }
    while (host.children.length >= 3) host.firstElementChild.remove();
    host.append(card);
    const mode = effectsMode();
    if (mode === "full" && event.gain && event.cells?.length) {
      const float = document.createElement("span");
      float.className = "drop-score-float";
      float.textContent = "+" + event.gain;
      const x =
        event.cells.reduce((total, cell) => total + cell[0], 0) /
        event.cells.length;
      const y =
        event.cells.reduce((total, cell) => total + cell[1], 0) /
        event.cells.length;
      float.style.left = Math.max(10, Math.min(80, (x + 0.5) * 10)) + "%";
      float.style.top = Math.max(10, Math.min(90, (y + 0.5) * 5)) + "%";
      target.append(float);
      const animation = animateElement(
        float,
        [
          { opacity: 1, transform: "translateY(0)" },
          { opacity: 0, transform: "translateY(-28px)" },
        ],
        { duration: 650 },
      );
      const remove = () => float.remove();
      animation?.finished.then(remove, remove);
      if (!animation) remove();
    }
    if (mode !== "off") {
      animateElement(
        card,
        [
          { opacity: 0, transform: "translateY(10px) scale(.94)" },
          { opacity: 1, transform: "translateY(0) scale(1)" },
        ],
        { duration: 180 },
      );
      if (mode === "full" && (event.kind !== "none" || event.perfect)) {
        const ring = document.createElement("i");
        ring.className = "drop-spin-ring";
        card.append(ring);
        animateElement(
          ring,
          [
            { opacity: 0.7, transform: "rotate(-40deg) scale(.5)" },
            { opacity: 0, transform: "rotate(30deg) scale(1.6)" },
          ],
          { duration: 520 },
        );
      }
      if (mode === "full" && event.sent)
        animateElement(
          card,
          [
            { boxShadow: "0 0 0 0 #91d9f066" },
            { boxShadow: "20px -20px 35px 8px #91d9f000" },
          ],
          { duration: 500 },
        );
    }
    const timer = setTimeout(
      () => {
        card.remove();
        timers.delete(timer);
      },
      mode === "off" ? 1400 : 1100,
    );
    timers.add(timer);
    return true;
  }
  window.addEventListener("game-effects-change", clear);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clear();
  });
  return { reset, show };
}
