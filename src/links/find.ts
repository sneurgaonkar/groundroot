// Which places on a page could link to which other page. Word search makes a
// short list, and code checks what the AI picked from it. Nothing here writes
// a word: a phrase is on the page already, or it isn't suggested.
import { unsafe } from "../ask/words.ts";
import { sentencesOf } from "../ai/verify.ts";
import { pageKey, pathOf, type Prose } from "../site/index.ts";

export type Target = { url: string; title: string };
type Known = Target & { key: string; words: Map<string, number>; total: number };
export type Sentence = { text: string; /** Letters that are part of a link already, from and up to. */ linked: Prose["linked"] };
export type Candidate = { target: Target; sentences: Sentence[] };

const MOST = { targets: 6, sentencesEach: 3, letters: 400, phraseLetters: 80, phraseWords: 8 };
const LEAST_WORDS = 6;
/** Of what makes a title different from others, this much has to stand in one sentence. */
const SHARE = 0.4;
const COMMON = new Set("a an and are as at be but by can do does for from get go good has have how i if in into is it its like make more most need new no not of on one or our out own page so than that the their them then there these they this to too up us use using vs was we what when where which who why will with without your you".split(" "));
/** Pages that nobody looks for from inside an article. */
const NO_TARGET = /\/(privacy|terms|legal|cookies?|imprint|impressum|login|log-in|signin|sign-in|signup|sign-up|unsubscribe|thank-you|tags?|categor(?:y|ies)|authors?|page\/\d+)(?:[/.-]|$)/i;

/** "shifts" and "shift" are one word, and so are "planning", "planned" and "plan". */
const stem = (word: string): string => {
  const short = word.replace(/(?:['’]s|s['’])$/, "").replace(/ies$/, "y").replace(/(?<=\w{3})(?:ings?|ers?|ed|es|s|e)$/, "");
  return short.replace(/([bdgklmnprt])\1$/, "$1");
};
const LETTERS = /[\p{L}\p{N}][\p{L}\p{N}'’]*/gu;
export const stemsOf = (text: string): string[] => [...text.toLowerCase().matchAll(LETTERS)].map(([word]) => word).filter((word) => word.length > 1 && !COMMON.has(word)).map(stem);

/** Without the part that a website puts at the end of every title, such as "| Quillmere Shifts". */
const PART = /\s+[|–—·•-]\s+/;
function shortTitles(pages: readonly { title: string | null }[]): (string | null)[] {
  const ends = new Map<string, number>();
  const endOf = (title: string) => (PART.test(title) ? title.split(PART).at(-1)! : null);
  for (const { title } of pages) { const end = title && endOf(title); if (end) ends.set(end, (ends.get(end) ?? 0) + 1); }
  return pages.map(({ title }) => {
    const end = title && endOf(title);
    return title && end && ends.get(end)! > 1 ? title.slice(0, title.lastIndexOf(end)).replace(/\s+[|–—·•-]\s*$/, "").trim() : title;
  });
}

export class Targets {
  readonly #by = new Map<string, Known[]>();
  constructor(pages: readonly { url: string; title: string | null }[]) {
    const titles = shortTitles(pages);
    const usable = pages.flatMap(({ url }, i) => {
      const title = titles[i], key = pageKey(url);
      return title && key && pathOf(key) !== "/" && !NO_TARGET.test(pathOf(key)) && !unsafe(title) ? [{ url, key, title, stems: [...new Set(stemsOf(title))] }] : [];
    });
    const often = new Map<string, number>();
    for (const { stems } of usable) for (const word of stems) often.set(word, (often.get(word) ?? 0) + 1);
    for (const { url, key, title, stems } of usable) {
      const words = new Map(stems.map((word) => [word, Math.log(1 + usable.length / often.get(word)!)]));
      const known: Known = { url, key, title, words, total: [...words.values()].reduce((sum, weight) => sum + weight, 0) };
      for (const word of stems) { const list = this.#by.get(word); if (list) list.push(known); else this.#by.set(word, [known]); }
    }
  }

  /** The best few pages for this one, each with the sentences that speak about it. `skip` holds the keys of pages that it links to already, that have enough links, or that somebody decided about. */
  shortlist(sentences: readonly Sentence[], skip: ReadonlySet<string>): Candidate[] {
    const found = new Map<Known, { sentence: Sentence; share: number }[]>();
    for (const sentence of sentences) {
      const hits = new Map<Known, number>();
      for (const word of new Set(stemsOf(unlinked(sentence)))) for (const target of this.#by.get(word) ?? []) hits.set(target, (hits.get(target) ?? 0) + target.words.get(word)!);
      for (const [target, weight] of hits) {
        const share = weight / target.total;
        if (share < SHARE || skip.has(target.key)) continue;
        const list = found.get(target);
        if (list) list.push({ sentence, share }); else found.set(target, [{ sentence, share }]);
      }
    }
    const best = (list: { share: number }[]) => Math.max(...list.map(({ share }) => share));
    return [...found].sort(([a, x], [b, y]) => best(y) - best(x) || b.total - a.total || (a.key < b.key ? -1 : 1)).slice(0, MOST.targets)
      .map(([{ url, title }, list]) => ({ target: { url, title }, sentences: list.sort((a, b) => b.share - a.share).slice(0, MOST.sentencesEach).map((one) => one.sentence) }));
  }
}

const unlinked = ({ text, linked }: Sentence): string => [...linked].sort((a, b) => b[0] - a[0]).reduce((rest, [from, to]) => rest.slice(0, from) + " ".repeat(to - from) + rest.slice(to), text);

/** Whole sentences that may go to the AI, each knowing where its links are. */
export function sentencesIn(prose: readonly Prose[]): Sentence[] {
  const found: Sentence[] = [];
  for (const { text, linked } of prose) {
    let at = 0;
    for (const part of sentencesOf(text)) {
      const from = text.indexOf(part, at), to = from + part.length;
      at = to;
      if (part.length > MOST.letters || (part.match(LETTERS)?.length ?? 0) < LEAST_WORDS || unsafe(part)) continue;
      found.push({ text: part, linked: linked.filter(([a, b]) => a < to && b > from).map(([a, b]) => [Math.max(a, from) - from, Math.min(b, to) - from]) });
    }
  }
  return found;
}

const INSIDE_A_WORD = /[\p{L}\p{N}_'’-]/u;
/** True if the phrase stands in the sentence word for word, exactly once, outside every link, and says what the page is about. */
export function fits({ text, linked }: Sentence, phrase: string, title: string): boolean {
  if (phrase.length < 3 || phrase.length > MOST.phraseLetters || phrase.split(/\s+/).length > MOST.phraseWords) return false;
  if (!/^[\p{L}\p{N}].*[\p{L}\p{N}]$/u.test(phrase) || sentencesOf(phrase).length !== 1) return false;
  const from = text.indexOf(phrase), to = from + phrase.length;
  if (from < 0 || text.indexOf(phrase, from + 1) >= 0) return false;
  if (INSIDE_A_WORD.test(text[from - 1] ?? " ") || INSIDE_A_WORD.test(text[to] ?? " ")) return false;
  if (linked.some(([a, b]) => a < to && b > from)) return false;
  const about = new Set(stemsOf(title));
  return stemsOf(phrase).some((word) => about.has(word));
}
/** Whether a suggestion from before still holds, now that the page was read again. */
export const stillThere = (prose: readonly Prose[], sentence: string, phrase: string): boolean => {
  const from = sentence.indexOf(phrase);
  return from >= 0 && prose.some(({ text, linked }) => {
    const at = text.indexOf(sentence);
    return at >= 0 && !linked.some(([a, b]) => a < at + from + phrase.length && b > at + from);
  });
};
