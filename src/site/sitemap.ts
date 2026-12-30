// Finds a website's own list of its public pages and reads it. The same rules
// as for any other page: https, public names, robots.txt, and limits on size,
// number and time. Whatever a limit leaves out is counted and said.
import { gate, open, plain, publicAddress, site, takeBytes, type Fetch } from "../brain/website.ts";
import { pageKey } from "./address.ts";

export const SITEMAP_LIMITS = { files: 20, fileBytes: 5_000_000, pages: 2_000, letters: 500, allMs: 60_000 };
export type Listed = { url: string; /** The day the list says it last changed. */ changedOn: string | null };
export type Sitemap = {
  state: "ok" | "none" | "refused" | "failed";
  pages: Listed[];
  /** What isn't in `pages`, in whole sentences. */
  leftOut: string[];
  /** False when a file or a page is missing, so that nobody takes a missing page for a deleted one. */
  complete: boolean;
};

export async function readSitemap(fetcher: Fetch, website: string, own?: string, limits = SITEMAP_LIMITS): Promise<Sitemap> {
  const home = publicAddress(website, own);
  if (!home) return { state: "failed", pages: [], leftOut: [], complete: false };
  const deadline = Date.now() + limits.allMs;
  const { allowed, rules, sitemaps } = gate(fetcher, own, deadline);
  const start = new URL("/sitemap.xml", home);
  const welcome = await allowed(start);
  const named = (sitemaps.get(home.hostname) ?? []).flatMap((one) => (URL.canParse(one, home.href) ? publicAddress(new URL(one, home.href).href, own) ?? [] : []));
  const waiting = (named.length > 0 ? named : [start]).map((url) => ({ url, top: true }));
  // A robots.txt that can't be opened means no, but only for today.
  if (!welcome && named.length === 0) return { state: (await rules.get(home.hostname)) ? "refused" : "failed", pages: [], leftOut: [], complete: false };

  const known = new Set(waiting.map(({ url }) => url.href));
  const pages = new Map<string, Listed>();
  const missed = { files: 0, elsewhere: 0, address: 0, tooMany: 0, cut: 0, robots: 0 };
  let read = 0, refused = 0, missing = 0;
  for (let next = waiting.shift(); next; next = waiting.shift()) {
    if (read + missed.files >= limits.files || Date.now() >= deadline) { missed.files += 1 + waiting.length; break; }
    if (site(next.url) !== site(home)) { missed.files++; continue; }
    const opened = await open(fetcher, next.url, own, allowed, deadline, "application/xml,text/xml;q=0.9,*/*;q=0.5");
    if (typeof opened === "string" || !opened.response.ok) {
      if (typeof opened !== "string") { await opened.response.body?.cancel(); if ([404, 410].includes(opened.response.status)) missing++; }
      if (opened === "robots") refused++;
      missed.files++;
      continue;
    }
    let text: string, cut: boolean;
    try {
      ({ text, cut } = await textOf(opened.response, limits.fileBytes));
    } catch {
      missed.files++; // It stopped partway, or wasn't what its name says.
      continue;
    }
    read++;
    if (cut) missed.cut++;
    // A list of lists holds no other list of lists.
    if (next.top) for (const { loc } of entries(text, "sitemap")) {
      const url = URL.canParse(loc) ? publicAddress(loc, own) : null;
      if (!url) missed.files++;
      else if (!known.has(url.href)) { known.add(url.href); waiting.push({ url, top: false }); }
    }
    for (const { loc, lastmod } of entries(text, "url")) {
      const url = URL.canParse(loc) ? publicAddress(loc, own) : null;
      if (!url || url.href.length > limits.letters || /@|%40/i.test(url.href)) { missed.address++; continue; }
      if (site(url) !== site(home)) { missed.elsewhere++; continue; }
      const key = pageKey(url.href)!;
      if (pages.has(key)) { if (pages.get(key)!.url !== url.href && url.search) missed.address++; continue; }
      if (pages.size >= limits.pages) { missed.tooMany++; continue; }
      if (!(await allowed(url))) { missed.robots++; continue; }
      pages.set(key, { url: url.href, changedOn: dayOf(lastmod) });
    }
  }
  const state = read > 0 ? "ok" : refused > 0 ? "refused" : missing > 0 && missing === missed.files ? "none" : "failed";
  const count = (n: number, one: string, many: string) => (n === 0 ? [] : [n === 1 ? `1 ${one}` : `${n.toLocaleString("en-US")} ${many}`]);
  return {
    state, pages: [...pages.values()], complete: missed.files + missed.cut + missed.tooMany === 0,
    leftOut: state !== "ok" ? [] : [
      ...count(missed.tooMany, `page is left out, because Groundroot reads the first ${limits.pages.toLocaleString("en-US")}.`, `pages are left out, because Groundroot reads the first ${limits.pages.toLocaleString("en-US")}.`),
      ...count(missed.files, "file of the website's list of pages couldn't be read.", "files of the website's list of pages couldn't be read."),
      ...count(missed.cut, "file of the list was too long, so its end is missing.", "files of the list were too long, so their ends are missing."),
      ...count(missed.robots, "page is left out, because the website asks programs not to read it.", "pages are left out, because the website asks programs not to read them."),
      ...count(missed.elsewhere, "page is left out, because it is on another website.", "pages are left out, because they are on another website."),
      ...count(missed.address, "page is left out, because its address can't be used: too long, not https, with an email in it, or different from another one only after a question mark.", "pages are left out, because their addresses can't be used: too long, not https, with an email in them, or different from another one only after a question mark."),
    ],
  };
}

/** Some lists come packed. Packed or not, no more than `most` bytes are read. */
async function textOf(response: Response, most: number): Promise<{ text: string; cut: boolean }> {
  let bytes = await takeBytes(response, most);
  let cut = bytes.length >= most;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    bytes = await takeBytes(new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))), most);
    cut ||= bytes.length >= most;
  }
  return { text: new TextDecoder().decode(bytes), cut };
}

/** Cut at each opening tag instead of looking for pairs, because a made-up list could make a pattern run for hours. */
function* entries(xml: string, tag: "url" | "sitemap"): Generator<{ loc: string; lastmod: string }> {
  for (const piece of xml.split(new RegExp(`<${tag}(?=[\\s>])`, "i")).slice(1)) {
    const inside = piece.slice(0, 5_000);
    const loc = between(inside, "loc");
    if (loc) yield { loc, lastmod: between(inside, "lastmod") };
  }
}
function between(text: string, tag: string): string {
  const lower = text.toLowerCase();
  const from = lower.indexOf(`<${tag}>`);
  const to = from < 0 ? -1 : lower.indexOf(`</${tag}>`, from);
  return to < 0 ? "" : plain(text.slice(from + tag.length + 2, to).replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, "")).trim();
}

/** A real day that isn't in the future, or nothing. */
export function dayOf(text: string | null | undefined, today = new Date().toISOString().slice(0, 10)): string | null {
  const day = /^\s*(\d{4}-\d{2}-\d{2})/.exec(text ?? "")?.[1];
  if (!day || day > today || day < "1990-01-01" || Number.isNaN(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) return null;
  return day;
}
