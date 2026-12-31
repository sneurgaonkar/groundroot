// One page of the company's own website: its title, its dates, how long it is
// and what it says, without the menus around it.
import { BLOCKS, gate, HIDDEN, KEEP_OUT, LIMITS, open, plain, publicAddress, readHtml, site, takeBytes, type Fetch } from "../brain/website.ts";
import { dayOf } from "./sitemap.ts";

/** A paragraph or list item, word for word, and which of its letters are part of a link already: from and up to. */
export type Prose = { text: string; linked: [from: number, to: number][] };
export type SiteText = {
  /** Where it was read, after any redirect within the website. */
  url: string; title: string | null; kind: "article" | "page"; publishedOn: string | null; changedOn: string | null; words: number;
  /** One for each paragraph, heading or list item, word for word, without menus, header and footer. */
  lines: string[];
  /** The same without headings, buttons and captions, for whoever looks for a place in a sentence. */
  prose: Prose[];
  /** The addresses its text links to already. */
  links: string[];
  /** Longer than we read, so its end is missing. */
  cut: boolean;
};
export type ReadPage = { state: "ok"; page: SiteText } | { /** The website doesn't want programs on it. */ state: "refused" } | { state: "failed" };

const LETTERS = 100_000;
const AROUND = "nav, header, footer, aside, form, dialog, [role=navigation], [role=banner], [role=contentinfo]";
const ARTICLE_PATH = /\/(blog|guides?|articles?|resources|news|insights|learn|posts?|stories)\/[^/]/i;

/** Pass one `gate` for many pages, so that robots.txt is asked for once. */
export async function readSitePage(fetcher: Fetch, address: string, { own, allMs = 20_000, door }: { own?: string; allMs?: number; door?: ReturnType<typeof gate> } = {}): Promise<ReadPage> {
  const start = publicAddress(address, own);
  if (!start) return { state: "failed" };
  const deadline = Date.now() + allMs;
  const { allowed, rules } = door ?? gate(fetcher, own, deadline);
  let last = start;
  const opened = await open(fetcher, start, own, async (url) => { last = url; return site(url) === site(start) && allowed(url); }, deadline);
  if (opened === "robots") return { state: site(last) === site(start) && (await rules.get(last.hostname)) ? "refused" : "failed" };
  if (typeof opened === "string") return { state: "failed" };
  const { response, url } = opened;
  if (!response.ok || !/^(text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get("content-type") ?? "")) {
    await response.body?.cancel();
    return { state: KEEP_OUT.includes(response.status) ? "refused" : "failed" };
  }
  try {
    const bytes = await takeBytes(response, LIMITS.pageBytes);
    const [about, whole] = await Promise.all([aboutOf(bytes), readHtml(bytes, LETTERS)]);
    const middle = await without(bytes, AROUND), inside = await readHtml(middle, LETTERS);
    // Some pages put everything into what is called a header.
    const useWhole = inside.text.length < 40;
    const { text, links } = useWhole ? whole : inside;
    if (text.length < 40) return { state: "failed" };
    const lines = text.split("\n").filter((line) => line !== whole.title);
    return { state: "ok", page: {
      url: url.href, title: whole.title || null, lines, prose: await proseOf(useWhole ? bytes : middle), links, cut: bytes.length >= LIMITS.pageBytes || text.length >= LETTERS,
      words: lines.reduce((sum, line) => sum + (line.match(/[\p{L}\p{N}][\p{L}\p{N}'’.,-]*/gu)?.length ?? 0), 0),
      kind: about.article || ARTICLE_PATH.test(url.pathname) ? "article" : "page", publishedOn: about.publishedOn, changedOn: about.changedOn ?? about.publishedOn,
    } };
  } catch {
    return { state: "failed" }; // It stopped partway.
  }
}

const htmlOf = (bytes: Uint8Array<ArrayBuffer>) => new Response(bytes, { headers: { "content-type": "text/html; charset=utf-8" } });
const without = async (bytes: Uint8Array<ArrayBuffer>, what: string) => new Uint8Array(await new HTMLRewriter().on(what, { element: (element) => { element.remove(); } }).transform(htmlOf(bytes)).arrayBuffer());

const NO_PROSE = "title, h1, h2, h3, h4, h5, h6, [role=heading], button, [role=button], label, code, pre, figcaption, option";
/** Three characters that mean nothing in any text, for a break and for both ends of a link. */
const [BREAK, OPEN, CLOSE] = ["\ue000", "\ue001", "\ue002"];
async function proseOf(bytes: Uint8Array<ArrayBuffer>): Promise<Prose[]> {
  const parted = new HTMLRewriter()
    .on(HIDDEN, { element: (element) => { element.remove(); } })
    .on(NO_PROSE, { element: (element) => { element.before(BREAK); element.remove(); } })
    .on(BLOCKS, { element: (element) => { element.before(BREAK); element.after(BREAK); } })
    .transform(htmlOf(bytes));
  let all = "", inLinks = 0;
  await new HTMLRewriter()
    // One that is never closed counts to the end of the page: a place too few is better than a link within a link.
    .on("a", { element: (element) => { inLinks++; element.onEndTag((end) => { if (end.name.toLowerCase() === "a") inLinks--; }); } })
    .onDocument({ text: (piece) => { if (all.length < LETTERS * 4) all += inLinks > 0 ? piece.text.split(BREAK).map((part) => OPEN + part + CLOSE).join(BREAK) : piece.text; } })
    .transform(parted).arrayBuffer();
  let left = LETTERS;
  return all.split(BREAK).flatMap((block) => {
    const one: Prose = { text: "", linked: [] };
    for (const part of block.replaceAll(CLOSE + OPEN, "").split(CLOSE)) {
      const [before = "", inside = ""] = part.split(OPEN);
      add(one, before);
      const from = one.text.length;
      add(one, inside);
      if (one.text.length > from) one.linked.push([from, one.text.length]);
    }
    one.text = one.text.trimEnd();
    left -= one.text.length;
    return one.text && left >= 0 ? [one] : [];
  });
}
const add = (to: Prose, raw: string) => {
  const words = plain(raw).replace(/[\ue000-\uf8ff]/g, "").replace(/\s+/g, " ");
  to.text += to.text === "" || to.text.endsWith(" ") ? words.trimStart() : words;
};

/** What the page tells search engines about itself. Its own dates are better than those of the list, which often holds the day the website was built. */
async function aboutOf(bytes: Uint8Array<ArrayBuffer>): Promise<{ article: boolean; publishedOn: string | null; changedOn: string | null }> {
  const meta = new Map<string, string>();
  let data = "";
  await new HTMLRewriter()
    .on("meta[content]", { element: (element) => {
      const name = (element.getAttribute("property") ?? element.getAttribute("name") ?? element.getAttribute("itemprop") ?? "").toLowerCase();
      if (name && !meta.has(name) && meta.size < 200) meta.set(name, element.getAttribute("content") ?? "");
    } })
    .on('script[type="application/ld+json"]', { text: (piece) => { if (data.length < 100_000) data += piece.text; } })
    .transform(htmlOf(bytes)).arrayBuffer();
  const told = (name: string) => new RegExp(`"${name}"\\s{0,9}:\\s{0,9}"([^"]{1,40})"`).exec(data)?.[1];
  return {
    article: meta.get("og:type")?.toLowerCase() === "article" || /"@type"\s{0,9}:\s{0,9}\[?\s{0,9}"(\w{0,20}Article|BlogPosting)"/.test(data),
    publishedOn: dayOf(meta.get("article:published_time")) ?? dayOf(told("datePublished")) ?? dayOf(meta.get("datepublished")),
    changedOn: dayOf(meta.get("article:modified_time")) ?? dayOf(told("dateModified")) ?? dayOf(meta.get("datemodified")),
  };
}
