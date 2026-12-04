export const TEXT_LIMIT = 100000;
export function checkedText(text) {
  if (typeof text !== "string" || text.length > TEXT_LIMIT)
    throw Error("Use at most 100,000 characters.");
  return text;
}
export function transformLines(text, mode, pairs = []) {
  checkedText(text);
  const lines = text.split("\n");
  if (mode === "unique") return [...new Set(lines)].join("\n");
  if (mode === "sort")
    return lines.sort((a, b) => a.localeCompare(b)).join("\n");
  if (mode === "reverse-sort")
    return lines.sort((a, b) => b.localeCompare(a)).join("\n");
  let result = text;
  for (const [find, replacement] of pairs) {
    if (!find) continue;
    // 先計算長度，避免先建立過大的替換結果。
    let count = 0,
      at = 0;
    while ((at = result.indexOf(find, at)) !== -1) {
      count++;
      at += find.length;
    }
    if (result.length + count * (replacement.length - find.length) > TEXT_LIMIT)
      throw Error("Use at most 100,000 characters.");
    result = result.split(find).join(replacement);
  }
  return result;
}
export function transformText(text, mode, pairs) {
  checkedText(text);
  const result =
    mode === "upper"
      ? text.toUpperCase()
      : mode === "lower"
        ? text.toLowerCase()
        : mode === "title"
          ? text
              .toLowerCase()
              .replace(/(^|[^\p{L}\p{N}])\p{L}/gu, (c) => c.toUpperCase())
          : mode === "clean"
            ? text
                .split("\n")
                .map((l) => l.replace(/[\t ]+/g, " ").trim())
                .join("\n")
                .replace(/\n{3,}/g, "\n\n")
                .trim()
            : transformLines(text, mode, pairs);
  return checkedText(result);
}
export function textHistory(initial, limit = 30) {
  let current = { ...initial },
    past = [],
    future = [],
    group = null,
    lastTime = 0;
  return {
    get current() {
      return { ...current };
    },
    get canUndo() {
      return past.length > 0;
    },
    get canRedo() {
      return future.length > 0;
    },
    reset(snapshot) {
      current = { ...snapshot };
      past = [];
      future = [];
      group = null;
    },
    capture(snapshot) {
      if (snapshot.text !== current.text) return this.reset(snapshot);
      if (snapshot.start !== current.start || snapshot.end !== current.end)
        group = null;
      current = { ...snapshot };
    },
    breakGroup() {
      group = null;
    },
    change(snapshot, kind = "action", time = 0) {
      checkedText(snapshot.text);
      if (snapshot.text === current.text) {
        current = { ...snapshot };
        return false;
      }
      const typing = [
        "insertText",
        "deleteContentBackward",
        "deleteContentForward",
      ].includes(kind);
      if (!(typing && kind === group && time - lastTime <= 500)) {
        past.push({ ...current });
        if (past.length > limit) past.shift();
      }
      future = [];
      current = { ...snapshot };
      group = typing ? kind : null;
      lastTime = time;
      return true;
    },
    undo() {
      if (!past.length) return null;
      future.push(current);
      current = past.pop();
      group = null;
      return { ...current };
    },
    redo() {
      if (!future.length) return null;
      past.push(current);
      current = future.pop();
      group = null;
      return { ...current };
    },
  };
}
