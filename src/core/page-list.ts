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
  { to: "/runs", title: "Runs", description: "What ran by itself, when, what it read, and why it failed.", roles: ["owner"] },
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
  companies: "companies", leads: "leads", deals: "deals", daily_metrics: "daily web, search and ad numbers", search_rows: "searches",
  calls: "calls", meetings: "meetings", campaigns: "campaigns", facts: "approved facts",
};
/** ["deals", "leads"] becomes "deals and leads". */
export const kindsInWords = (kinds: readonly string[]): string => new Intl.ListFormat("en-US", { type: "conjunction" }).format(kinds.map((kind) => KINDS[kind] ?? kind));
