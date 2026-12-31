import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import type { Fetch } from "../brain/website.ts";
import { sealSettings } from "../connectors/settings.ts";
import { facts, sitePages, sources } from "../db/schema.ts";
import { asJob } from "../ops/identity.ts";
import { addWorkspace, db, freshInstall } from "../ops/test-helpers.ts";
import { sweep } from "../your-data/person.ts";
import { lastSiteRead, listSitePages, ownWebsite, pageKey, readSitePage, SITE_TABLES, updateSitePages } from "./index.ts";
import { NIGHT } from "./pages.ts";
import { readSitemap, SITEMAP_LIMITS } from "./sitemap.ts";

const HOME = "https://quillmere.example/";
const NOW = new Date("2027-03-02T10:45:00Z");
const later = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
type Pages = Record<string, () => Response | Promise<Response>>;
const website = (pages: Pages) => vi.fn<Fetch>(async (url) => (pages[url] ?? (() => new Response("", { status: 404 })))());
const list = (...urls: (string | [string, string])[]) => () => new Response(`<?xml version="1.0"?><urlset>${urls.map((one) => { const [loc, day] = typeof one === "string" ? [one] : one; return `<url><loc>${loc}</loc>${day ? `<lastmod>${day}T08:00:00Z</lastmod>` : ""}</url>`; }).join("")}</urlset>`, { headers: { "content-type": "application/xml" } });
const TEXT = "Every clinic has a morning when two people call in sick. Here is how to fill the shift without calling everyone.";
const article = (title: string, more = "") => () => new Response(`<html><head><title>${title}</title>${more}</head><body><nav><a href="/pricing">Pricing</a> Menu words that repeat</nav><main><h1>${title}</h1><p>${TEXT}</p><p>Read about <a href="/guides/other">other guides</a>.</p></main><footer>Quillmere Shifts, Columbus</footer></body></html>`, { headers: { "content-type": "text/html" } });
const own = async () => { await db.insert(facts).values({ id: "f", key: "company.website", type: "company", statement: `Our website is ${HOME}.`, status: "approved" }); };
const update = (fetcher: Fetch, now = NOW, night = NIGHT) => updateSitePages({ env, db, fetcher }, now, night);

beforeEach(async () => { await freshInstall(); await addWorkspace(); });

describe("which website", () => {
  test("an approved public fact says it, or else the one picked for Search Console", async () => {
    expect(await ownWebsite({ env, db })).toBeNull();
    const seal = (id: string) => sealSettings(env, "sc", { choice: { id, label: id } });
    await db.insert(sources).values({ id: "sc", kind: "search_console", route: "direct", label: "Search", status: "connected", allowedActions: [], secretEncrypted: await seal("sc-domain:quillmere.example") });
    expect(await ownWebsite({ env, db })).toBe(HOME);
    await db.update(sources).set({ secretEncrypted: await seal("http://www.quillmere.example/en/") });
    expect(await ownWebsite({ env, db })).toBe("https://www.quillmere.example/en/");
    await db.insert(facts).values({ id: "f", key: "company.website", type: "company", statement: "Our website is https://shifts.quillmere.example.", status: "approved" });
    expect(await ownWebsite({ env, db })).toBe("https://shifts.quillmere.example/");
    for (const wrong of [{ audience: "internal" as const }, { status: "draft" as const }, { statement: "It is https://10.0.0.1/" }]) {
      await db.update(facts).set({ statement: "It is https://shifts.quillmere.example", status: "approved", audience: "public", ...wrong });
      expect(await ownWebsite({ env, db })).toBe("https://www.quillmere.example/en/");
    }
  });

  test("one page has one key, however it's written", () => {
    expect(["https://www.quillmere.example/a/", "http://quillmere.example/a?x=1#b", `${HOME}a`].map(pageKey)).toEqual(Array(3).fill("quillmere.example/a"));
    expect([pageKey(HOME), pageKey("no address")]).toEqual(["quillmere.example/", null]);
  });
});

describe("the list of pages", () => {
  test("is found through robots.txt, with lists inside it, packed ones too", async () => {
    const packed = async () => new Response(new Response(await list(`${HOME}c`)().text()).body!.pipeThrough(new CompressionStream("gzip")));
    const fetcher = website({
      [`${HOME}robots.txt`]: () => new Response(`User-agent: *\nDisallow: /private\nSitemap: ${HOME}all.xml`),
      [`${HOME}all.xml`]: () => new Response(`<sitemapindex><sitemap><loc>${HOME}one.xml</loc></sitemap><sitemap><loc><![CDATA[${HOME}two.xml.gz]]></loc></sitemap></sitemapindex>`),
      [`${HOME}one.xml`]: list([`${HOME}a`, "2026-02-01"], `${HOME}a/`, `${HOME}private/x`, "https://brindlecrew.example/", "http://quillmere.example/b", `${HOME}maya@quillmere.example`, `${HOME}?a=1&amp;b=2`),
      [`${HOME}two.xml.gz`]: packed,
    });
    const read = await readSitemap(fetcher, HOME);
    expect(read.pages).toEqual([{ url: `${HOME}a`, changedOn: "2026-02-01" }, { url: `${HOME}?a=1&b=2`, changedOn: null }, { url: `${HOME}c`, changedOn: null }]);
    expect(read).toMatchObject({ state: "ok", complete: true });
    expect(read.leftOut.join(" ")).toMatch(/1 page is left out, because the website asks.*1 page is left out, because it is on another website.*2 pages are left out, because their addresses/);
  });

  test("says when there is none, when programs aren't welcome, and when it didn't answer", async () => {
    expect(await readSitemap(website({}), HOME)).toMatchObject({ state: "none", pages: [] });
    const closed = website({ [`${HOME}robots.txt`]: () => new Response("User-agent: Groundroot\nDisallow: /"), [`${HOME}sitemap.xml`]: list(HOME) });
    expect(await readSitemap(closed, HOME)).toMatchObject({ state: "refused", pages: [] });
    expect(closed.mock.calls.map(([url]) => url)).toEqual([`${HOME}robots.txt`]);
    expect(await readSitemap(website({ [`${HOME}robots.txt`]: () => new Response("", { status: 500 }) }), HOME)).toMatchObject({ state: "failed" });
    expect(await readSitemap(website({ [`${HOME}sitemap.xml`]: () => new Response("", { status: 503 }) }), HOME)).toMatchObject({ state: "failed" });
    expect(await readSitemap(website({}), "https://127.0.0.1/")).toMatchObject({ state: "failed" });
  });

  test("stops at its limits, and says what is missing", async () => {
    const files = Array.from({ length: 5 }, (_, i) => `${HOME}${i}.xml`);
    const fetcher = website({ [`${HOME}sitemap.xml`]: () => new Response(`<sitemapindex>${files.map((file) => `<sitemap><loc>${file}</loc></sitemap>`).join("")}</sitemapindex>`), [files[0]!]: list(...Array.from({ length: 8 }, (_, i) => `${HOME}p${i}`)) });
    const few = await readSitemap(fetcher, HOME, undefined, { ...SITEMAP_LIMITS, files: 2, pages: 3 });
    expect(few.pages).toHaveLength(3);
    expect(few.complete).toBe(false);
    expect(few.leftOut).toEqual(["5 pages are left out, because Groundroot reads the first 3.", "4 files of the website's list of pages couldn't be read."]);
    const cut = await readSitemap(fetcher, HOME, undefined, { ...SITEMAP_LIMITS, fileBytes: 150 });
    expect(cut).toMatchObject({ complete: false });
    expect(cut.leftOut.join()).toContain("too long");
  });

  test("a made-up list with a million open tags takes no time", async () => {
    const started = Date.now();
    await readSitemap(website({ [`${HOME}sitemap.xml`]: () => new Response("<url>".repeat(900_000)) }), HOME);
    expect(Date.now() - started).toBeLessThan(5_000);
  });
});

describe("one page", () => {
  test("gives its title, its own dates, its length and its lines, without the menus", async () => {
    const read = await readSitePage(website({ [`${HOME}guides/sick`]: article("Covering sick days", `<meta property="og:type" content="article"><meta property="article:published_time" content="2026-05-04T10:00:00Z"><script type="application/ld+json">{"@type":"BlogPosting","dateModified":"2026-06-01"}</script>`) }), `${HOME}guides/sick`);
    expect(read).toEqual({ state: "ok", page: { url: `${HOME}guides/sick`, title: "Covering sick days", kind: "article", publishedOn: "2026-05-04", changedOn: "2026-06-01", words: 25, lines: [TEXT, "Read about other guides."], prose: [{ text: TEXT, linked: [] }, { text: "Read about other guides.", linked: [[11, 23]] }], links: ["/guides/other"], cut: false } });
  });
  test("a page without dates has none, and an ordinary page is no article", async () => {
    expect(await readSitePage(website({ [`${HOME}pricing`]: article("Pricing", `<meta property="article:published_time" content="soon">`) }), `${HOME}pricing`)).toMatchObject({ page: { kind: "page", publishedOn: null, changedOn: null } });
  });
  test("what can't be read says why", async () => {
    const fetcher = website({ [`${HOME}wall`]: () => new Response("", { status: 403 }), [`${HOME}away`]: () => new Response(null, { status: 302, headers: { location: "https://brindlecrew.example/" } }), [`${HOME}file`]: () => new Response("%PDF", { headers: { "content-type": "application/pdf" } }) });
    expect(await Promise.all(["wall", "away", "file", "gone"].map((path) => readSitePage(fetcher, HOME + path)))).toEqual([{ state: "refused" }, { state: "failed" }, { state: "failed" }, { state: "failed" }]);
    expect(fetcher.mock.calls.some(([url]) => url.includes("brindlecrew"))).toBe(false);
  });
});

describe("the nightly look", () => {
  const rows = () => db.select().from(sitePages).orderBy(sitePages.url);

  test("without a website it does nothing at all", async () => {
    const fetcher = website({});
    expect(await update(fetcher)).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  test("keeps the list, reads each page once in four weeks, and a changed one the next night", async () => {
    await own();
    const pages: Pages = { [`${HOME}sitemap.xml`]: list(HOME, `${HOME}guides/a`), [HOME]: article("Quillmere"), [`${HOME}guides/a`]: article("Guide A") };
    const fetcher = website(pages);
    expect(await update(fetcher)).toEqual({ listed: 2, read: 2 });
    expect(await rows()).toMatchObject([{ url: HOME, title: "Quillmere", kind: "page", words: expect.any(Number) }, { url: `${HOME}guides/a`, title: "Guide A", kind: "article" }]);
    expect(await lastSiteRead(db)).toMatchObject({ website: HOME, state: "ok", listed: 2, complete: true, leftOut: [] });
    // A person's upload and Google's word on a page stay when the page is read again.
    await db.update(sitePages).set({ linksIn: 7, linksOn: "2027-03-01", indexState: "indexed", updatedAt: NOW });
    expect(await update(fetcher, later(1))).toEqual({ listed: 2, read: 0 });
    vi.setSystemTime(later(3));
    pages[`${HOME}sitemap.xml`] = list(HOME, [`${HOME}guides/a`, "2027-03-04"]);
    pages[`${HOME}guides/a`] = article("Guide A, new");
    expect(await update(fetcher, later(3))).toEqual({ listed: 2, read: 1 });
    vi.useRealTimers();
    expect((await rows())[1]).toMatchObject({ title: "Guide A, new", linksIn: 7, linksOn: "2027-03-01", indexState: "indexed", firstSeenAt: NOW, lastSeenAt: later(3) });
    expect(await update(fetcher, later(32))).toEqual({ listed: 2, read: 2 });
  });

  test("reads only so many in a night, goes on with the others, and comes back to a broken one after a week", async () => {
    await own();
    const urls = ["a", "b", "c", "d", "e"].map((name) => HOME + name);
    const pages: Pages = { [`${HOME}sitemap.xml`]: list(...urls), ...Object.fromEntries(urls.slice(1).map((url) => [url, article(url)])) };
    const night = { ...NIGHT, pages: 3 };
    expect([await update(website(pages), NOW, night), await update(website(pages), later(1), night), await update(website(pages), later(2), night)].map((one) => one!.read)).toEqual([2, 2, 0]);
    pages[urls[0]!] = article("A");
    expect((await update(website(pages), later(8), night))!.read).toBe(1);
  });

  test("a page counts as gone after a week off the list, and is forgotten only by a whole list", async () => {
    await own();
    const both: Pages = { [`${HOME}sitemap.xml`]: list(`${HOME}a`, `${HOME}b`) }, one: Pages = { [`${HOME}sitemap.xml`]: list(`${HOME}a`) };
    await update(website(both));
    await update(website(one), later(3));
    expect(await listSitePages(db)).toHaveLength(2);
    await update(website(one), later(9));
    expect((await listSitePages(db)).map(({ url }) => url)).toEqual([`${HOME}a`]);
    // A night without a list changes nothing, and says so.
    await update(website({ [`${HOME}sitemap.xml`]: () => new Response("", { status: 500 }) }), later(100));
    expect([(await listSitePages(db)).length, (await rows()).length, (await lastSiteRead(db))!.state]).toEqual([1, 2, "failed"]);
    await update(website(one), later(101));
    expect(await rows()).toHaveLength(1);
  });

  test("another website takes the place of the old one, and the sample is never mixed in", async () => {
    await own();
    await db.insert(sitePages).values({ id: "smp_page", url: "https://sample.example/a", firstSeenAt: later(5), lastSeenAt: later(5) });
    expect(await listSitePages(db)).toMatchObject([{ id: "smp_page", sample: true }]);
    await update(website({ [`${HOME}sitemap.xml`]: list(`${HOME}a`) }));
    expect(await listSitePages(db)).toMatchObject([{ url: `${HOME}a`, sample: false }]);
    await db.update(facts).set({ statement: "Our website is https://new.example/" });
    await update(website({ "https://new.example/sitemap.xml": list("https://new.example/a") }), later(1));
    expect((await rows()).map(({ url }) => url)).toEqual(["https://new.example/a", "https://sample.example/a"]);
  });

  test("runs inside its list of tables", async () => {
    await own();
    const narrow = asJob({ env, db }, "read_own_website", SITE_TABLES);
    expect(await updateSitePages({ ...narrow, fetcher: website({ [`${HOME}sitemap.xml`]: list(HOME), [HOME]: article("Quillmere") }) }, NOW)).toEqual({ listed: 1, read: 1 });
  });
});

test("a page about someone who is forgotten goes, and a name in a title is taken out", async () => {
  await db.insert(sitePages).values([{ id: "a", url: `${HOME}team/odalys-vantrell`, title: "Team" }, { id: "b", url: `${HOME}story`, title: "How Odalys Vantrell plans shifts" }].map((row) => ({ ...row, firstSeenAt: NOW, lastSeenAt: NOW })));
  await sweep(env, { records: [], emails: [], names: ["Odalys Vantrell"] }, "America/New_York", true);
  expect(await db.select({ id: sitePages.id, title: sitePages.title }).from(sitePages)).toEqual([{ id: "b", title: "How [removed] plans shifts" }]);
  expect(await db.select().from(sitePages).where(eq(sitePages.id, "a"))).toEqual([]);
});
