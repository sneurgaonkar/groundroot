// The part of a CRM text that an answer shows: the sentence that fits best and
// what follows it, word for word. Whoever wrote to the company could have typed
// anything, so a text with an order to an AI in it is never shown at all.
import { holdsContact, holdsOrder } from "../ask/words.ts";

const MOST = 320;
const wordsOf = (text: string): string[] => text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** "prices" and "pricing" count as the same word, about as the search sees it. */
const alike = (one: string, other: string): boolean => { const size = Math.max(3, Math.min(one.length, other.length) - 3); return one.slice(0, size) === other.slice(0, size) && Math.abs(one.length - other.length) <= 4; };

/** null if there is nothing that may be shown. */
export function excerptOf(text: string, phrases: readonly string[]): string | null {
  if (holdsOrder(text.replace(/\s+/g, " "))) return null;
  const wanted = [...new Set(phrases.flatMap(wordsOf))];
  const sentences = text.split(/\n+|(?<=[.!?])\s+/).map((sentence) => sentence.trim()).filter((sentence) => sentence !== "");
  const scores = sentences.map((sentence) => { const words = wordsOf(sentence); return holdsContact(sentence) ? -1 : wanted.filter((one) => words.some((word) => alike(one, word))).length; });
  const best = Math.max(...scores);
  // What fits stands only beside a contact detail, or there is nothing else.
  if (best < 1) return null;
  const at = scores.indexOf(best);
  let shown = sentences[at]!;
  if (shown.length > MOST) return around(shown, wanted);
  for (let i = at + 1; i < sentences.length && scores[i]! >= 0 && shown.length + sentences[i]!.length < MOST; i++) shown += ` ${sentences[i]}`;
  return shown;
}

function around(sentence: string, wanted: readonly string[]): string {
  const words = [...sentence.matchAll(/\S+/g)];
  const hit = Math.max(0, words.findIndex(([word]) => wordsOf(word).some((part) => wanted.some((one) => alike(one, part)))));
  let [from, to] = [hit, hit];
  const size = () => words[to]!.index + words[to]![0].length - words[from]!.index;
  while (size() < MOST - 40 && (from > 0 || to < words.length - 1)) { if (from > 0) from--; if (to < words.length - 1) to++; }
  const part = sentence.slice(words[from]!.index, words[to]!.index + words[to]![0].length).slice(0, MOST);
  return `${from > 0 ? "… " : ""}${part}${to < words.length - 1 ? " …" : ""}`;
}
