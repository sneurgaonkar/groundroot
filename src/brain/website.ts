// Reads a few public web pages, and nothing else. Every address is checked
// before it is opened, redirects included, so this can't be used to look
// inside a private network. No cookies, no sign-in, no scripts.
import { AppError } from "../core/errors.ts";
import "./errors.ts";

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export type WebPage = { url: string; text: string };
export type PageResult = { url: string; read: boolean; note: string | null };

export const LIMITS = { pages: 5, pageBytes: 1_000_000, robotsBytes: 200_000, textLetters: 12_000, redirects: 4, pageMs: 10_000, allMs: 45_000 };
const AGENT = "Groundroot";
const HEADERS = { "user-agent": `${AGENT} (reads public pages that a person picked)`, accept: "text/html,application/xhtml+xml", "accept-language": "en-US,en" };
/** Endings that never belong to a public website. */
const PRIVATE = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|private|arpa|onion|test|invalid|localdomain)$/;

/** Null unless it is a plain https address of a public website. */
export function publicAddress(typed: string, own?: string): URL | null {
  const full = /^[a-z][a-z0-9+.-]*:/i.test(typed) && !/^[^/:]+:\d+(\/|$)/.test(typed) ? typed : `https://${typed}`;
  if (!URL.canParse(full)) return null;
  const url = new URL(full);
  const host = url.hostname.replace(/\.$/, "");
  // The URL parser has already turned 0x7f.1 and 2130706433 into 127.0.0.1. An IPv6 address keeps its [ ].
  const named = /^([a-z0-9_]([a-z0-9_-]*[a-z0-9_])?\.)+(xn--[a-z0-9-]+|[a-z]{2,63})$/.test(host) && host.length <= 253;
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password || !named || PRIVATE.test(host) || host === own) return null;
  url.hostname = host;
  url.hash = "";
  return url;
}

type Opened = { url: URL; response: Response };
/** Follows redirects by hand, because each stop needs the same check. */
export async function open(fetcher: Fetch, start: URL, own: string | undefined, allowed: (url: URL) => Promise<boolean>, deadline: number, accept = HEADERS.accept): Promise<Opened | "refused" | "robots" | "failed"> {
  let url = start;
  for (let hop = 0; hop <= LIMITS.redirects; hop++) {
    if (!(await allowed(url))) return "robots";
    const left = Math.min(LIMITS.pageMs, deadline - Date.now());
    if (left <= 0) return "failed";
    let response: Response;
    try {
      response = await fetcher(url.href, { headers: { ...HEADERS, accept }, redirect: "manual", signal: AbortSignal.timeout(left) });
    } catch {
      return "failed"; // No answer. The page is listed as not read.
    }
    const to = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
    if (to === null) return { url, response };
    await response.body?.cancel();
    const next = URL.canParse(to, url.href) ? publicAddress(new URL(to, url.href).href, own) : null;
    if (!next) return "refused";
    url = next;
  }
  return "failed";
}

/** Stops at the limit and uses what came before it. */
export async function takeBytes(response: Response, most: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = response.body?.getReader();
  const parts: Uint8Array[] = [];
  for (let size = 0; reader && size < most;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value.subarray(0, most - size));
    size += value.length;
  }
  await reader?.cancel();
  return new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer());
}

// --- robots.txt (RFC 9309) ---

type Rule = { allow: boolean; path: string };
/** The rules for us by name, or else those for everyone. */
export function robotsRules(text: string): Rule[] {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let naming = false;
  for (const line of text.split(/\r\n?|\n/).slice(0, 5000)) {
    const [, field, value] = /^\s*([a-z-]+)\s*:\s*([^#]*)/i.exec(line) ?? [];
    if (!field) continue;
    const name = field.toLowerCase(), said = value!.trim();
    if (name === "user-agent") {
      if (!naming) groups.push({ agents: [], rules: [] });
      groups.at(-1)!.agents.push(said.toLowerCase());
      naming = true;
    } else if (name === "allow" || name === "disallow") {
      naming = false;
      if (said !== "") groups.at(-1)?.rules.push({ allow: name === "allow", path: said });
    }
  }
  const ours = groups.filter((group) => group.agents.includes(AGENT.toLowerCase()));
  return (ours.length > 0 ? ours : groups.filter((group) => group.agents.includes("*"))).flatMap((group) => group.rules);
}
/** The longest rule that fits wins, and "allow" wins a tie. */
export function robotsAllow(rules: readonly Rule[], path: string): boolean {
  let best: Rule | null = null;
  for (const rule of rules) if (fits(rule.path, path) && (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow))) best = rule;
  return best?.allow ?? true;
}
/** "*" stands for anything and a last "$" for the end. Written out, because a made-up pattern could make a regular expression run for hours. */
function fits(pattern: string, path: string): boolean {
  const ends = pattern.endsWith("$");
  const parts = (ends ? pattern.slice(0, -1) : pattern).split("*");
  if (!path.startsWith(parts[0]!)) return false;
  let at = parts[0]!.length;
  for (const [i, part] of parts.slice(1).entries()) {
    const last = ends && i === parts.length - 2;
    const found = last ? path.length - part.length : path.indexOf(part, at);
    if (found < at || (last && !path.endsWith(part))) return false;
    at = found + part.length;
  }
  return !ends || parts.length > 1 || at === path.length;
}

// --- Text ---

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", copy: "©", reg: "®", trade: "™", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", bull: "•", middot: "·", euro: "€", pound: "£", times: "×" };
export const plain = (text: string): string => text
  .replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));/gi, (all, hex?: string, decimal?: string, name?: string) => {
    if (name) return NAMED[name.toLowerCase()] ?? all;
    const code = hex ? parseInt(hex, 16) : Number(decimal);
    return code > 31 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : " ";
  });
export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

export const HIDDEN = "script, style, noscript, template, svg, iframe, object, canvas, select, textarea, [hidden], [aria-hidden=true]";
export const BLOCKS = "p, div, section, article, header, footer, main, nav, aside, h1, h2, h3, h4, h5, h6, ul, ol, li, dl, dt, dd, table, tr, td, th, blockquote, pre, figure, figcaption, form, button, br, hr, title, option";

/** The words a visitor would read, and where the page links to. */
export async function readHtml(html: Uint8Array<ArrayBuffer>, letters = LIMITS.textLetters): Promise<{ title: string; text: string; links: string[] }> {
  // First take out what isn't text and put a line break around each block, then collect what is left.
  const cleaned = new HTMLRewriter()
    .on(HIDDEN, { element: (element) => { element.remove(); } })
    .on(BLOCKS, { element: (element) => { element.before("\n"); element.after("\n"); } })
    .transform(new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } }));
  let text = "", title = "";
  const links: string[] = [];
  const read = new HTMLRewriter()
    .on("title", { text: (piece) => { if (title.length < 1_000) title += piece.text; } })
    .on("a[href]", { element: (element) => { if (links.length < 500) links.push(plain(element.getAttribute("href") ?? "")); } })
    .onDocument({ text: (piece) => { if (text.length < letters * 4) text += piece.text; } })
    .transform(cleaned);
  await read.arrayBuffer();
  const lines = plain(text).split("\n").map(oneLine).filter((line) => line !== "");
  // Menus come first on most pages, and repeat. Each line counts once.
  return { title: oneLine(plain(title)).slice(0, 200), text: [...new Set(lines)].join("\n").slice(0, letters), links };
}

const USEFUL = ["pricing", "plans", "product", "platform", "features", "solutions", "about", "company", "customers", "why", "who-we-help", "industries"];
const rank = (path: string): number => { const found = USEFUL.findIndex((word) => path.toLowerCase().includes(word)); return found < 0 ? 99 : found; };
/** "www." is the same website. */
export const site = (url: URL): string => url.hostname.replace(/^www\./, "");

/** Asks each website's robots.txt once, before any of its pages. */
export function gate(fetcher: Fetch, own: string | undefined, deadline: number) {
  const rules = new Map<string, Promise<Rule[] | null>>();
  /** Where the website says its lists of pages are. They count for every program, whatever group they stand in. */
  const sitemaps = new Map<string, string[]>();
  /** No robots.txt means yes. One that can't be read means no, as the standard says. */
  const loadRules = async (host: string): Promise<Rule[] | null> => {
    const opened = await open(fetcher, new URL(`https://${host}/robots.txt`), own, async () => true, deadline);
    if (typeof opened === "string") return null;
    const { status } = opened.response;
    if (status >= 200 && status < 300) {
      const text = new TextDecoder().decode(await takeBytes(opened.response, LIMITS.robotsBytes));
      sitemaps.set(host, text.split(/\r\n?|\n/).slice(0, 5000).flatMap((line) => /^\s*sitemap\s*:\s*(\S+)/i.exec(line)?.[1] ?? []));
      return robotsRules(text);
    }
    await opened.response.body?.cancel();
    return status >= 400 && status < 500 ? [] : null;
  };
  const allowed = async (url: URL): Promise<boolean> => {
    if (!rules.has(url.hostname)) rules.set(url.hostname, loadRules(url.hostname));
    const found = await rules.get(url.hostname);
    return found !== null && found !== undefined && robotsAllow(found, url.pathname + url.search);
  };
  return { allowed, rules, sitemaps };
}

/** The given page and the few it links to that most often say what a company does. */
export async function readWebsite(fetcher: Fetch, typed: string, own: string, { pages: most, allMs } = { pages: LIMITS.pages, allMs: LIMITS.allMs }): Promise<{ pages: WebPage[]; results: PageResult[] }> {
  const start = publicAddress(typed, own);
  if (!start) throw new AppError("website_address");
  const deadline = Date.now() + allMs;
  const { allowed, rules } = gate(fetcher, own, deadline);

  const pages: WebPage[] = [];
  const results: PageResult[] = [];
  const waiting: URL[] = [start];
  const known = new Set([start.href]);
  let home = "";
  while (waiting.length > 0 && results.length < most) {
    const url = waiting.shift()!;
    const note = (words: string) => results.push({ url: url.href, read: false, note: words });
    const opened = await open(fetcher, url, own, allowed, deadline);
    if (opened === "robots") { if (results.length === 0 && (await rules.get(url.hostname)) !== null) throw new AppError("website_robots"); note("The website asks programs not to read it, or its robots.txt didn't open."); continue; }
    if (opened === "refused") { note("It sends visitors to an address we don't open."); continue; }
    if (opened === "failed") { note("It didn't answer in time."); continue; }
    const { response, url: at } = opened;
    if (!response.ok || !/^(text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get("content-type") ?? "")) {
      await response.body?.cancel();
      note(response.ok ? "It isn't a web page." : `It answered with an error (${response.status}).`);
      continue;
    }
    if (home !== "" && site(at) !== home) { await response.body?.cancel(); note("It leads to another website."); continue; }
    if (home !== "" && pages.some((page) => page.url === at.href)) { await response.body?.cancel(); continue; }
    let found: { text: string; links: string[] };
    try {
      found = await readHtml(await takeBytes(response, LIMITS.pageBytes));
    } catch {
      note("It stopped partway.");
      continue;
    }
    if (home === "") {
      home = site(at);
      const next = found.links.flatMap((link) => (URL.canParse(link, at.href) ? publicAddress(new URL(link, at.href).href, own) ?? [] : []))
        .filter((link) => site(link) === home && rank(link.pathname) < 99).map((link) => { link.search = ""; return link; })
        .sort((a, b) => rank(a.pathname) - rank(b.pathname) || a.pathname.length - b.pathname.length);
      known.add(at.href);
      for (const link of next) if (!known.has(link.href)) { known.add(link.href); waiting.push(link); }
    }
    if (found.text.length < 40) { note("There is almost no text on it."); continue; }
    pages.push({ url: at.href, text: found.text });
    results.push({ url: at.href, read: true, note: null });
  }
  if (pages.length === 0) throw new AppError(results.some((page) => page.note?.startsWith("There is almost")) ? "website_no_text" : "website_unreachable");
  return { pages, results };
}

/** What a website answers to say that programs aren't welcome, that a page needs a sign-in, or that it wants money. */
export const KEEP_OUT = [401, 402, 403, 451];
export type OnePage =
  | { state: "ok"; title: string; text: string; /** Longer than we read, so its end is missing. */ cut: boolean }
  /** The website doesn't want programs on this page. */
  | { state: "refused" }
  | { state: "failed" };

/** Reads one page, for comparing it with itself later. A page that sends visitors to another website counts as failed. */
export async function readPage(fetcher: Fetch, address: string, own?: string, { letters, allMs } = { letters: 200_000, allMs: 20_000 }): Promise<OnePage> {
  const start = publicAddress(address, own);
  if (!start) return { state: "failed" };
  const deadline = Date.now() + allMs;
  const { allowed, rules } = gate(fetcher, own, deadline);
  let last = start;
  const opened = await open(fetcher, start, own, async (url) => { last = url; return site(url) === site(start) && allowed(url); }, deadline);
  // Without a readable robots.txt nobody has said no yet, so tomorrow it is asked again.
  if (opened === "robots") return { state: site(last) === site(start) && (await rules.get(last.hostname)) !== null ? "refused" : "failed" };
  if (typeof opened === "string") return { state: "failed" };
  const { response } = opened;
  if (!response.ok || !/^(text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get("content-type") ?? "")) {
    await response.body?.cancel();
    return { state: KEEP_OUT.includes(response.status) ? "refused" : "failed" };
  }
  try {
    const bytes = await takeBytes(response, LIMITS.pageBytes);
    const { title, text } = await readHtml(bytes, letters);
    const cut = bytes.length >= LIMITS.pageBytes || text.length >= letters;
    if (text.length < 40) return { state: "failed" };
    // The last line may have lost its end.
    return { state: "ok", title, text: cut ? text.slice(0, Math.max(text.lastIndexOf("\n"), 0)) : text, cut };
  } catch {
    return { state: "failed" }; // It stopped partway.
  }
}
