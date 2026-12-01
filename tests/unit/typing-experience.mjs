import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { composePassage } from "../../src/tools/typing-content.js";
import { wheelTarget } from "../../src/tools/decision-motion.js";
const bank = JSON.parse(
  await fs.readFile("data/typing-sentences.json", "utf8"),
);
for (const lang of ["en", "zh"]) {
  const sentences = bank.languages[lang];
  assert.equal(sentences.length, 360);
  assert.equal(new Set(sentences.map((row) => row.text)).size, 360);
  assert.equal(new Set(sentences.map((row) => row.theme)).size, 6);
  const byId = new Map(sentences.map((row) => [row.id, row]));
  const recent = [];
  let openings = [];
  for (let i = 0; i < 80; i++) {
    const style = ["mixed", "story", "dialogue", "expository"][i % 4];
    const result = composePassage(
      bank,
      lang,
      recent.slice(-20),
      style,
      openings,
    );
    assert(!recent.slice(-20).includes(result.sentenceIds[0]));
    const opening = result.sentenceIds.slice(0, 6);
    assert(!opening.some((id) => openings.flat().includes(id)));
    assert(new Set(opening.map((id) => byId.get(id).theme)).size >= 4);
    if (style !== "mixed")
      assert(
        result.sentenceIds
          .slice(6, 16)
          .every((id) => byId.get(id).style === style),
      );
    openings = [opening, ...openings].slice(0, 3);
    recent.push(result.sentenceIds[0]);
    assert.equal(new Set(result.sentenceIds).size, result.sentenceIds.length);
    assert(result.text.length >= (lang === "en" ? 3000 : 1800));
    assert(result.text.length <= (lang === "en" ? 4500 : 2500));
  }
}
let seed = 19;
const random = (n) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed % n;
};
for (const count of [1, 2, 3, 7, 50, 200])
  for (let i = 0; i < 200; i++) {
    const index = i % count,
      start = i * 93.231;
    const target = wheelTarget(count, index, start, random);
    const angle = ((-target.rotation % 360) + 360) % 360;
    assert.equal(Math.floor(angle / (360 / count)), index);
    assert(target.duration >= 2600 && target.duration <= 3400);
    assert(target.rotation > start + 720);
  }
console.log(
  "Typing content: 160 nonrepeating compositions. Wheel: 1200 random targets agree with pointer including 1 and 200 options.",
);
