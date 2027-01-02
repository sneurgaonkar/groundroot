// Reads one public page for news: its lines, what kind of line each one is, and
// the day that the page itself gives for it. When it isn't clear which day goes
// with a line, the line has none, and then it isn't news.
import { BLOCKS, HIDDEN, KEEP_OUT, LIMITS, oneLine, open, plain, publicAddress, site, takeBytes, type Fetch, type gate } from "../brain/website.ts";

export type Line = { text: string; /** 1 to 6 for a headline, 0 for other text. */ level: number; /** It is a link, or stands in one. */ linked: boolean; day: string | null };
export type NewsPage = { url: string; lines: Line[]; links: string[] };
export type Read = { state: "ok"; page: NewsPage } | { state: "refused" | "failed" };

const LETTERS = 200_000;
/** A line longer than this is a sentence that has a day in it, and not the day of an article. */
const DAY_LINE = 80;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DAYS = new RegExp(`\\b${MONTH} (\\d{1,2})(?:st|nd|rd|th)?,? (20\\d\\d)\\b|\\b(\\d{1,2})(?:st|nd|rd|th)? ${MONTH},? (20\\d\\d)\\b|\\b(20\\d\\d)-(\\d\\d)-(\\d\\d)\\b`, "gi");
/** Whole days only. 3/4/2027 is another day in another country, so it counts as none. */
export function daysIn(text: string): string[] {
  return [...text.matchAll(DAYS)].flatMap(([, month, date, year, date2, month2, year2, y, m, d]) => {
    const name = month ?? month2;
    const day = name ? `${year ?? year2}-${String(MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1).padStart(2, "0")}-${(date ?? date2)!.padStart(2, "0")}` : `${y}-${m}-${d}`;
    const time = new Date(`${day}T00:00:00Z`);
    return !Number.isNaN(time.getTime()) && time.toISOString().startsWith(day) ? [day] : [];
  });
}

type Raw = { text: string; level: number; linked: boolean; group: number; days: string[] };
type Group = { parent: number; tag: string; hasLink: boolean };
// A mark is one letter between two characters that no page shows.
const mark = (what: string) => `\u0001${what}\u0001`;
const MARK = /\u0001([^\u0001]*)\u0001/g;
const ITEMS = "article, li, tr", HEADINGS = "h1, h2, h3, h4, h5, h6";

/** The lines a visitor would read, without menus and the foot of the page. Its links come from everywhere, because menus have the best ones. */
export async function readLines(html: Uint8Array<ArrayBuffer>): Promise<Omit<NewsPage, "url">> {
  const asPage = () => new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
  const links: string[] = [];
  await new HTMLRewriter().on("a[href]", { element: (element) => { if (links.length < 500) links.push(plain(element.getAttribute("href") ?? "")); } }).transform(asPage()).arrayBuffer();
  const around = (before: (tag: string) => string, after: string) => ({ element: (element: Element) => { element.before(before(element.tagName)); element.after(after); } });
  const cleaned = new HTMLRewriter()
    .on(`${HIDDEN}, nav, footer, title`, { element: (element) => { element.remove(); } })
    .on(BLOCKS, around(() => "\n", "\n"))
    .on(ITEMS, around((tag) => `\n${mark(`+${tag}`)}\n`, `\n${mark("-")}\n`))
    .on(HEADINGS, around((tag) => `\n${mark(tag)}\n`, `\n${mark("h0")}\n`))
    .on("a[href]", around(() => mark("a"), mark("b")))
    .on("time[datetime]", { element: (element) => { element.before(mark(`t${element.getAttribute("datetime")!.slice(0, 10)}`)); } })
    .transform(asPage());
  let text = "";
  await new HTMLRewriter().onDocument({ text: (piece) => { if (text.length < LETTERS) text += piece.text; } }).transform(cleaned).arrayBuffer();

  const groups: Group[] = [{ parent: 0, tag: "", hasLink: false }], raw: Raw[] = [];
  let group = 0, level = 0, inLink: boolean = false;
  for (const line of text.slice(0, LETTERS).split("\n")) {
    let linked: boolean = inLink;
    const days: string[] = [];
    for (const [, what] of line.matchAll(MARK)) {
      if (what!.startsWith("+")) { groups.push({ parent: group, tag: what!.slice(1), hasLink: false }); group = groups.length - 1; }
      else if (what === "-") group = groups[group]!.parent;
      else if (/^h\d$/.test(what!)) level = Number(what!.slice(1));
      else if (what === "a") { inLink = linked = true; for (let at = group; ; at = groups[at]!.parent) { groups[at]!.hasLink = true; if (at === 0) break; } }
      else if (what === "b") inLink = false;
      else if (what!.startsWith("t")) days.push(...daysIn(what!.slice(1)));
    }
    const words = oneLine(plain(line.replace(MARK, "")));
    if (words === "") continue;
    raw.push({ text: words, level, linked, group, days: days.length > 0 ? days : words.length <= DAY_LINE ? daysIn(words) : [] });
  }
  return { links, lines: dated(raw, groups) };
}

/** Gives each line the day of the article or the item that it stands in. */
function dated(raw: readonly Raw[], groups: readonly Group[]): Line[] {
  const inGroup = new Map<number, number[]>();
  raw.forEach((line, i) => inGroup.set(line.group, [...(inGroup.get(line.group) ?? []), i]));
  const dayOf = new Map<number, string | null>();
  for (const lines of inGroup.values()) spread(raw, lines, dayOf);
  const articles = groups.filter((one) => one.tag === "article").length;
  /** A point in an article has the article's day. An entry of a list without a day has none, whatever else the page says. */
  const above = (group: number): string | null => {
    const { parent, tag, hasLink } = groups[group]!;
    if (group === 0 || tag === "tr" || (tag === "li" && hasLink) || (tag === "article" && articles > 1)) return null;
    const days = new Set((inGroup.get(parent) ?? []).flatMap((i) => raw[i]!.days));
    return days.size === 1 ? [...days][0]! : days.size === 0 ? above(parent) : null;
  };
  return raw.map(({ text, level, linked, group, days }, i) => {
    const own = (inGroup.get(group) ?? []).some((at) => raw[at]!.days.length > 0);
    return { text, level, linked, day: own ? dayOf.get(i) ?? null : days[0] ?? above(group) };
  });
}

/** Within one list or article: a day belongs to the headline next to it, and holds until the next headline of that size. */
function spread(raw: readonly Raw[], lines: readonly number[], dayOf: Map<number, string | null>): void {
  const at = (place: number) => raw[lines[place] ?? -1];
  const days = lines.flatMap((_, place) => (at(place)!.days.length > 0 ? [place] : []));
  if (days.length === 0) return;
  const isHead = (place: number) => (at(place)?.level ?? 0) > 0;
  const one = new Set(days.map((place) => at(place)!.days[0])).size === 1;
  const before = days.every((place) => isHead(place) || isHead(place + 1)), after = days.every((place) => isHead(place - 1));
  const headOf = (place: number): number | null => {
    if (!one) return before ? (isHead(place) ? place : place + 1) : after ? place - 1 : null;
    for (let back = place; back >= 0; back--) if (isHead(back)) return back;
    const next = lines.findIndex((_, i) => i > place && isHead(i));
    return next < 0 ? null : next;
  };
  const parts = days.map((place) => ({ day: at(place)!.days[0]!, head: headOf(place), from: Math.min(place, headOf(place) ?? place) }));
  lines.forEach((line, place) => {
    const part = parts.findLast(({ from }) => from <= place) ?? null;
    // Several days and no headlines next to them: nobody can tell which line goes with which.
    if (!part || (part.head === null && !one)) return void dayOf.set(line, null);
    const size = part.head === null ? 0 : at(part.head)!.level;
    const over = part.head !== null && lines.some((_, i) => i > part.head! && i <= place && isHead(i) && at(i)!.level <= size);
    dayOf.set(line, over ? null : part.day);
  });
}

/** Opens one page. `mine` says which addresses it may end up at, and each website's robots.txt is asked first. */
export async function readNewsPage(fetcher: Fetch, address: string, mine: (url: URL) => boolean, door: ReturnType<typeof gate>, deadline: number): Promise<Read> {
  const start = publicAddress(address);
  if (!start || !mine(start)) return { state: "failed" };
  let last = start;
  const opened = await open(fetcher, start, undefined, async (url) => { last = url; return mine(url) && door.allowed(url); }, Math.min(deadline, Date.now() + LIMITS.pageMs * 2));
  // Without a readable robots.txt nobody has said no yet, and nothing was opened.
  if (opened === "robots") return { state: mine(last) && (await door.rules.get(last.hostname)) ? "refused" : "failed" };
  if (typeof opened === "string") return { state: "failed" };
  const { response, url } = opened;
  if (!response.ok || !/^(text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get("content-type") ?? "")) {
    await response.body?.cancel();
    return { state: KEEP_OUT.includes(response.status) ? "refused" : "failed" };
  }
  try {
    return { state: "ok", page: { url: url.href, ...(await readLines(await takeBytes(response, LIMITS.pageBytes))) } };
  } catch {
    return { state: "failed" }; // It stopped partway.
  }
}

// --- Which pages ---

/** Job boards that say in public that anyone may read what companies post there: https://github.com/lever/postings-api */
export const JOB_BOARDS = ["jobs.lever.co", "jobs.eu.lever.co"];
const NEWS = /(?:^|[/-])(?:news|newsroom|press|press-releases|media|announcements|blog)(?:[/-]|$)/i;
const CAREERS = /(?:^|[/-])(?:careers?|jobs?|join-us|work-with-us|openings|vacancies)(?:[/-]|$)/i;
/** The company's website and what stands below it, such as careers.fernhollow.example. */
export const ownPages = (domain: string) => { const home = domain.toLowerCase().replace(/^www\./, ""); return (url: URL): boolean => site(url) === home || url.hostname.endsWith(`.${home}`); };
export const pageKey = (url: URL): string => `${site(url)}${url.pathname.replace(/\/+$/, "")}`;

const asUrls = ({ url, links }: NewsPage): URL[] => links.flatMap((link) => {
  const found = URL.canParse(link, url) ? publicAddress(new URL(link, url).href) : null;
  if (!found) return [];
  found.search = "";
  return [found];
});
/** The page with the shortest address is the one with the list. */
const first = (urls: URL[]): URL | null => urls.toSorted((a, b) => a.pathname.length - b.pathname.length)[0] ?? null;
export function listPages(home: NewsPage, mine: (url: URL) => boolean): { news: URL | null; careers: URL | null } {
  const own = asUrls(home).filter(mine);
  return {
    news: first(own.filter((url) => NEWS.test(url.pathname) || /^(?:news|newsroom|press|blog)\./i.test(url.hostname))),
    careers: first(own.filter((url) => CAREERS.test(url.pathname) || /^(?:careers|jobs)\./i.test(url.hostname))),
  };
}
/** What stands below a list: its articles or job ads, in the order of the page. */
export function pagesBelow(list: NewsPage, mine: (url: URL) => boolean): URL[] {
  const from = new URL(list.url), base = `${from.pathname.replace(/\/+$/, "")}/`, seen = new Set([pageKey(from)]);
  return asUrls(list).filter((url) => {
    const key = pageKey(url);
    if (seen.has(key) || !mine(url) || url.hostname !== from.hostname || !url.pathname.startsWith(base)) return false;
    seen.add(key);
    return true;
  });
}
/** The company's own list on a job board, if its careers page leads there. Only below the company's own name. */
export function jobBoard(careers: NewsPage): { url: URL; mine: (url: URL) => boolean } | null {
  for (const url of asUrls(careers)) {
    const name = url.pathname.split("/")[1];
    if (!JOB_BOARDS.includes(url.hostname) || !name) continue;
    const list = new URL(`https://${url.hostname}/${name}`);
    return { url: list, mine: (to) => to.hostname === list.hostname && (to.pathname === list.pathname || to.pathname.startsWith(`${list.pathname}/`)) };
  }
  return null;
}
