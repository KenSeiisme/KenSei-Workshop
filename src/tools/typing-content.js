import { randomIndex, shuffle } from "./sprint-core.js";

const recentMemory = new Map();
let bankPromise;

export function composePassage(
  bank,
  language,
  recent = [],
  style = "mixed",
  openings = [],
) {
  const sentences = bank.languages?.[language];
  const minimum = language === "en" ? 3000 : 1800;
  const maximum = language === "en" ? 4500 : 2500;
  if (!Array.isArray(sentences) || sentences.length < 120)
    throw Error("The passage library is unavailable. Please retry.");
  const excluded = new Set(
    openings
      .slice(0, 3)
      .flat()
      .filter((id) => typeof id === "string"),
  );
  const opening = shuffle(sentences.filter((s) => !excluded.has(s.id)));
  const firstChoices = opening.filter((s) => !recent.includes(s.id));
  if (!firstChoices.length) throw Error("Invalid passage library.");
  const first = firstChoices[randomIndex(firstChoices.length)];
  const selected = [first];
  const ids = new Set([first.id]);
  const themes = new Set([first.theme]);
  const add = (sentence) => {
    selected.push(sentence);
    ids.add(sentence.id);
    themes.add(sentence.theme);
  };
  for (const sentence of opening) {
    if (!ids.has(sentence.id) && !themes.has(sentence.theme)) add(sentence);
    if (themes.size >= 4) break;
  }
  for (const sentence of opening) {
    if (selected.length >= 6) break;
    if (!ids.has(sentence.id)) add(sentence);
  }
  const separator = language === "en" ? " " : "";
  let text = selected.map((item) => item.text).join(separator);
  const rest = shuffle(sentences.filter((s) => !ids.has(s.id)));
  const ordered =
    style === "mixed"
      ? rest
      : [
          ...rest.filter((s) => s.style === style),
          ...rest.filter((s) => s.style !== style),
        ];
  for (const item of ordered) {
    if (text.length >= minimum) break;
    if (!item.id || typeof item.text !== "string")
      throw Error("Invalid passage library.");
    add(item);
    text += separator + item.text;
  }
  if (text.length < minimum || text.length > maximum)
    throw Error("Invalid passage length.");
  return {
    text,
    duration: 60,
    sentenceIds: selected.map((item) => item.id),
    sourceRevision: bank.revision,
  };
}

export async function practicePassage(language, owner, style) {
  bankPromise ||= fetch("/assets/typing-sentences.json")
    .then((response) => {
      if (!response.ok)
        throw Error("The passage library is unavailable. Please retry.");
      return response.json();
    })
    .catch((error) => {
      bankPromise = null;
      throw error;
    });
  const bank = await bankPromise;
  const key =
    "kensei-workshop:typing:first-sentences:v1:" + owner + ":" + language;
  const choose = () => {
    let previous = recentMemory.get(key) || { first: [], openings: [] };
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (Array.isArray(saved)) previous = { first: saved, openings: [] };
      else if (Array.isArray(saved?.first) && Array.isArray(saved?.openings))
        previous = saved;
    } catch {}
    const result = composePassage(
      bank,
      language,
      previous.first.slice(0, 20),
      style,
      previous.openings,
    );
    const next = {
      first: [result.sentenceIds[0], ...previous.first].slice(0, 20),
      openings: [result.sentenceIds.slice(0, 6), ...previous.openings].slice(
        0,
        3,
      ),
    };
    recentMemory.set(key, next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {}
    return result;
  };
  return navigator.locks ? navigator.locks.request(key, choose) : choose();
}
