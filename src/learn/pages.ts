// Which pages of a website are worth reading to learn what a company does, and
// reading them. The same rules as for every website: public https addresses,
// robots.txt first, and limits on size, number and time.
import { gate, LIMITS, open, publicAddress, readHtml, site, takeBytes, type Fetch } from "../brain/website.ts";
import { AppError } from "../core/errors.ts";
import { pageKey, readSitePage, type SiteText } from "../site/index.ts";
import { readSitemap } from "../site/sitemap.ts";

export const MOST_PAGES = { website: 50, docs: 80 };
const AT_ONCE = 4;
/** A long page says what it has to say early on. */
const PAGE_LETTERS = 12_000;

/** Pages that say what a company does, best first. */
const USEFUL = ["pricing", "plans", "product", "platform", "feature", "solution", "compare", "alternative", "-vs-", "about", "company", "use-case", "customer", "case-stud", "industr", "why", "who-we", "how-it-works", "integration", "faq", "security", "services"];
const POOR = /\/(?:blog|news|press|events?|webinars?|podcasts?|resources|articles?|posts?|changelog|releases?|updates?|stories|library|glossary|templates?)(?:\/|$)/i;
/** Pages about something else: the law, jobs, accounts, and lists of other pages. */
const SKIP = /\/(?:privacy|terms|legal|cookies?|gdpr|dpa|imprint|impressum|careers?|jobs?|log-?in|sign-?(?:in|up)|register|account|cart|checkout|search|tags?|categor(?:y|ies)|authors?|page\/\d+|feed|wp-[a-z]+|cdn-cgi|unsubscribe|thank-?you|404)(?:[/.-]|$)|\.(?:pdf|jpe?g|png|gif|svg|webp|zip|xml|json|txt|css|js|mp4|docx?|xlsx?|pptx?)$/i;
/** "/de/", "/pt-br/": the same page in another language. */
const languageIn = (path: string): string | null => /^\/([a-z]{2}(?:-[a-z]{2,4})?)(?=\/|$)/i.exec(path)?.[1]?.toLowerCase() ?? null;
const ENGLISH = /^en(-|$)/;

const rank = (path: string): number => {
  const low = path.toLowerCase(), found = USEFUL.findIndex((word) => low.includes(word));
  return POOR.test(low) ? 90 : found < 0 ? 50 : found;
};
const depth = (path: string): number => path.split("/").filter(Boolean).length;

export type Place = "website" | "docs";
/** Best first. What is left out is counted, never silently dropped. */
export function choosePages(start: URL, found: readonly string[], kind: Place, most = MOST_PAGES[kind]): { urls: string[]; left: number } {
  // "/docs" without a last slash is a folder too, if there are pages below it.
  const below = `${start.pathname}/`, isFolder = !start.pathname.endsWith("/") && found.some((one) => URL.canParse(one) && site(new URL(one)) === site(start) && new URL(one).pathname.startsWith(below));
  const own = languageIn(start.pathname), folder = kind !== "docs" ? "/" : isFolder ? below : start.pathname.replace(/[^/]*$/, "");
  const known = new Map<string, URL>([[pageKey(start.href)!, start]]);
  for (const one of found) {
    const url = publicAddress(one);
    if (!url || site(url) !== site(start) || url.href.length > 500 || SKIP.test(url.pathname) || !url.pathname.startsWith(folder)) continue;
    const language = languageIn(url.pathname);
    if (language !== null && language !== own && !(own === null && ENGLISH.test(language))) continue;
    url.search = "";
    const key = pageKey(url.href)!;
    if (!known.has(key)) known.set(key, url);
  }
  const rest = [...known.values()].slice(1).map((url, at) => ({ url, at, rank: kind === "docs" ? 0 : rank(url.pathname), depth: depth(url.pathname) }))
    .sort((a, b) => a.rank - b.rank || (kind === "docs" ? 0 : a.depth - b.depth) || a.at - b.at);
  // Articles say little about the product, so a few are enough, however many there are.
  const articles = rest.filter((one) => one.rank === 90), useful = rest.filter((one) => one.rank !== 90);
  const chosen = [...useful, ...articles.slice(0, 5)].slice(0, most - 1);
  return { urls: [start.href, ...chosen.map(({ url }) => url.href)], left: rest.length - chosen.length };
}

/** The website's own list of pages, or else what its first page links to. */
export async function planPages(fetcher: Fetch, typed: string, own: string | undefined, kind: Place): Promise<{ urls: string[]; left: number }> {
  const start = publicAddress(typed, own);
  if (!start) throw new AppError("website_address");
  const first = await readSitePage(fetcher, start.href, { own });
  if (first.state === "refused") throw new AppError("website_robots");
  // A page that is drawn in the browser has an address that answers, and no text.
  const home = first.state === "ok" ? new URL(first.page.url) : start;
  const map = await readSitemap(fetcher, new URL("/", home).href, own);
  const linked = first.state === "ok" ? await linksOf(fetcher, home, own) : [];
  if (first.state !== "ok" && map.pages.length === 0) throw new AppError("website_unreachable");
  return choosePages(home, [...linked, ...map.pages.map(({ url }) => url)], kind);
}

/** Every link on the page, menus included, because they lead to the pages that matter. */
async function linksOf(fetcher: Fetch, home: URL, own: string | undefined): Promise<string[]> {
  const deadline = Date.now() + 20_000, { allowed } = gate(fetcher, own, deadline);
  const opened = await open(fetcher, home, own, allowed, deadline);
  if (typeof opened === "string") return [];
  const { links } = await readHtml(await takeBytes(opened.response, LIMITS.pageBytes));
  return links.flatMap((link) => (URL.canParse(link, opened.url.href) ? [new URL(link, opened.url.href).href] : []));
}

export type Text = { /** An address, or the name of a file. */ ref: string; title: string | null; text: string };
export type Unread = { ref: string; why: "refused" | "failed" };
const textOf = ({ title, lines }: SiteText): string => [title, ...lines].filter(Boolean).join("\n").slice(0, PAGE_LETTERS);

/** A few at a time. Lines that a page before it had too, such as a footer, are left out. */
export async function readPages(fetcher: Fetch, urls: readonly string[], own: string | undefined, allMs = 120_000): Promise<{ texts: Text[]; unread: Unread[] }> {
  const deadline = Date.now() + allMs, door = gate(fetcher, own, deadline);
  const texts: Text[] = [], unread: Unread[] = [], seen = new Set<string>();
  for (let at = 0; at < urls.length; at += AT_ONCE) {
    const some = await Promise.all(urls.slice(at, at + AT_ONCE).map(async (url) => ({ url, read: await readSitePage(fetcher, url, { own, door }) })));
    for (const { url, read } of some) {
      if (read.state !== "ok") { unread.push({ ref: url, why: read.state }); continue; }
      const lines = textOf(read.page).split("\n").filter((line) => line.length < 40 || !seen.has(line));
      for (const line of lines) seen.add(line);
      texts.push({ ref: read.page.url, title: read.page.title, text: lines.join("\n") });
    }
  }
  return { texts, unread };
}
