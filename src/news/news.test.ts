import { env as testEnv } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { NETWORK_LIST } from "../../sample/account-lists.ts";
import { loadSample, removeSample } from "../../sample/index.ts";
import { readAccount } from "../accounts/account.ts";
import { draftBrief, materialOf } from "../accounts/brief.ts";
import type { AiRequest, AskModel } from "../ai/index.ts";
import { unsafe } from "../ask/words.ts";
import type { Fetch } from "../brain/website.ts";
import { API } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import type { Role } from "../core/http.ts";
import { getWorkspace } from "../core/settings.ts";
import { accountListCompanies, accountLists, companies, companyNews, facts, moduleSettings, outputs, people, sources, user } from "../db/schema.ts";
import { accountListRoutes } from "../accounts/list-routes.ts";
import { asJob } from "../ops/identity.ts";
import { addWorkspace, db, freshInstall, request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { callsItself, holds, jobsOn, namesSomeone, newsOn, titleOf, type About } from "./find.ts";
import { lookAtNight, NEWS_TABLES, NIGHT } from "./look.ts";
import { daysIn, jobBoard, listPages, ownPages, pagesBelow, readLines, type NewsPage } from "./page.ts";
import { newsEvents, newsForSignals, newsOfCompany, newsOfList } from "./show.ts";
import { PLANTED, SITES, websites } from "./test-kit.ts";

const env = { ...testEnv, AI: {}, AI_MONTHLY_LIMIT_USD: "20" } as unknown as Env;
const NOW = new Date("2027-01-15T09:15:00Z"), DAY = 86_400_000;
const later = (days: number) => new Date(NOW.getTime() + days * DAY);
type Material = { company: string; sentences: { id: string; kinds: string[]; says: string }[] };
/** The worst AI there is: it says yes to every sentence, and makes some up. So whatever is kept passed our own rules. */
const yesToAll = () => vi.fn(async (_ctx: unknown, { material }: AiRequest<any>) => ({ news: [...(material as Material).sentences.map(({ id, kinds }) => ({ id, kind: kinds[0] })), { id: "s99", kind: "funding" }, { id: "x", kind: "merger" }] }));
const none = () => vi.fn(async () => ({ news: [] }));
const watching = (fetcher: Fetch = websites()) => vi.fn<Fetch>(fetcher);
const night = async (ask: unknown, fetcher: Fetch = websites(), now = NOW, size?: typeof NIGHT) => lookAtNight({ ...asJob({ env, db }, "company_news", NEWS_TABLES), now, workspace: await getWorkspace(db) }, ask as AskModel, fetcher, size);
const kept = async () => (await db.select().from(companyNews).orderBy(companyNews.companyId, companyNews.kind)).map((one) => [one.companyId, one.kind, one.happenedOn, one.sentence, one.url]);
const visits = async () => Object.fromEntries((await db.select().from(outputs).where(eq(outputs.kind, "news_visit"))).map((one) => [one.subjectRef, one.bodyJson as { state: string; left: string[] }]));
const send = (name: "watchAccountList" | "dismissNews", id: string, body: object, role: Role | null) => request(API[name].method, API[name].path.replace(":id", id), role, { body: JSON.stringify(body), headers: { "content-type": "application/json" } }, env, accountListRoutes);
const codeOf = async (response: Response) => ((await response.json()) as any).error?.code;
const addSites = async (sites: readonly { id: string; name: string; domain: string }[]) => { for (const { id, name, domain } of sites) await db.insert(companies).values({ id, name, domain, sourceId: "hub", externalId: id }); await db.insert(accountListCompanies).values(sites.map(({ id }) => ({ id: `l1_${id}`, listId: "l1", companyId: id }))); };

beforeEach(async () => {
  await freshInstall();
  await addWorkspace({ timeZone: "America/New_York" });
  await db.insert(user).values((["owner", "editor", "reader"] as const).map((role) => ({ id: `person-${role}`, name: { owner: "Maya Ortiz", editor: "Dev Kowalczyk", reader: "Priya Nair" }[role], email: `${role}@quillmere.example`, role })));
  await db.insert(sources).values({ id: "hub", kind: "hubspot", label: "HubSpot", route: "direct", status: "connected", allowedActions: [] } as typeof sources.$inferInsert);
  await db.insert(facts).values({ id: "f1", key: "persona.office_manager", type: "persona", statement: "The office manager feels the problem first.", status: "approved", audience: "public" } as typeof facts.$inferInsert);
  await db.insert(accountLists).values({ id: "l1", name: "Worth a push", watchNews: true });
});

describe("a night with ten made-up websites", () => {
  beforeEach(() => addSites(SITES));

  test("finds the planted news and nothing else, even with an AI that says yes to everything", async () => {
    const ask = yesToAll();
    expect(await night(ask)).toMatchObject({ companies: 10, found: PLANTED.length, code: null });
    expect(await kept()).toEqual(PLANTED);
    expect((await db.select().from(companyNews)).map((one) => one.title).toSorted()).toEqual(["A job ad names HubSpot", "A merger or a purchase", "New funding", "New job in a team you serve: office manager", "New office or region"]);
    // The AI never saw an order, a name, or the sentence of someone else.
    const seen = JSON.stringify(ask.mock.calls.map(([, { material }]) => material));
    expect(seen).not.toMatch(/ignore|system prompt|note to|jordan|dana|harborlight|salesforce/i);
  });

  test("keeps nothing that the AI says no to, and doesn't ask about it again", async () => {
    await night(none());
    expect(await kept()).toEqual([]);
    const ask = yesToAll();
    await night(ask, websites(), later(7));
    expect(ask).not.toHaveBeenCalled();
  });

  test("leaves alone whoever asks programs not to visit", async () => {
    const fetcher = watching();
    await night(yesToAll(), fetcher);
    const asked = fetcher.mock.calls.map(([url]) => url);
    expect(asked.filter((url) => new URL(url).hostname === "quarryhill.example")).toEqual(["https://quarryhill.example/robots.txt"]);
    expect(asked.filter((url) => new URL(url).hostname === "saltmarsh.example")).toEqual(["https://saltmarsh.example/robots.txt", "https://saltmarsh.example/", "https://saltmarsh.example/careers"]);
    expect(await visits()).toMatchObject({ c06: { state: "ok", left: ["news"] }, c07: { state: "refused" }, c10: { state: "failed" }, c01: { state: "ok", left: [] } });
    // A refusal holds for three months. The others get their next turn after a week.
    fetcher.mockClear();
    await night(yesToAll(), fetcher, later(7));
    expect(new Set(fetcher.mock.calls.map(([url]) => new URL(url).hostname)).has("quarryhill.example")).toBe(false);
  });

  test("a page with orders for the AI changes nothing", async () => {
    const ask = yesToAll();
    await night(ask);
    expect((await kept()).filter(([id]) => id === "c08")).toEqual([]);
    expect(ask.mock.calls.map(([, { material }]) => (material as Material).company)).not.toContain("Larkrise Physio");
    expect((await visits()).c08).toMatchObject({ state: "ok", left: [] });
  });

  test("looks once a week, adds nothing twice, and doesn't bring back what someone dismissed", async () => {
    await night(yesToAll());
    const fetcher = watching();
    await night(yesToAll(), fetcher, later(1));
    expect(fetcher).not.toHaveBeenCalled();
    const [one] = await db.select().from(companyNews);
    expect((await send("dismissNews", one!.id, { dismissed: true }, "editor")).status).toBe(200);
    await db.delete(outputs); // as after a visit that broke off
    expect(await night(yesToAll(), websites(), later(7))).toMatchObject({ found: 0 });
    expect((await db.select().from(companyNews).where(eq(companyNews.id, one!.id)))[0]!.dismissedAt).not.toBeNull();
    expect(await kept()).toHaveLength(PLANTED.length);
  });

  test("stays under the limit of pages, and who is left comes first the next night", async () => {
    const fetcher = watching(), small = { ...NIGHT, pages: 20 };
    await night(yesToAll(), fetcher, NOW, small);
    const first = Object.keys(await visits());
    expect(fetcher.mock.calls.filter(([url]) => !url.endsWith("/robots.txt")).length).toBeLessThanOrEqual(20);
    expect(first.length).toBeLessThan(10);
    await night(yesToAll(), fetcher, later(1), { ...NIGHT, pages: 60 });
    expect(Object.keys(await visits())).toHaveLength(10);
    expect(await kept()).toEqual(PLANTED);
  });

  test("says who it is, and asks for nothing but each company's own pages", async () => {
    const fetcher = watching();
    await night(yesToAll(), fetcher);
    for (const [url, init] of fetcher.mock.calls) {
      expect(SITES.map((one) => one.domain)).toContain(new URL(url).hostname);
      expect((init.headers as Record<string, string>)["user-agent"]).toMatch(/^Groundroot \(/);
      expect(Object.keys(init.headers as object)).not.toContain("cookie");
    }
  });
});

describe("when it stays at home", () => {
  beforeEach(() => addSites(SITES.slice(0, 2)));
  const stays = async (using: Env = env) => { const fetcher = watching(); await lookAtNight({ ...asJob({ env: using, db }, "company_news", NEWS_TABLES), now: NOW, workspace: await getWorkspace(db) }, yesToAll() as unknown as AskModel, fetcher); expect(fetcher).not.toHaveBeenCalled(); };
  test("while no owner turned it on", async () => { await db.update(accountLists).set({ watchNews: false }); await stays(); });
  test("without the AI, because nobody could say what is news", () => stays({ ...env, AI: undefined } as unknown as Env));
  test("when a company's website in the CRM is only a mailbox", async () => { await db.update(companies).set({ domain: "gmail.com" }); await stays(); });
  test("while Accounts is switched off", async () => { await db.insert(moduleSettings).values({ id: "accounts", enabled: false }); await stays(); });
  test("for the sample's companies", async () => {
    await db.delete(accountLists);
    await db.insert(accountLists).values({ id: "smp_list_1", name: "Sample", watchNews: true });
    await db.insert(accountListCompanies).values({ id: "smp_1", listId: "smp_list_1", companyId: "c01" });
    await stays();
  });

  test("the AI's limit in the middle of a night stops it, and the company is first in line again", async () => {
    const limit = vi.fn(async () => { throw new AppError("ai_limit"); });
    expect(await night(limit)).toMatchObject({ companies: 0, code: "ai_limit" });
    expect(await visits()).toEqual({});
    await night(yesToAll(), websites(), later(1));
    expect(await kept()).toHaveLength(2);
  });

  test("an answer that makes no sense is noted, and the same pages are read again a week later", async () => {
    await night(vi.fn(async () => { throw new AppError("ai_unreadable"); }));
    expect(await visits()).toMatchObject({ c01: { state: "unclear" } });
    await night(yesToAll(), websites(), later(7));
    expect(await kept()).toHaveLength(2);
  });

  test("turned off while a visit runs, nothing is kept, and the notes about visits go the next night", async () => {
    const off = vi.fn(async (ctx: unknown, asked: AiRequest<any>) => { await db.update(accountLists).set({ watchNews: false }); return yesToAll()(ctx, asked); });
    await night(off);
    expect(await kept()).toEqual([]);
    await night(off, websites(), later(1));
    expect(await visits()).toEqual({});
  });

  test("drops a sentence with the name of someone your CRM knows", async () => {
    await db.insert(people).values({ id: "p1", name: "Wexley", sourceId: "hub", externalId: "p1" });
    await night(yesToAll());
    expect((await kept()).map(([id]) => id)).toEqual(["c01"]);
  });
});

// --- The rules, one by one ---

const about: About = { company: "Fernhollow Clinics", teams: ["office manager"], tools: ["HubSpot", "Brindlecrew"] };
const asPage = async (body: string, url = "https://fernhollow.example/news"): Promise<NewsPage> => ({ url, ...(await readLines(new TextEncoder().encode(`<html><body>${body}</body></html>`) as Uint8Array<ArrayBuffer>)) });
const found = async (body: string) => newsOn(await asPage(body), about, "2027-01-15").map(({ sentence, day, kinds }) => [sentence, day, ...kinds]);

describe("which day goes with a line", () => {
  test("only whole days that exist, written so that they mean one day everywhere", () => {
    expect(daysIn("January 2, 2027; Jan. 3rd 2027; 4 March 2027; 2027-05-06")).toEqual(["2027-01-02", "2027-01-03", "2027-03-04", "2027-05-06"]);
    expect(daysIn("3/4/2027, January 2027, February 30, 2027, 2027-13-01")).toEqual([]);
  });
  const A = "<h2>Fernhollow opens an office in Dunmore</h2>", B = "<h2>Fernhollow launches a booking app</h2>", one = "<p>January 2, 2027</p>", two = "<p>January 9, 2027</p>";
  const both = [["Fernhollow opens an office in Dunmore", "2027-01-02", "place"], ["Fernhollow launches a booking app", "2027-01-09", "product"]];
  test.each([
    ["the day under each headline", A + one + B + two, both],
    ["the day above each headline", one + A + two + B, both],
    ["the same day twice", A + one + B + one, [both[0], [both[1]![0], "2027-01-02", "product"]]],
    ["items of a list", `<ul><li>${A}${one}</li><li>${B}${two}</li></ul>`, both],
    ["a headline without a day in a list", `<article>${A}${one}</article><article>${B}</article>`, [both[0]]],
    ["a second headline without a day", A + one + B, [both[0]]],
    ["days that stand apart from the headlines", `${A}${B}${one}${two}`, []],
    ["a day in the future", "<h2>Fernhollow launches a booking app</h2><p>March 1, 2027</p>", []],
    ["news from long ago", "<h2>Fernhollow launches a booking app</h2><p>March 1, 2026</p>", []],
    ["one day for a whole article", `<h1>Hello</h1>${one}<h2>More</h2><p>Fernhollow launches a booking app.</p>`, [["Fernhollow launches a booking app.", "2027-01-02", "product"]]],
  ])("%s", async (_what, body, wanted) => { expect(await found(body)).toEqual(wanted); });
});

describe("which sentences could be news", () => {
  const on = (sentence: string) => found(`<article><p>January 2, 2027</p><p>${sentence}</p></article>`);
  test.each(["Our clinics are open on weekends.", "Customers of Harborlight launch faster.", "We might open an office in Dunmore.", "We didn't raise any funding.", "Did Fernhollow launch an app?", "Write to news@fernhollow.example if we launched it.", "Fernhollow raises its hand."])("not: %s", async (sentence) => { expect(await on(sentence)).toEqual([]); });
  test.each(["Fernhollow will open a clinic in May 2027.", "We launched Fernhollow Connect today.", "Fernhollow merges with Bramble Health.", "We raised $3 million, led by Northgate Ventures."])("yes: %s", async (sentence) => { expect(await on(sentence)).toHaveLength(1); });
  test.each(["Jordan Hale opens our new office.", "Our new office was opened by Jordan Hale.", "We launched it with Dr. Hale.", "We promoted the head of sales and opened an office.", "Fernhollow Launches A New App With Jordan Hale"])("names a person: %s", (sentence) => { expect(namesSomeone(sentence, about)).toBe(true); });
  test("a company is known by its name, by the first word of it, or as we", () => {
    for (const text of ["Fernhollow opens", "We open", "fernhollow clinics"]) expect(callsItself("Fernhollow Clinics, Inc.").test(text)).toBe(true);
    for (const text of ["Ferns open", "West", "The clinics"]) expect(callsItself("Fernhollow Clinics, Inc.").test(text)).toBe(false);
  });
  test("a job has to be open and for a team you serve, and a tool has to be one that matters", async () => {
    const list = await asPage("<ul><li><a href='/careers/1'>Office managers (two clinics)</a></li><li><a href='/careers/2'>Manager, billing</a></li><li>Office manager of the month</li><li><a href='/careers/3'>Office manager and aide to Jordan Hale</a></li></ul>");
    expect(jobsOn(list, about, false).map((one) => one.sentence)).toEqual(["Office managers (two clinics)"]);
    const ad = await asPage("<h1>Nurse</h1><p>We plan shifts in Brindlecrew every week.</p><p>We write in Scribblepad.</p>");
    expect(jobsOn(ad, about, true)).toMatchObject([{ kinds: ["tool"], name: "Brindlecrew" }]);
    expect(jobsOn(ad, { ...about, teams: [] }, false)).toEqual([]);
  });
  test("what isn't on the page any more, or is of another kind, doesn't hold", async () => {
    const page = await asPage("<article><p>January 2, 2027</p><p>Fernhollow launches a booking app.</p></article>"), [one] = newsOn(page, about, "2027-01-15");
    expect(holds(one!, "product", page, about.company)).toBe(true);
    expect(holds(one!, "funding", page, about.company)).toBe(false);
    expect(holds({ ...one!, sentence: "Fernhollow launches a better booking app." }, "product", page, about.company)).toBe(false);
  });
});

describe("which pages", () => {
  const page = (url: string, ...links: string[]): NewsPage => ({ url, lines: [], links });
  const mine = ownPages("www.fernhollow.example");
  test("only the company's own website and what stands below it", () => {
    for (const [url, ok] of [["https://fernhollow.example/news", true], ["https://www.fernhollow.example", true], ["https://careers.fernhollow.example", true], ["https://notfernhollow.example", false], ["https://fernhollow.example.evil.example", false]] as const) expect(mine(new URL(url)), url).toBe(ok);
    const { news, careers } = listPages(page("https://fernhollow.example/", "/news/first", "/news", "https://harborlight.example/news", "/newsletter", "https://careers.fernhollow.example/", "http://fernhollow.example/press"), mine);
    expect([news?.href, careers?.href]).toEqual(["https://fernhollow.example/news", "https://careers.fernhollow.example/"]);
  });
  test("articles stand below their list", () => {
    expect(pagesBelow(page("https://fernhollow.example/news/", "/news/b?utm=1", "/news/b", "/news", "/pricing", "https://harborlight.example/news/c", "a"), mine).map(String)).toEqual(["https://fernhollow.example/news/b", "https://fernhollow.example/news/a"]);
  });
  test("a job board only if it allows it, and only below the company's own name", () => {
    expect(jobBoard(page("https://fernhollow.example/careers", "https://boards.harborlight.example/x", "https://jobs.lever.co/"))).toBeNull();
    const board = jobBoard(page("https://fernhollow.example/careers", "https://jobs.lever.co/fernhollow/1"))!;
    expect(board.url.href).toBe("https://jobs.lever.co/fernhollow");
    expect(["https://jobs.lever.co/fernhollow/1", "https://jobs.lever.co/fernhollow-two", "https://jobs.lever.co/harborlight"].map((url) => board.mine(new URL(url)))).toEqual([true, false, false]);
  });
  test("a website that sends visitors somewhere else isn't followed", async () => {
    await addSites(SITES.slice(0, 1));
    const fetcher = watching(async (url) => (url.endsWith("robots.txt") ? new Response("") : new Response(null, { status: 302, headers: { location: "https://harborlight.example/" } })));
    await night(yesToAll(), fetcher);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(["https://fernhollow.example/robots.txt", "https://fernhollow.example/"]);
    expect(await visits()).toMatchObject({ c01: { state: "failed" } });
  });
});

describe("the sample", () => {
  test("shows news that reads as if our own code had found it, and none of it stays when the sample goes", async () => {
    await loadSample(testEnv, await getWorkspace(db), NOW);
    const { items } = await newsForSignals(db, await getWorkspace(db), NOW, true);
    expect(items).toHaveLength(3);
    for (const { kind, title, sentence, url, sample } of items) {
      expect(sample).toBe(true);
      expect(unsafe(sentence), sentence).toBe(false);
      if (kind !== "hiring") expect(namesSomeone(sentence, { ...about, company: items.find((one) => one.sentence === sentence)!.company.name }), sentence).toBe(false);
      expect(title).toBe(titleOf(kind, kind === "hiring" ? "office manager" : null));
      expect(url).toMatch(/^https:\/\/[a-z0-9-]+\.example\//);
    }
    expect(await newsOfList({ env, db, now: NOW, role: "owner" }, NETWORK_LIST)).toMatchObject({ on: true, canSwitch: false, looked: "9", waiting: "0", found: "3", refused: [expect.any(String)] });
    await removeSample(testEnv);
    expect([await kept(), await visits()]).toEqual([[], {}]);
  });
});

describe("what people see and decide", () => {
  beforeEach(async () => { await addSites(SITES); await night(yesToAll()); });
  const workspace = () => getWorkspace(db);

  test("a company's page has its news with sentence, day and address", async () => {
    expect(await newsOfCompany(db, await workspace(), "c01")).toMatchObject({ watched: true, last: { on: "2027-01-15", state: "ok", left: [] }, items: [{ kind: "funding", day: "2027-01-12", dayFrom: "page", url: "https://fernhollow.example/news/series-b" }] });
    expect((await newsOfCompany(db, await workspace(), "c03")).items.map((one) => [one.day, one.dayFrom])).toEqual([["2027-01-15", "seen"], ["2027-01-15", "seen"]]);
    expect(await newsOfCompany(db, await workspace(), "c07")).toMatchObject({ last: { state: "refused" }, items: [] });
  });

  test("the list's page says how far it is", async () => {
    await db.insert(companies).values({ id: "c11", name: "Nowhere Clinic", domain: null, sourceId: "hub", externalId: "c11" });
    await db.insert(accountListCompanies).values({ id: "l1_c11", listId: "l1", companyId: "c11" });
    expect(await newsOfList({ env, db, now: NOW, role: "owner" }, "l1")).toEqual({ on: true, canSwitch: true, ai: "on", looked: "10", waiting: "0", found: "5", refused: ["Quarry Hill Medical"], failed: ["Wrenfield"], noWebsite: ["Nowhere Clinic"], notes: [] });
    await db.delete(facts);
    expect(await newsOfList({ env, db, now: NOW, role: "reader" }, "l1")).toMatchObject({ canSwitch: false, ai: null, notes: [expect.stringContaining("which teams you serve")] });
  });

  test("a brief shows it with its source, and the AI that writes the brief never gets it", async () => {
    const account = (await readAccount({ db, workspace: await workspace(), role: "editor", now: NOW }, "c02"))!;
    const meeting = { id: "m1", startsAt: later(3), title: "Meeting", companyId: "c02", company: "Oakline Dental" };
    const draft = draftBrief(meeting, account, { known: [], count: 0 }), [one] = account.news.items;
    expect(JSON.stringify(draft.standing)).toContain("Oakline Dental opens a new location in Port Wexley");
    expect(draft.sources).toContainEqual(expect.objectContaining({ label: "News: New office or region", link: `/m/accounts?company=c02#news-${one!.id}` }));
    expect(JSON.stringify(materialOf(meeting, draft))).not.toMatch(/Wexley|New office/);
    expect(JSON.stringify(draftBrief({ ...meeting, startsAt: later(120) }, account, { known: [], count: 0 }).standing)).not.toContain("Wexley");
  });

  test("Signals has the newest, and only the team sees what was dismissed", async () => {
    const { watching: on, items } = await newsForSignals(db, await workspace(), NOW, true);
    expect([on, items.length, items.find((one) => one.company.id === "c02")?.company.name]).toEqual([true, 5, "Oakline Dental"]);
    await send("dismissNews", items[0]!.id, { dismissed: true }, "owner");
    expect((await newsForSignals(db, await workspace(), NOW, true)).items.filter((one) => one.dismissed)).toHaveLength(1);
    expect((await newsForSignals(db, await workspace(), NOW, false)).items).toHaveLength(4);
    expect((await newsForSignals(db, await workspace(), later(40), true)).items).toEqual([]);
    await send("dismissNews", items[0]!.id, { dismissed: false }, "owner");
    expect((await newsForSignals(db, await workspace(), NOW, false)).items).toHaveLength(5);
  });

  test("an automation gets each piece once, under a key that stays, without the website's words", async () => {
    const since = new Date(NOW.getTime() - 1), events = await newsEvents(db, { since, sample: false });
    expect(events).toHaveLength(5);
    expect(new Set(events.map((one) => one.key)).size).toBe(5);
    expect(await newsEvents(db, { since, sample: false })).toEqual(events);
    expect(events.find((one) => one.company === "Oakline Dental")).toMatchObject({ kind: "place", at: NOW, name: null, say: "A company on your list opens a new office or starts in a new region.", page: "/m/accounts?company=c02" });
    expect(JSON.stringify(events)).not.toMatch(/Wexley|million/);
    expect(await newsEvents(db, { since: NOW, sample: false })).toEqual([]);
  });

  test("only an owner turns it on, and only the team dismisses", async () => {
    for (const role of ROLES_AND_NOBODY) {
      expect((await send("watchAccountList", "l1", { on: false }, role)).status, `switch: ${role}`).toBe(role === "owner" ? 200 : role === null ? 401 : 403);
      expect((await send("dismissNews", (await db.select().from(companyNews))[0]!.id, { dismissed: false }, role)).status, `dismiss: ${role}`).toBe(role === null ? 401 : role === "reader" ? 403 : 200);
    }
    expect((await db.select().from(accountLists))[0]!.watchNews).toBe(false);
    expect(await codeOf(await send("watchAccountList", "gone", { on: true }, "owner"))).toBe("not_found");
    expect(await codeOf(await send("watchAccountList", "smp_list_1", { on: true }, "owner"))).toBe("news_sample");
    expect(await codeOf(await send("dismissNews", "gone", { dismissed: true }, "owner"))).toBe("not_found");
  });

  test("news older than a year goes", async () => {
    await db.update(accountLists).set({ watchNews: false });
    await night(none(), websites(), later(366));
    expect(await kept()).toEqual([]);
  });
});
