// The one list of pages: the menu, the search box, Ask and an assistant all
// read it. A page someone may not open isn't in their list. It imports nothing
// of the server's, because the screens use it too.
import type { z } from "zod";
import type { moduleView } from "./contract.ts";
import type { Role } from "./http.ts";
import type { MenuGroup } from "./module.ts";

type View = z.output<typeof moduleView>;
export type Page = { to: string; title: string; /** The heading it stands under in the menu. */ section: string; description: string; /** The live data on it. */ reads: string[] };

export const GROUPS: Record<MenuGroup, string> = { main: "Pages", work: "Do the work", setup: "Set up" };

/** Pages that belong to no module. `menu: false` is reached from Settings. */
export const FIXED: readonly (Omit<Page, "section" | "reads"> & { roles?: readonly Role[]; menu?: false })[] = [
  { to: "/people", title: "People", description: "Who can sign in, their roles, and links to invite someone.", roles: ["owner"] },
  { to: "/settings", title: "Settings", description: "Your password, sign-in and devices, and for owners the workspace, modules, backups and AI limit." },
  { to: "/assistant", title: "Your AI assistant", description: "Connect Claude, Cursor or Codex with a key of your own.", menu: false },
  { to: "/your-data", title: "Your data", description: "Export everything, forget a person, or delete it all.", roles: ["owner"], menu: false },
  { to: "/activity", title: "Activity log", description: "Who did what, and when.", roles: ["owner"] },
  { to: "/health", title: "Health", description: "Whether syncs, backups and scheduled work run as they should.", roles: ["owner"] },
];
export const fixedFor = (role: Role) => FIXED.filter((page) => !page.roles || page.roles.includes(role));

export function pagesFor(role: Role, modules: readonly View[]): Page[] {
  return [
    ...modules.filter((module) => module.enabled && module.roles.includes(role)).flatMap(({ name, title, description, menu, needs, reads, pages }): Page[] => [
      { to: `/m/${name}`, title, section: GROUPS[menu.group], description, reads: both(needs, reads) },
      ...pages.map((page): Page => ({ to: `/m/${name}/${page.name}`, title: page.title, section: page.section, description: page.description, reads: both(page.needs, page.reads) })),
    ]),
    ...fixedFor(role).map(({ to, title, description }): Page => ({ to, title, section: GROUPS.setup, description, reads: [] })),
  ];
}
const both = (needs: string[], reads: string[]) => [...new Set([...needs, ...reads])];

/** A source that leads to a page this person can't open keeps its words and loses its link. */
export const withoutClosed = <T extends { link: string | null }>(pages: readonly Page[], sources: readonly T[]): T[] => sources.map((source) => (source.link === null || isOpen(pages, source.link) ? source : { ...source, link: null }));

/** Is the page behind a link inside the app in someone's list? */
export const isOpen = (pages: readonly Page[], link: string): boolean => { const path = link.split(/[?#]/)[0]; return pages.some((page) => page.to === path); };

const KINDS: Record<string, string> = {
  companies: "companies", leads: "leads", deals: "deals", daily_metrics: "daily web, search and ad numbers",
  calls: "calls", meetings: "meetings", campaigns: "campaigns", facts: "approved facts",
};
/** ["deals", "leads"] becomes "deals and leads". */
export const kindsInWords = (kinds: readonly string[]): string => new Intl.ListFormat("en-US", { type: "conjunction" }).format(kinds.map((kind) => KINDS[kind] ?? kind));

const SMALL = new Set("a an and any are at be by can could did do does each find for from get go has have how i in is it look many me most much my of on or our page pages see shall should show shows that the their them there this to us was we were what when where which who why will with would you your".split(" "));
const wordsOf = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** "companies" and "company" start alike, and so do "spending" and "spend". */
const stem = (word: string) => word.replace(/(?<=.{4})(?:ies|ing|es|ed|s|y)$/, "");

/**
 * The best match first. Every word counts by its start, so half a word finds a
 * page too. `part` is the share of the words that a page must have.
 */
export function findPages(pages: readonly Page[], text: string, { most = 8, part = 1 }: { most?: number; part?: number } = {}): Page[] {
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
