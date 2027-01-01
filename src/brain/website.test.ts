import { describe, expect, test, vi } from "vitest";
import { AppError } from "../core/errors.ts";
import { LIMITS, publicAddress, readHtml, readPage, readWebsite, robotsAllow, robotsRules, type Fetch } from "./website.ts";

const HOME = "https://quillmere.example/";
const html = (body: string) => new Response(`<html><head><title>Quillmere Shifts</title></head><body>${body}</body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });
const goTo = (location: string, status = 302) => new Response(null, { status, headers: { location } });
const TEXT = "<h1>Scheduling for clinics</h1><p>The Standard plan is $9 per person per month, billed yearly.</p>";
type Site = Record<string, () => Response | Promise<Response>>;
/** A made-up website. Anything it doesn't have is a 404. */
const site = (pages: Site) => vi.fn<Fetch>(async (url) => (pages[url] ?? (() => new Response("", { status: 404 })))());
const read = (pages: Site, typed = HOME) => { const fetcher = site(pages); return readWebsite(fetcher, typed, "hub.example").then((got) => ({ ...got, asked: fetcher.mock.calls.map(([url]) => url) }), (error: AppError) => ({ code: error.code, pages: [], results: [], asked: fetcher.mock.calls.map(([url]) => url) })); };

describe("addresses", () => {
  test.each(["quillmere.example", "https://www.quillmere.example/a?b=1#c", "https://QUILLMERE.example.", "https://quillmere.example:443/", "bücher.example"])("%s is public", (typed) => expect(publicAddress(typed)?.protocol).toBe("https:"));
  test.each([
    "http://quillmere.example", "ftp://quillmere.example", "file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "https://127.0.0.1", "https://127.1", "https://2130706433", "https://0x7f000001", "https://0177.0.0.1", "https://10.0.0.8", "https://169.254.169.254/latest",
    "https://[::1]", "https://[::ffff:127.0.0.1]", "https://localhost", "https://localhost.", "https://api.localhost", "https://printer.local", "https://db.internal", "https://wiki.corp", "https://router.lan", "https://nas.home.arpa", "https://intranet",
    "https://quillmere.example:8443", "quillmere.example:22", "https://user:pw@quillmere.example", "https://maya@quillmere.example", "https://hub.example", "https://１２７.０.０.１", "", "not a site",
  ])("%s is refused", async (typed) => {
    expect(publicAddress(typed, "hub.example")).toBeNull();
    expect(await read({}, typed)).toMatchObject({ code: "website_address", asked: [] });
  });
});

describe("reading", () => {
  test("opens the page and the few most useful ones it links to, on the same website only", async () => {
    const links = ["/about", "/pricing", "/blog/1", "https://other.example/pricing", "https://127.0.0.1/pricing", "http://quillmere.example/product", "javascript:pricing()", "https://www.quillmere.example/features", "/customers", "/why-us", "/company", "/pricing#top"];
    const page = () => html(`${TEXT}${links.map((href) => `<a href="${href}">x</a>`).join("")}`);
    const { pages, asked } = await read(Object.fromEntries(["", "about", "pricing", "customers", "why-us", "company"].map((path) => [HOME + path, page])));
    expect(asked.filter((url) => !url.endsWith("robots.txt"))).toEqual([HOME, `${HOME}pricing`, "https://www.quillmere.example/features", `${HOME}about`, `${HOME}company`]);
    expect(pages.map((one) => one.url)).toEqual([HOME, `${HOME}pricing`, `${HOME}about`, `${HOME}company`]);
  });

  test("sends no cookie and nothing about the company, and handles redirects itself", async () => {
    const fetcher = site({ [HOME]: () => html(TEXT) });
    await readWebsite(fetcher, HOME, "hub.example");
    for (const [, init] of fetcher.mock.calls) {
      expect(init.redirect).toBe("manual");
      expect(Object.keys(init.headers as object).sort()).toEqual(["accept", "accept-language", "user-agent"]);
    }
  });

  test.each(["https://127.0.0.1/", "http://quillmere.example/", "https://localhost/", "https://169.254.169.254/", "https://quillmere.example:8080/", "//10.0.0.1/", "https://hub.example/"])("a redirect to %s is never followed", async (target) => {
    const { code, asked } = await read({ [HOME]: () => goTo(target) }) as { code: string; asked: string[] };
    expect(code).toBe("website_unreachable");
    expect(asked).toEqual([`${HOME}robots.txt`, HOME]);
  });

  test("a redirect to www is followed and checked again, and one that never ends stops", async () => {
    const www = "https://www.quillmere.example/";
    expect((await read({ [HOME]: () => goTo(www), [www]: () => html(TEXT) })).pages.map((page) => page.url)).toEqual([www]);
    expect(await read({ [HOME]: () => goTo(www), [`${www}robots.txt`]: () => new Response("User-agent: *\nDisallow: /"), [www]: () => html(TEXT) })).toMatchObject({ code: "website_robots" });
    const { asked } = await read({ [HOME]: () => goTo(HOME) });
    expect(asked.length).toBeLessThanOrEqual(LIMITS.redirects + 2);
  });

  test("robots.txt is asked first and obeyed. One that breaks means no", async () => {
    const no = await read({ [`${HOME}robots.txt`]: () => new Response("User-agent: *\nDisallow: /"), [HOME]: () => html(TEXT) });
    expect(no).toMatchObject({ code: "website_robots", asked: [`${HOME}robots.txt`] });
    expect(await read({ [`${HOME}robots.txt`]: () => new Response("", { status: 500 }), [HOME]: () => html(TEXT) })).toMatchObject({ code: "website_unreachable", asked: [`${HOME}robots.txt`] });
    const part = await read({ [`${HOME}robots.txt`]: () => new Response("User-agent: *\nDisallow: /pricing"), [HOME]: () => html(`${TEXT}<a href="/pricing">x</a>`), [`${HOME}pricing`]: () => html(TEXT) });
    expect(part.asked).not.toContain(`${HOME}pricing`);
    expect(part.results[1]).toMatchObject({ read: false, note: expect.stringContaining("not to read") });
  });

  test("only web pages, only up to the size limit, and a stuck page doesn't stop the rest", async () => {
    const endless = () => { let sent = 0; return new Response(new ReadableStream({ pull: (c) => { sent += 65536; if (sent > LIMITS.pageBytes * 3) throw new Error("read too far"); c.enqueue(new TextEncoder().encode("<p>word word word</p>".repeat(3277).slice(0, 65536))); } }), { headers: { "content-type": "text/html" } }); };
    const { pages, results } = await read({ [HOME]: () => html(`${TEXT}<a href="/pricing">a</a><a href="/about">b</a><a href="/product">c</a>`), [`${HOME}pricing`]: endless, [`${HOME}about`]: () => { throw new Error("reset"); }, [`${HOME}product`]: () => new Response("%PDF", { headers: { "content-type": "application/pdf" } }) });
    expect(pages.length).toBeGreaterThanOrEqual(1);
    expect(results.filter((one) => !one.read).map((one) => one.note)).toEqual(expect.arrayContaining(["It isn't a web page.", "It didn't answer in time."]));
    expect(await read({ [HOME]: () => html("<div id=app></div>") })).toMatchObject({ code: "website_no_text" });
  });

  test("text is what a visitor reads, without scripts and hidden parts", async () => {
    const { text, links } = await readHtml(new TextEncoder().encode(`<title>T &amp; Co</title><script>var x = "orders"</script><style>p{}</style><p>Nine&nbsp;dollars &#8212; <b>per</b> person<p>Second<div hidden>secret</div><template>t</template><!-- note --><a href="/a?b=1&amp;c=2">Link</a>`));
    expect(text).toBe("T & Co\nNine dollars — per person\nSecond\nLink");
    expect(links).toEqual(["/a?b=1&c=2"]);
  });
});

test.each([
  ["", "/x", true], ["User-agent: *\nDisallow:", "/x", true], ["User-agent: *\nDisallow: /a\nAllow: /a/b", "/a/b/c", true], ["User-agent: *\nDisallow: /a\nAllow: /a/b", "/a/c", false],
  ["User-agent: *\nDisallow: /\n\nUser-agent: Groundroot\nAllow: /", "/x", true], ["User-agent: other\nUser-agent: groundroot # us\nDisallow: /x", "/x", false], ["User-agent: other\nDisallow: /", "/x", true],
  ["User-agent: *\nDisallow: /*.pdf$", "/a/b.pdf", false], ["User-agent: *\nDisallow: /*.pdf$", "/a/b.pdf?x", true], ["User-agent: *\nDisallow: /a$", "/ab", true], ["User-agent: *\nDisallow: /a*b*c", "/a1b2c3", false],
  [`User-agent: *\nDisallow: /${"*a".repeat(200)}$`, `/${"a".repeat(3000)}b`, true],
])("robots.txt %j for %s", (text, path, expected) => expect(robotsAllow(robotsRules(text), path)).toBe(expected));

describe("one page, for Signals", () => {
  const one = (answers: Record<string, () => Response>, more?: Parameters<typeof readPage>[3]) => {
    const asked: string[] = [];
    return { asked, read: () => readPage(async (url) => { asked.push(url); return (answers[url] ?? (() => new Response("", { status: 404 })))(); }, "https://x.example/prices", undefined, more) };
  };
  const html = (text: string) => () => new Response(`<title>Prices</title><p>${text}</p>`, { headers: { "content-type": "text/html" } });
  const LONG = "One plan at $12 per person per month for every clinic";

  test("gives its title and text, and says when it was cut", async () => {
    expect(await one({ "https://x.example/prices": html(LONG) }).read()).toEqual({ state: "ok", title: "Prices", text: expect.stringContaining(LONG), cut: false });
    expect(await one({ "https://x.example/prices": html(LONG.repeat(5)) }, { letters: 100, allMs: 5_000 }).read()).toMatchObject({ state: "ok", cut: true });
  });
  test("a redirect is followed inside the website only, and its rules hold for the new address too", async () => {
    const to = (location: string) => () => new Response(null, { status: 301, headers: { location } });
    expect(await one({ "https://x.example/prices": to("/plans"), "https://x.example/plans": html(LONG) }).read()).toMatchObject({ state: "ok" });
    const closed = one({ "https://x.example/robots.txt": () => new Response("User-agent: *\nDisallow: /plans"), "https://x.example/prices": to("/plans"), "https://x.example/plans": html(LONG) });
    expect(await closed.read()).toEqual({ state: "refused" });
    expect(closed.asked).not.toContain("https://x.example/plans");
    for (const away of ["https://other.example/", "https://10.0.0.1/", "http://x.example/plans"]) {
      const outside = one({ "https://x.example/prices": to(away) });
      expect(await outside.read(), away).toEqual({ state: "failed" });
      expect(outside.asked).not.toContain(away);
    }
  });
});
