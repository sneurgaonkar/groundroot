import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { loadSample, removeSample } from "../../sample/index.ts";
import type { AskModel } from "../ai/index.ts";
import { API } from "../core/contract.ts";
import type { Role } from "../core/http.ts";
import { getWorkspace } from "../core/settings.ts";
import { appErrors, companies, facts, factSources, outputs, sources, user, watchedPages } from "../db/schema.ts";
import { job } from "../modules/signals/job.ts";
import { changes as output } from "../modules/signals/output.ts";
import { db, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { factKeyOf } from "./settle.ts";
import { fileOf } from "./store.ts";
import { NEW, OLD, page, PAGE, seed, send, toolsOf, website } from "./test-kit.ts";
import { checkAll, MISSES } from "./watch.ts";

const NOW = new Date("2027-03-02T11:45:00Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);
const saved = () => db.select().from(watchedPages).orderBy(watchedPages.id);
const changesOf = () => db.select().from(outputs).orderBy(outputs.createdAt);
const files = async () => (await env.FILES.list({ prefix: "watched/" })).objects.map(({ key }) => key);
const read = async (role: Role = "editor", now = new Date()) => output.parse(await job.read({ db, env, now, workspace: await getWorkspace(db), role }));
const audit = async () => (await env.DB.prepare("SELECT action FROM audit_events ORDER BY happened_at, rowid").all<{ action: string }>()).results.map((one) => one.action);
const add = async (site: ReturnType<typeof website>, address = PAGE, kind = "competitor") => (await send("POST", "/api/signals/pages", { address, kind }, site)).body.id as string;

beforeEach(seed);

describe("adding a page", () => {
  test("reads it once after its robots.txt, and keeps its text to compare with", async () => {
    const site = website();
    const id = await add(site);
    expect(site.asked()).toEqual(["https://brindlecrew.example/robots.txt", PAGE]);
    expect((await saved())[0]).toMatchObject({ id, url: PAGE, kind: "competitor", title: "Brindlecrew pricing", lastState: "ok", misses: 0, addedBy: "person-editor" });
    expect(await (await env.FILES.get(fileOf(id)))!.text()).toBe(["Brindlecrew pricing", ...OLD].join("\n"));
    expect(await changesOf()).toEqual([]);
    expect(await audit()).toEqual(["signal.page_add"]);
  });

  test("what can't be watched is refused in plain words, and nothing is kept", async () => {
    const [no, wall, down, app] = ["no", "wall", "down", "app"].map((name) => `https://${name}.example/`) as [string, string, string, string];
    const site = website({ [`${no}robots.txt`]: () => new Response("User-agent: *\nDisallow: /"), [no]: () => page(...OLD), [wall]: () => new Response("", { status: 403 }), [down]: () => new Response("", { status: 500 }), [app]: () => page("Loading") });
    for (const [address, code] of [[no, "watch_refused"], [wall, "watch_refused"], [down, "watch_unreadable"], [app, "watch_unreadable"], ["http://x.example", "watch_address"], ["https://10.0.0.1", "watch_address"], ["https://hub.example", "watch_address"]]) {
      expect((await send("POST", "/api/signals/pages", { address, kind: "other" }, site)).body.error.code, address).toBe(code);
    }
    expect(site.asked()).not.toContain(no);
    expect([await saved(), await files()]).toEqual([[], []]);
    expect((await send("POST", "/api/signals/pages", { address: " ", kind: "x" }, site)).body.error.fields).toMatchObject({ address: expect.any(String), kind: expect.any(String) });
  });

  test("the same page once, and twenty at most, without visiting the ones that don't fit", async () => {
    const site = website();
    await add(site);
    expect((await send("POST", "/api/signals/pages", { address: `${PAGE}#plans`, kind: "competitor" }, site)).body.error.code).toBe("watch_known");
    await db.insert(watchedPages).values([...Array.from({ length: 19 }, (_, i) => ({ id: `p${i}`, url: `https://p${i}.example/`, kind: "other" })), { id: "smp_x", url: "https://s.example/", kind: "other" }]);
    const before = site.asked().length;
    expect((await send("POST", "/api/signals/pages", { address: "https://new.example/", kind: "other" }, site)).body.error.code).toBe("watch_full");
    expect(site.asked()).toHaveLength(before);
  });
});

describe("the daily check", () => {
  test("notes what changed once, with the lines, and compares with the new text from then on", async () => {
    const site = website();
    const id = await add(site);
    expect(await checkAll(toolsOf(site), day(1))).toEqual({ status: "ok", inputIds: [id] });
    expect(await changesOf()).toEqual([]);
    site.pages[PAGE] = () => page(...NEW);
    await checkAll(toolsOf(site), day(2));
    await checkAll(toolsOf(site), day(3));
    const [change, ...more] = await changesOf();
    expect(more).toEqual([]);
    expect(change).toMatchObject({ module: "signals", kind: "page_change", subjectRef: id, status: "draft", bodyJson: { url: PAGE, added: [NEW[1]], removed: [OLD[1]], more: 0, summary: null }, sourcesJson: [{ kind: "website", ref: PAGE }] });
    // Back and forth again are two more changes.
    site.pages[PAGE] = () => page(...OLD);
    await checkAll(toolsOf(site), day(4));
    site.pages[PAGE] = () => page(...NEW);
    await checkAll(toolsOf(site), day(5));
    expect(await changesOf()).toHaveLength(3);
  });

  test("a check that dies before the new text is saved finds the same change again, once", async () => {
    const site = website();
    await add(site);
    site.pages[PAGE] = () => page(...NEW);
    const dying = { ...env, FILES: new Proxy(env.FILES, { get: (real, key) => key === "put" ? async () => { throw new Error("R2 is down"); } : (Reflect.get(real, key) as (...args: unknown[]) => unknown).bind(real) }) } as Env;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await checkAll(toolsOf(site, { env: dying }), day(1))).status).toBe("partial");
    await checkAll(toolsOf(site), day(1));
    expect(await changesOf()).toHaveLength(1);
    expect(await (await env.FILES.get((await files())[0]!))!.text()).toContain("$14");
  });

  test("a page that starts to block automated visits is left alone, and says so", async () => {
    const site = website();
    const id = await add(site);
    site.pages["https://brindlecrew.example/robots.txt"] = () => new Response("User-agent: *\nDisallow: /pricing");
    const before = site.asked().length;
    await checkAll(toolsOf(site), day(1));
    expect(site.asked().slice(before)).toEqual(["https://brindlecrew.example/robots.txt"]);
    // From then on nothing of it is asked for, day after day.
    for (const n of [2, 3, 4]) expect(await checkAll(toolsOf(site), day(n))).toEqual({ status: "ok", inputIds: [] });
    expect(site.asked()).toHaveLength(before + 1);
    expect((await read()).pages).toMatchObject([{ id, state: "refused", flagged: false }]);
    // A person may ask again. The website is asked first, and still says no.
    expect((await send("POST", `/api/signals/pages/${id}/check`, {}, site)).body).toEqual({ state: "refused", changed: false });
    expect(site.asked().slice(before + 1)).toEqual(["https://brindlecrew.example/robots.txt"]);
    delete site.pages["https://brindlecrew.example/robots.txt"];
    expect((await send("POST", `/api/signals/pages/${id}/check`, {}, site)).body).toEqual({ state: "ok", changed: false });
  });

  test.each([401, 402, 403, 451])("an answer of %i counts as a no too", async (status) => {
    const site = website();
    await add(site);
    site.pages[PAGE] = () => new Response("", { status });
    await checkAll(toolsOf(site), day(1));
    expect((await saved())[0]).toMatchObject({ lastState: "refused" });
  });

  test("a page that fails is tried the next day, flagged after three misses, and cleared when it's back", async () => {
    const site = website();
    await add(site);
    site.pages[PAGE] = () => new Response("", { status: 503 });
    for (let n = 1; n <= MISSES; n++) {
      expect((await checkAll(toolsOf(site), day(n))).status).toBe(n < MISSES ? "ok" : "partial");
      expect((await read()).pages[0]).toMatchObject({ state: "failed", misses: n, flagged: n >= MISSES });
    }
    site.pages[PAGE] = () => page(...NEW);
    await checkAll(toolsOf(site), day(5));
    expect((await saved())[0]).toMatchObject({ lastState: "ok", misses: 0 });
    expect(await changesOf()).toHaveLength(1);
  });

  test("an unreadable robots.txt, or a page that leads elsewhere, is a miss and not a no", async () => {
    const site = website();
    await add(site);
    site.pages["https://brindlecrew.example/robots.txt"] = () => new Response("", { status: 500 });
    await checkAll(toolsOf(site), day(1));
    expect((await saved())[0]).toMatchObject({ lastState: "failed" });
    delete site.pages["https://brindlecrew.example/robots.txt"];
    site.pages[PAGE] = () => new Response(null, { status: 302, headers: { location: "https://other.example/" } });
    await checkAll(toolsOf(site), day(2));
    expect((await saved())[0]).toMatchObject({ lastState: "failed", misses: 2 });
    expect(site.asked().some((url) => url.includes("other.example"))).toBe(false);
  });

  test("without the last text there is nothing to compare with, so nothing is claimed, and files of unknown pages go", async () => {
    const site = website();
    const id = await add(site);
    await env.FILES.delete(fileOf(id));
    await env.FILES.put("watched/gone.txt", "x");
    const row = { module: "signals", bodyJson: {}, sourcesJson: [], status: "draft" as const };
    await db.insert(outputs).values([{ ...row, id: "o1", kind: "page_change", subjectRef: "gone" }, { ...row, id: "o2", kind: "account_hidden", subjectRef: "c", createdAt: day(-40) }, { ...row, id: "o3", kind: "account_hidden", subjectRef: "c2", createdAt: day(-20) }]);
    site.pages[PAGE] = () => page(...NEW);
    await checkAll(toolsOf(site), day(1));
    expect((await changesOf()).map(({ id }) => id).sort()).toEqual(["o1", "o2", "o3"]);
    vi.stubGlobal("fetch", site.fetcher);
    await job.run!({ db, env, now: day(2), workspace: await getWorkspace(db) });
    vi.unstubAllGlobals();
    expect(await files()).toEqual([fileOf(id)]);
    expect((await changesOf()).map(({ id }) => id)).toEqual(["o3"]);
  });

  test("a page removed while it is read leaves nothing behind", async () => {
    const site = website();
    const id = await add(site);
    site.pages[PAGE] = () => page(...NEW);
    const ask: AskModel = async () => { await send("DELETE", `/api/signals/pages/${id}`, undefined, site); throw new Error("too late"); };
    vi.spyOn(console, "error").mockImplementation(() => {});
    await checkAll(toolsOf(site, { ask }), day(1));
    expect([await saved(), await changesOf(), await files()]).toEqual([[], [], []]);
  });
});

test("the AI adds one checked line. A bad one, or none, leaves the lines", async () => {
  const site = website();
  const id = await add(site);
  const answer = (sentence: string): AskModel => async (_, request) => request.schema.parse({ sentence }) as never;
  site.pages[PAGE] = () => page(...NEW);
  expect((await send("POST", `/api/signals/pages/${id}/check`, {}, site, "editor", answer("The price went from {{f1}} to {{f2}} per person."))).body).toEqual({ state: "ok", changed: true });
  expect((await read()).changes[0]).toMatchObject({ summary: "The price went from $12 to $14 per person.", added: [NEW[1]] });
  site.pages[PAGE] = () => page(...OLD);
  vi.spyOn(console, "error").mockImplementation(() => {});
  await checkAll(toolsOf(site, { ask: answer("The company is closing down.") }), new Date(Date.now() + 1000));
  expect((await read()).changes[0]).toMatchObject({ summary: null, added: [OLD[1]] });
  // What the AI wrote isn't in the error either.
  expect(JSON.stringify(await db.select().from(appErrors))).not.toContain("closing");
});

describe("deciding", () => {
  async function withChange() {
    const site = website();
    const pageId = await add(site);
    site.pages[PAGE] = () => page(...NEW);
    await checkAll(toolsOf(site), new Date());
    return { site, pageId, id: (await changesOf())[0]!.id };
  }
  test("readers see a change only while it is shared", async () => {
    const { site, id } = await withChange();
    const settle = (to: string) => send("POST", `/api/signals/changes/${id}`, { to }, site);
    expect((await read("reader")).changes).toEqual([]);
    await settle("approved");
    await settle("approved");
    expect((await read("reader")).changes).toMatchObject([{ id, status: "approved", sharedBy: "Dev Kowalczyk" }]);
    await settle("dismissed");
    expect((await read("reader")).changes).toEqual([]);
    expect((await read()).changes).toMatchObject([{ status: "dismissed", sharedBy: null }]);
    await settle("draft");
    expect((await read()).changes).toMatchObject([{ status: "draft" }]);
    expect((await audit()).filter((action) => action === "signal.settle")).toHaveLength(3);
    // Another module's output can't be reached from here.
    await db.insert(outputs).values({ id: "review", module: "weekly-review", kind: "review", bodyJson: {}, sourcesJson: [], status: "draft" });
    expect((await send("POST", "/api/signals/changes/review", { to: "approved" }, site)).body.error.code).toBe("not_found");
  });

  test("a draft for Brain carries the page and its words, and approves nothing", async () => {
    const { site, id } = await withChange();
    const draft = () => send("POST", `/api/signals/changes/${id}/fact`, { statement: "Brindlecrew asks $14 per person per month." }, site);
    expect((await draft()).body).toEqual({ added: true });
    expect((await draft()).body).toEqual({ added: false });
    expect(await db.select().from(facts)).toMatchObject([{ key: "competitor.brindlecrew_pricing", type: "competitor", status: "draft", approvedBy: null }]);
    expect(await db.select().from(factSources)).toMatchObject([{ kind: "website", ref: PAGE, quote: NEW[1] }]);
    await db.update(watchedPages).set({ kind: "own" });
    expect((await draft()).body.error.code).toBe("signal_not_competitor");
  });
  test.each([["https://www.brindlecrew.example/", "competitor.brindlecrew"], ["https://a-b.co.example/Plans/2027?x=1", "competitor.a_b_co_plans_2027"], ["https://bücher.example/preise/", "competitor.xn_bcher_kva_preise"]])("a fact's name from %s", (url, key) => expect(factKeyOf(new URL(url).href)).toBe(key));

  test("stopping deletes the text and the changes", async () => {
    const { site, pageId } = await withChange();
    expect((await send("DELETE", `/api/signals/pages/${pageId}`, undefined, site)).status).toBe(200);
    expect([await saved(), await changesOf(), await files()]).toEqual([[], [], []]);
    expect((await send("DELETE", `/api/signals/pages/${pageId}`, undefined, site)).body.error.code).toBe("not_found");
  });
});

test("a company is hidden for 30 days, and again if someone asks again", async () => {
  await db.insert(sources).values({ id: "crm", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [] });
  await db.insert(companies).values([{ id: "c1", sourceId: "crm", externalId: "c1", name: "Larkhollow Clinic" }, { id: "smp_c", sourceId: "crm", externalId: "c2", name: "Made up" }]);
  const site = website();
  const hide = (id: string, hidden: boolean) => send("POST", `/api/signals/accounts/${id}/hidden`, { hidden }, site);
  await hide("c1", true);
  await hide("c1", true);
  await hide("smp_c", true);
  expect((await read()).accounts.hidden.map(({ name }) => name)).toEqual(["Larkhollow Clinic", "Made up"]);
  expect((await read("reader")).accounts.hidden).toEqual([]);
  expect((await read("editor", new Date(Date.now() + 31 * 86_400_000))).accounts.hidden).toEqual([]);
  expect((await changesOf()).map(({ id }) => id).sort()).toEqual(["hidden_c1", "smp_hidden_smp_c"]);
  await hide("c1", false);
  expect((await read()).accounts.hidden).toHaveLength(1);
  expect((await hide("nobody", true)).body.error.code).toBe("not_found");
});

test("the sample shows a change and an active company, and its page is never asked for", async () => {
  await loadSample(env, { timeZone: "America/New_York" }, new Date());
  const site = website();
  expect(await checkAll(toolsOf(site), new Date())).toEqual({ status: "ok", inputIds: [] });
  expect((await send("POST", "/api/signals/pages/smp_page_1/check", {}, site)).body.error.code).toBe("watch_sample");
  expect([site.asked(), await files()]).toEqual([[], []]);
  const body = await read();
  expect(body.changes).toMatchObject([{ id: "smp_signal_1", sample: true, status: "draft" }]);
  expect(body.accounts.active).toHaveLength(1);
  const { id, why } = body.accounts.active[0]!;
  expect(why).toMatch(/^5 leads.* in 7 days\. (Usually less than one a week|Nothing in the eight weeks before)\.$/);
  await send("POST", `/api/signals/accounts/${id}/hidden`, { hidden: true }, site);
  expect((await read()).accounts.active).toEqual([]);
  await removeSample(env);
  expect([await saved(), await changesOf(), await files()]).toEqual([[], [], []]);
});

test("readers and strangers change nothing here, and neither does an editor who lost the role", async () => {
  const site = website();
  const id = await add(site);
  const before = site.asked().length;
  for (const key of ["addPage", "checkPage", "removePage", "settleSignal", "draftFromSignal", "hideAccount"] as const) {
    const { method, path } = API[key];
    for (const role of ROLES_AND_NOBODY.slice(2)) expect((await send(method, path.replace(":id", id), method === "DELETE" ? undefined : {}, site, role)).body.error.code, key).toBe(role ? "no_access" : "signed_out");
  }
  await db.update(user).set({ role: "reader" }).where(eq(user.id, "person-editor"));
  expect((await send("POST", "/api/signals/pages", { address: "https://new.example/", kind: "other" }, site)).body.error.code).toBe("no_access");
  expect((await send("POST", `/api/signals/pages/${id}/check`, {}, site)).body.error.code).toBe("no_access");
  expect(site.asked()).toHaveLength(before);
  expect(await saved()).toHaveLength(1);
});
