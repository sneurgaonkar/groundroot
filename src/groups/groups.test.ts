import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { loadSample } from "../../sample/load.ts";
import type { OpenConnector } from "../connectors/index.ts";
import { TryAgain } from "../connectors/types.ts";
import type { IndexState } from "../core/api/groups.ts";
import { addDays, localDay } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import type { Role } from "../core/http.ts";
import { getWorkspace } from "../core/settings.ts";
import { appErrors, outputs, pageGroups, searchRows, sitePages, sources, user } from "../db/schema.ts";
import { job } from "../modules/reports/job.ts";
import { output, type Body } from "../modules/reports/output.ts";
import { asJob } from "../ops/identity.ts";
import { addWorkspace, db, freshInstall, request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { startDelete } from "../sync/index.ts";
import { runSync } from "../sync/run.ts";
import { noted } from "../sync/test-kit.ts";
import { checkGroups, GROUP_TABLES, NIGHT, queueInWords, queueOf } from "./check.ts";
import { groupsRoutes } from "./routes.ts";

const ZONE = "America/New_York", HOME = "https://quillmere.example";
const now = new Date(), today = localDay(now, ZONE), DAY = 86_400_000;
const after = (days: number) => new Date(now.getTime() + days * DAY);
const PLAN = { name: "For each specialty", pattern: "/for/" as string | null, urls: null as string[] | null, launchedOn: addDays(today, 3), rule: { weeks: 2, indexed: 50, clicks: 10 } as object | null };

async function send(method: string, path: string, body?: object, role: Role | null = "owner") {
  const response = await request(method, path, role, { ...(body && { body: JSON.stringify(body) }), headers: { "content-type": "application/json" } }, env, groupsRoutes);
  return { status: response.status, body: (await response.json()) as any };
}
const add = async (more: Partial<typeof PLAN> = {}) => (await send("POST", "/api/page-groups", { ...PLAN, ...more })).body.id as string;
const list = async () => (await send("GET", "/api/page-groups")).body.groups;
const audit = async () => (await env.DB.prepare("SELECT action FROM audit_events ORDER BY happened_at, rowid").all<{ action: string }>()).results.map((one) => one.action);
const show = async (group?: string, role: Role = "owner", at = now) => output.parse(await job.read({ db, env, now: at, workspace: await getWorkspace(db), role, page: "groups", ...(group && { query: { group } }) })) as Extract<Body, { page: "groups" }>;
const site = (paths: string[], more: Partial<typeof sitePages.$inferInsert> = {}) => db.insert(sitePages).values(paths.map((path) => ({ id: path, url: HOME + path, title: path, firstSeenAt: now, lastSeenAt: now, updatedAt: new Date(5), publishedOn: today, ...more })));
const google = () => db.insert(sources).values({ id: "google", kind: "search_console", route: "direct", status: "connected", allowedActions: [], label: "Google Search Console" });
/** Google as one page after the other finds it. */
function asking(answer: (page: string) => { state: IndexState } | null = () => ({ state: "indexed" })) {
  const asked: string[] = [];
  const open = (async () => ({ read: async (_action: string, { page }: { page: string }) => { asked.push(page); return answer(page); } })) as unknown as OpenConnector;
  return { asked, open };
}
const night = async (open: OpenConnector, days = 0, more: Partial<typeof NIGHT> = {}) => checkGroups({ ...asJob({ db, env }, "check_page_groups", GROUP_TABLES), now: after(days), workspace: await getWorkspace(db) }, open, { ...NIGHT, ...more });
const states = async () => Object.fromEntries((await db.select().from(sitePages)).map((page) => [page.id, page.indexState]));

beforeEach(async () => {
  await freshInstall();
  await addWorkspace({ timeZone: ZONE });
  await db.insert(user).values([{ id: "person-owner", name: "Maya Ortiz", email: "maya@quillmere.example", role: "owner" as const }, { id: "person-editor", name: "Dev Kowalczyk", email: "dev@quillmere.example", role: "editor" as const }, { id: "person-reader", name: "Ana Silva", email: "ana@quillmere.example", role: "reader" as const }].map((one) => ({ ...one, emailVerified: true })));
});

describe("in Settings", () => {
  test("a group is saved with its rule, and gets its report", async () => {
    const id = await add();
    expect(await list()).toMatchObject([{ id, name: PLAN.name, pattern: "/for/", rule: PLAN.rule, launched: false, sample: false }]);
    expect((await show()).groups).toMatchObject([{ id, main: expect.stringContaining("The launch is on") }]);
    expect((await show(id)).group).toMatchObject({ name: PLAN.name, mayDecide: false, rule: { state: "ahead" }, numbers: { pages: 0 } });
    expect((await show("gone")).group).toBeNull();
    expect(await audit()).toEqual(["page_group.add"]);
  });

  test("what is wrong is said at its field, and nothing is saved", async () => {
    const tries: [object, string][] = [
      [{ name: " " }, "name"], [{ pattern: "for/" }, "pattern"], [{ pattern: "/*" }, "pattern"], [{ pattern: HOME }, "pattern"], [{ pattern: null }, "pattern"], [{ pattern: null, urls: ["/for/a"] }, "urls"],
      [{ pattern: null, urls: [`${HOME}/u/maya@quillmere.example`] }, "urls"], [{ launchedOn: "" }, "launchedOn"], [{ rule: null }, "rule.weeks"], [{ rule: { weeks: 3, indexed: 50, clicks: null } }, "rule.weeks"],
      [{ rule: { weeks: 2, indexed: null, clicks: null } }, "rule.indexed"], [{ rule: { weeks: 2, indexed: 101, clicks: null } }, "rule.indexed"], [{ rule: { weeks: 2, indexed: null, clicks: 0 } }, "rule.clicks"],
    ];
    for (const [more, field] of tries) expect(Object.keys((await send("POST", "/api/page-groups", { ...PLAN, ...more })).body.error.fields ?? {}), JSON.stringify(more)).toEqual([field]);
    expect(await list()).toEqual([]);
  });

  test("a rule can only be set before the launch. Pages that are online already can be followed without one", async () => {
    const past = { launchedOn: addDays(today, -1) };
    expect((await send("POST", "/api/page-groups", { ...PLAN, ...past })).body.error.fields).toHaveProperty("launchedOn");
    const id = await add({ ...past, rule: null });
    expect((await show(id)).group).toMatchObject({ rule: null, mayDecide: true });
  });

  test("until the launch everything can change, and from then on only the name", async () => {
    const id = await add(), [row] = await list();
    const edit = (more: object, seen = row.seen) => send("PATCH", `/api/page-groups/${id}`, { ...PLAN, ...more, seen });
    expect((await edit({ rule: { weeks: 4, indexed: 80, clicks: null } })).status).toBe(200);
    expect((await edit({ name: "Late" })).body.error.code).toBe("group_changed");
    await db.update(pageGroups).set({ launchedOn: today });
    const [launched] = await list(), same = { launchedOn: today, rule: launched.rule };
    expect((await edit({ ...same, rule: { weeks: 4, indexed: 10, clicks: null } }, launched.seen)).body.error.code).toBe("group_launched");
    expect((await edit({ ...same, pattern: "/f" }, launched.seen)).body.error.code).toBe("group_launched");
    expect((await edit({ ...same, name: "New name" }, launched.seen)).status).toBe(200);
    expect(await list()).toMatchObject([{ name: "New name", rule: { weeks: 4, indexed: 80, clicks: null } }]);
  });

  test("pressing Add twice saves one, and only an owner gets in", async () => {
    const id = await add();
    expect((await send("POST", "/api/page-groups", PLAN)).body.error.code).toBe("group_name_used");
    for (const role of ROLES_AND_NOBODY.filter((one) => one !== "owner")) {
      for (const [method, path, body] of [["GET", ""], ["POST", "", PLAN], ["PATCH", `/${id}`, { ...PLAN, seen: 1 }], ["DELETE", `/${id}`]] as const) expect([401, 403], `${role} ${method}`).toContain((await send(method, `/api/page-groups${path}`, body, role)).status);
    }
    expect((await send("DELETE", `/api/page-groups/${id}`)).status).toBe(200);
    expect((await send("DELETE", `/api/page-groups/${id}`)).status).toBe(404);
    expect(await audit()).toEqual(["page_group.add", "page_group.delete"]);
  });

  test("a person decides, once it has launched", async () => {
    const id = await add(), decide = (decision: string, role: Role | null = "editor") => send("POST", `/api/page-groups/${id}/decision`, { decision }, role);
    expect((await decide("stop")).body.error.code).toBe("group_not_launched");
    await db.update(pageGroups).set({ launchedOn: today });
    expect([(await decide("stop", "reader")).status, (await decide("stop", null)).status, (await decide("maybe")).status]).toEqual([403, 401, 400]);
    expect([(await decide("pause")).status, (await decide("pause")).status]).toEqual([200, 200]);
    expect((await show(id, "reader")).group).toMatchObject({ decision: { kind: "pause", by: "Dev Kowalczyk" }, mayDecide: false });
    expect(await audit()).toEqual(["page_group.add", "page_group.decide"]);
  });
});

describe("the nightly checks", () => {
  const launched = (more: Partial<typeof PLAN> = {}) => add({ launchedOn: today, ...more });

  test("ask about each page once, keep when a page was read, and say how far they got", async () => {
    await google();
    await site(["/for/a", "/for/b", "/for/c", "/pricing"]);
    await launched();
    await launched({ name: "Again", pattern: null, urls: [`${HOME}/for/a`] });
    const { asked, open } = asking((page) => ({ state: page.endsWith("a") ? "indexed" : "waiting" }));
    await night(open, 0, { aDay: 2, atOnce: 1 });
    expect(asked).toEqual([`${HOME}/for/a`, `${HOME}/for/b`]);
    expect(await states()).toEqual({ "/for/a": "indexed", "/for/b": "waiting", "/for/c": null, "/pricing": null });
    expect((await db.select().from(sitePages))[0]!.updatedAt).toEqual(new Date(5));
    expect(await queueInWords(db)).toContain("2 pages were checked and 1 page still waits.");
    // The same day again: Google's day isn't over, so nothing more leaves.
    await night(open, 0, { aDay: 2, atOnce: 1 });
    expect(asked).toHaveLength(2);
    await night(open, 1, { aDay: 2, atOnce: 1 });
    expect(asked.slice(2)).toEqual([`${HOME}/for/c`]);
    expect(await queueInWords(db)).toContain("Every page was checked in time.");
    await night(open, 4);
    expect(asked.slice(3)).toEqual([`${HOME}/for/b`, `${HOME}/for/c`]); // the one in the index waits two weeks
  });

  test("never go over the day's limit, also with a thousand pages and after a run that died", async () => {
    await google();
    for (let from = 0; from < 1_000; from += 5) await site([0, 1, 2, 3, 4].map((n) => `/for/${from + n}`));
    await launched();
    const { asked, open } = asking();
    await night(open);
    expect(asked).toHaveLength(NIGHT.aDay);
    await db.update(sitePages).set({ indexState: null, indexCheckedAt: null });
    await night(open);
    expect(asked).toHaveLength(NIGHT.aDay);
    expect(NIGHT.aDay).toBeLessThan(2_000);
  });

  test("give every group its turn", () => {
    const page = (id: string, at: number | null = null) => ({ id, indexState: at === null ? null : "waiting", indexCheckedAt: at === null ? null : after(at) }) as Parameters<typeof queueOf>[0][number][number];
    expect(queueOf([[page("a1"), page("a2"), page("a3")], [page("b1"), page("a1"), page("b2", -9), page("b3", -1)]], now).map(({ id }) => id)).toEqual(["a1", "b1", "a2", "a3", "b2"]);
  });

  test("stop when Google says so, and don't call a page checked that wasn't", async () => {
    await google();
    await site(["/for/a", "/for/b", "/for/c"]);
    await launched();
    await night(asking((page) => { if (page.endsWith("b")) throw new TryAgain("tool_slow_down"); return { state: "indexed" }; }).open, 0, { atOnce: 1 });
    expect(await states()).toEqual({ "/for/a": "indexed", "/for/b": null, "/for/c": null });
    expect(await queueInWords(db)).toMatch(/stopped early, after 2 pages: .* 2 pages still wait\./);
    expect(await db.select().from(appErrors)).toEqual([]); // tomorrow is another night
    await night(asking(() => { throw new AppError("google_no_access_search"); }).open, 1);
    expect((await db.select().from(appErrors)).map((one) => one.code)).toEqual(["google_no_access_search"]);
  });

  test("one address that Google refuses doesn't hold up the others, and one of another website isn't sent", async () => {
    await google();
    await site(["/for/a", "/for/b", "/for/c"]);
    await launched();
    await night(asking((page) => { if (page.endsWith("a")) throw new AppError("tool_refused"); return page.endsWith("b") ? null : { state: "seen" }; }).open, 0, { atOnce: 1 });
    expect(await states()).toEqual({ "/for/a": "unclear", "/for/b": null, "/for/c": "seen" });
    expect(await queueInWords(db)).toContain("1 page isn't part of the website you picked");
  });

  test("without a connection it says so. A group that was stopped, or hasn't launched, isn't asked about", async () => {
    await site(["/for/a"]);
    const id = await launched(), { asked, open } = asking();
    await night(open);
    expect(await queueInWords(db)).toContain("Only a connection to Search Console with a key");
    await google();
    await db.update(pageGroups).set({ decision: "stop" }).where(eq(pageGroups.id, id));
    await add({ name: "Later" });
    await night(open);
    expect(asked).toEqual([]);
  });

  test("what Google said goes with its connection", async () => {
    await google();
    await site(["/for/a"]);
    await launched();
    await night(asking().open);
    const { env: using, started } = noted();
    await startDelete(using, db, "google", now);
    expect(await runSync(env, started[0]!, { run: (_name, work) => work(), sleep: async () => {} }, () => { throw new Error("a removal must not open a connector"); }, () => now)).toEqual({ status: "deleted" });
    expect(await states()).toEqual({ "/for/a": null });
    expect(await db.select().from(outputs)).toEqual([]);
  });
});

test("once its time is over, the rule's numbers are fixed, and later clicks don't change them", async () => {
  await google();
  await site(["/for/a", "/for/b"]);
  await site(["/for/old"], { publishedOn: addDays(today, -60) });
  const id = await add({ launchedOn: today });
  const monday = (n: number) => { let day = addDays(today, 7 * n); while (new Date(`${day}T00:00Z`).getUTCDay() !== 1) day = addDays(day, -1); return day; };
  const week = (n: number, clicks: number) => ({ id: `w${n}`, sourceId: "google", weekStart: monday(n), page: `${HOME}/for/a`, clicks, impressions: 90, position: 5 });
  await db.insert(searchRows).values([week(0, 2), week(1, 6)]);
  await night(asking((page) => ({ state: page.endsWith("a") ? "indexed" : "seen" })).open, 20);
  // A week is missing, so nobody claims that there were too few clicks.
  if ((await show(id, "owner", after(25))).group!.rule!.checks[1]!.state !== "met") expect((await show(id, "owner", after(25))).group!.rule).toMatchObject({ state: "unknown", fixedOn: null });
  await db.insert(searchRows).values([week(2, 4), week(3, 0)]);
  await night(asking().open, 25, { aDay: 0 });
  const { group } = await show(id, "owner", after(26));
  expect(group).toMatchObject({ main: "The rule is met. 1 of 2 pages are in Google's index.", numbers: { pages: 2, clicks: 12 }, rule: { state: "met", fixedOn: localDay(after(25), ZONE) } });
  expect(group!.notes).toContain("One page fits this group and was online more than a week before the launch, so it isn't counted.");
  await db.update(searchRows).set({ clicks: 0 });
  expect((await show(id, "owner", after(40))).group!.rule).toMatchObject({ state: "met", checks: [{ now: "1 of 2" }, { now: "12" }] });
});

test("the sample's group shows a rule that isn't met, wave by wave", async () => {
  await loadSample(env, { timeZone: ZONE }, now);
  const { groups } = await show();
  expect(groups).toMatchObject([{ id: "smp_group_1", sample: true, main: "The rule isn't met. 11 of 18 pages are in Google's index." }]);
  const { group } = await show("smp_group_1", "editor");
  expect(group).toMatchObject({
    main: "The rule isn't met. 11 of 18 pages are in Google's index.", mayDecide: true, numbers: { pages: 18, checked: 18, indexed: 11 },
    rule: { state: "not_met", checks: [{ id: "indexed", state: "not_met" }, { id: "clicks", state: "met" }] }, usual: { pages: 5 },
  });
  expect(group!.waves.map((wave) => [wave.pages, wave.indexed])).toEqual([[6, 5], [6, 4], [6, 2]]);
  expect(group!.waves[0]!.first!.views).toBeGreaterThan(group!.waves[2]!.first!.views);
});
