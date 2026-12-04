import assert from "node:assert/strict";
import {
  transformText,
  transformLines,
  textHistory,
} from "../../src/tools/text-edit-core.js";
assert.equal(
  transformText("  hello   WORLD \n\n\n 中文  ", "clean"),
  "hello WORLD\n\n中文",
);
assert.equal(transformText("straße 中文", "upper"), "STRASSE 中文");
assert.equal(transformText("HELLO don't", "title"), "Hello Don'T");
assert.equal(transformLines("b\na\nb\n\n", "unique"), "b\na\n");
assert.equal(transformLines("b\na\nb", "sort"), "a\nb\nb");
assert.equal(transformLines("a\nb", "reverse-sort"), "b\na");
assert.equal(
  transformText("a.b a.b <b>", "replace", [
    ["a.b", "x"],
    ["x", "中文"],
    ["<b>", ""],
  ]),
  "中文 中文 ",
);
assert.equal(transformLines("aaaa", "replace", [["aa", "b"]]), "bb");
assert.equal(transformText("test", "replace", [["", "anything"]]), "test");
assert.throws(() => transformText("ß".repeat(100000), "upper"), /100,000/);
assert.throws(
  () => transformText("a".repeat(100000), "replace", [["a", "aa"]]),
  /100,000/,
);
const state = (text, start = text.length) => ({
  text,
  start,
  end: start,
  direction: "none",
  top: 12,
  left: 0,
});
const h = textHistory(state(""));
h.change(state("a"), "insertText", 10);
h.capture(state("a"));
h.change(state("ab"), "insertText", 100);
assert.equal(h.undo().text, "");
assert.equal(h.redo().text, "ab");
h.change(state("abc"), "insertText", 700);
assert.equal(h.undo().text, "ab");
assert.equal(h.change(state("ab")), false);
assert.equal(h.canRedo, true);
h.change(state("中文"), "composition");
assert.equal(h.canRedo, false);
assert.equal(h.undo().text, "ab");
assert.equal(h.redo().text, "中文");
h.capture({
  ...state("中文"),
  start: 0,
  end: 2,
  top: 80,
  direction: "backward",
});
h.change(state(""), "action");
assert.deepEqual(h.undo(), {
  text: "中文",
  start: 0,
  end: 2,
  top: 80,
  left: 0,
  direction: "backward",
});
h.reset(state("loaded"));
assert.equal(h.canUndo, false);
assert.equal(h.canRedo, false);
for (let i = 0; i < 40; i++) h.change(state("value " + i));
let count = 0;
while (h.canUndo) {
  h.undo();
  count++;
}
assert.equal(count, 30);
console.log(
  "PASS bounded literal transforms, 30-step history, grouped typing, atomic composition, redo branching and selection snapshots",
);
