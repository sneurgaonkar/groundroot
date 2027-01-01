// Finds a page by what someone types. Apart from page-list.ts, because every
// screen loads that one, and only the search box and Ask need this.
import { kindsInWords, type Page } from "./page-list.ts";

const SMALL = new Set("a an and any are at be by can could did do does each find for from get go has have how i in is it look many me most much my of on or our page pages see shall should show shows that the their them there this to us was we were what when where which who why will with would you your".split(" "));
const wordsOf = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** "companies" and "company" start alike, and so do "spending" and "spend". */
const stem = (word: string) => word.replace(/(?<=.{4})(?:ies|ing|es|ed|s|y)$/, "");

/**
 * The best match first. Every word counts by its start, so half a word finds a
 * page too. `part` is the share of the words that a page must have.
 */
export function findPages<T extends Page>(pages: readonly T[], text: string, { most = 8, part = 1 }: { most?: number; part?: number } = {}): T[] {
  const typed = [...new Set(wordsOf(text))];
  const useful = typed.filter((word) => !SMALL.has(word));
  const wanted = (useful.length > 0 ? useful : typed).map(stem);
  if (wanted.length === 0) return [];
  return pages
    .map((page) => {
      const fields: [string[], number][] = [[wordsOf(page.title), 8], [wordsOf(page.section), 2], [wordsOf(page.description), 3], [wordsOf(kindsInWords(page.reads)), 1]];
      const scores = wanted.map((word) => Math.max(0, ...fields.map(([words, weight]) => (words.some((one) => one === word) ? weight + 1 : words.some((one) => one.startsWith(word)) ? weight : 0))));
      return { page, has: scores.filter((score) => score > 0).length / wanted.length, score: scores.reduce((sum, score) => sum + score, 0) };
    })
    .filter(({ has }) => has > 0 && has >= part)
    // Equal ones stay in the order of the menu.
    .sort((a, b) => b.has - a.has || b.score - a.score)
    .slice(0, most)
    .map(({ page }) => page);
}
