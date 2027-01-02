import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { loadSample, removeSample } from "../../sample/load.ts";
import { API } from "../core/contract.ts";
import { appErrors, dailyMetrics, deals, facts, reportCache, sources, workspace } from "../db/schema.ts";
import { openPages } from "../core/modules.ts";
import { findPages } from "../core/find-pages.ts";
import { REPORTS, reportsWith, type MetricsContext } from "../metrics/index.ts";
import { job } from "../modules/reports/job.ts";
import { output } from "../modules/reports/output.ts";
import { addWorkspace, db, request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { fakeConnector } from "../sync/fake-connector.ts";
import { addSource, later, sourceOf, sync, syncUntil } from "../sync/test-kit.ts";
import { mayLookUp, reportsFor } from "./open.ts";
import { readReport, refreshReport, REST_MS } from "./saved.ts";
import { reportRoutes } from "./routes.ts";

const NOW = new Date("2026-12-29T15:00:00Z");
const after = (ms: number) => new Date(NOW.getTime() + ms);
const at = async (now = NOW): Promise<MetricsContext> => ({ db, workspace: (await db.select().from(workspace))[0]!, now });
const saved = async () => (await db.select().from(reportCache)).map((row) => row.id).sort();
const call = async (method: string, path: string, role: (typeof ROLES_AND_NOBODY)[number]) => {
  const response = await request(method, path, role, {}, env, reportRoutes);
  return { status: response.status, body: (await response.json()) as any };
};

describe("with the sample company", () => {
  beforeEach(async () => {
    await addWorkspace();
    await loadSample(env, { timeZone: "America/New_York" }, NOW);
  });

  test("a page reads the copy, writes nothing itself, and holds no name of a person, a company or a deal", async () => {
    const read = async (page?: string) => output.parse(await job.read({ env, role: "reader", page, ...await at() }));
    expect(await read("website")).toMatchObject({ page: "website", old: true });
    expect(await saved()).toEqual([]);
    for (const id of REPORTS) expect(await refreshReport(await at(), id)).toMatchObject({ made: true, old: false });
    expect(await read("website")).toMatchObject({ page: "website", old: false, builtAt: NOW.toISOString() });
    const all = await read();
    expect(all.page === "all" && all.reports.map((one) => one.report)).toEqual(REPORTS.filter((id) => id !== "signups" && id !== "events")); // the sample has no signups, so that one isn't offered
    const text = JSON.stringify((await db.select().from(reportCache)).map((row) => row.bodyJson));
    for (const table of ["companies", "people", "deals", "owners"]) {
      const { results } = await env.DB.prepare(`SELECT name FROM ${table} WHERE name IS NOT NULL`).all<{ name: string }>();
      expect(results.filter(({ name }) => text.includes(name)), table).toEqual([]);
    }
  });

  test("a copy rests for two minutes, and two people asking at once make one", async () => {
    await refreshReport(await at(), "website");
    expect(await refreshReport(await at(after(REST_MS - 1)), "website")).toMatchObject({ made: false, builtAt: NOW.toISOString() });
    const both = await Promise.all([refreshReport(await at(after(REST_MS + 1)), "website"), refreshReport(await at(after(REST_MS + 1)), "website")]);
    expect(both.map((one) => one.made).sort()).toEqual([false, true]);
  });

  test("the old copy stays on show after new records and on a new day, until there is another", async () => {
    await refreshReport(await at(), "pipeline");
    await db.update(sources).set({ lastOkAt: after(5_000) }).where(eq(sources.id, "smp_source"));
    expect(await readReport(await at(after(10_000)), "pipeline")).toMatchObject({ old: true, builtAt: NOW.toISOString() });
    // Something new is here, so it doesn't have to wait for two minutes.
    expect(await refreshReport(await at(after(11_000)), "pipeline")).toMatchObject({ made: true, old: false });
    expect(await readReport(await at(after(24 * 60 * 60_000)), "pipeline")).toMatchObject({ old: true, report: { period: { to: "2026-12-27" } } });
  });

  test("a copy made under another definition, currency or source is never shown", async () => {
    const ways: [string, () => Promise<unknown>][] = [
      ["a new definition", () => db.insert(facts).values({ id: "f1", key: "definition.stage_open", type: "definition", statement: "Deals that sales still works on.", status: "approved", approvedAt: NOW, updatedAt: NOW })],
      ["a definition taken back", () => db.update(facts).set({ status: "retired" }).where(eq(facts.id, "f1"))],
      ["another first month of the year", () => db.update(workspace).set({ fiscalYearStartMonth: 7 })],
      ["another currency", () => db.update(workspace).set({ currency: "EUR" })],
      ["another tool", async () => { await db.insert(sources).values({ id: "crm", kind: "hubspot", route: "direct", label: "CRM", status: "connected", allowedActions: [], lastOkAt: NOW }); await db.insert(deals).values({ id: "d1", sourceId: "crm", externalId: "d1", name: "d1", stage: "Demo", createdOn: NOW, isOpen: true, isWon: false }); }],
    ];
    for (const [what, change] of ways) {
      await refreshReport(await at(), "pipeline");
      expect((await readReport(await at(), "pipeline")).old, what).toBe(false);
      await change();
      expect((await readReport(await at(after(1_000)), "pipeline")).builtAt, what).toBe(after(1_000).toISOString());
    }
  });

  test("a saved body that can't be read counts as none", async () => {
    await refreshReport(await at(), "funnel");
    await db.update(reportCache).set({ bodyJson: { report: "x" } });
    expect(await refreshReport(await at(after(1_000)), "funnel")).toMatchObject({ made: true });
  });

  test("loading and removing the sample takes the copies along", async () => {
    await refreshReport(await at(), "website");
    await loadSample(env, { timeZone: "America/New_York" }, after(24 * 60 * 60_000));
    expect(await saved()).toEqual([]);
    await refreshReport(await at(), "website");
    await removeSample(env);
    expect(await saved()).toEqual([]);
  });

  test("everyone signed in may read and refresh, and nobody else", async () => {
    const { report } = await refreshReport(await at(), "pipeline");
    const { show, from, to } = report.numbers[0]!.opens;
    for (const role of ROLES_AND_NOBODY) {
      expect((await call("POST", "/api/reports/funnel/refresh", role)).status, String(role)).toBe(role ? 200 : 401);
      expect((await call("GET", `/api/reports/rows/${show}?from=${from}&to=${to}`, role)).status, String(role)).toBe(role ? 200 : 401);
    }
    API.refreshReport.returns.parse((await call("POST", "/api/reports/website/refresh", "reader")).body);
    const first = API.reportRows.returns.parse((await call("GET", `/api/reports/rows/open_pipeline?from=${from}&to=${to}`, "reader")).body);
    const second = API.reportRows.returns.parse((await call("GET", `/api/reports/rows/open_pipeline?from=${from}&to=${to}&after=${encodeURIComponent(first.next ?? "0~x")}`, "reader")).body);
    expect(first.rows.length + second.rows.length).toBeGreaterThan(0);
  });

  test("a report closed to a role stays closed in every way in, and none is closed by default", async () => {
    const closed = { roles: ["owner", "editor", "reader"] as const, pages: [{ name: "website" }, { name: "pipeline", min_role: "owner" as const }] };
    const pages = { roles: [...closed.roles], pages: closed.pages.map((page) => ({ title: "", section: "", description: "", ...page })) };
    expect([reportsFor("owner", pages), reportsFor("editor", pages), reportsFor("reader", { ...pages, roles: ["owner"] })]).toEqual([["website", "pipeline"], ["website"], []]);
    for (const show of ["open_pipeline", "won_revenue", "win_rate", "stage_open", "bridge_new", "funnel_won", "ad_spend", "constructor"]) expect(mayLookUp("editor", show, pages), show).toBe(false);
    expect([mayLookUp("owner", "stage_open", pages), mayLookUp("editor", "visitors", pages), mayLookUp("editor", "sessions", pages)]).toEqual([true, true, true]);
    for (const role of ["owner", "editor", "reader"] as const) expect(reportsFor(role)).toEqual([...REPORTS]);
  });

  test("every number that a report links to can be looked up by whoever sees the report", async () => {
    for (const id of REPORTS) {
      const { report } = await readReport(await at(), id);
      const shows = new Set([...report.numbers.map((one) => one.opens.show), ...report.tables.flatMap((one) => one.rows.flatMap((row) => row.opens.flatMap((opens) => opens?.show ?? [])))]);
      for (const show of shows) expect(reportsWith(show), show).toContain(id);
    }
  });

  test("the search box and Ask find each report by what is on it", async () => {
    const pages = await openPages(db, "reader");
    for (const [words, to] of [["landing pages", "website"], ["visitors", "website"], ["devices", "website"], ["cost per lead", "paid"], ["search terms", "paid"], ["unsubscribes", "email"], ["A/B test", "ab"], ["deals by stage", "pipeline"], ["funnel", "funnel"], ["signups", "signups"], ["pages that compete", "search"], ["articles", "content"], ["ChatGPT", "assistants"]] as const) expect(findPages(pages, words)[0]?.to, words).toBe(`/m/reports/${to}`);
    expect(findPages(pages, "Which page shows our visitors by device?", { part: 0.6, most: 1 })[0]?.to).toBe("/m/reports/website");
  });

  test("what can't be asked for is refused with a way forward", async () => {
    const days = "from=2026-12-01&to=2026-12-27";
    for (const [method, path, status, code] of [
      ["POST", "/api/reports/salaries/refresh", 404, "not_found"], ["GET", `/api/reports/rows/salaries?${days}`, 404, "not_found"], ["GET", "/api/reports/rows/visitors", 400, "bad_input"],
      ["GET", `/api/reports/rows/stage_open?${days}`, 400, "bad_input"], ["GET", `/api/reports/rows/visitors?${days}&after=x~y`, 400, "bad_input"], ["GET", `/api/reports/rows/funnel_lead?${days}&after=x~y`, 400, "bad_input"],
      ["GET", "/api/reports/rows/funnel_lead?from=2026-12-27&to=2026-12-01", 400, "period_not_usable"],
    ] as const) expect(await call(method, path, "reader"), path).toMatchObject({ status, body: { error: { code } } });
  });
});

describe("after a sync", () => {
  const script = () => fakeConnector({ days: [{ day: "2027-01-05", source: "google_analytics", metric: "sessions", dimensions: { channel: "Email" }, value: 10, isFinal: true }] });

  test("the reports with that tool's records are made again, also when the step is repeated", async () => {
    await addWorkspace({ timeZone: "America/New_York" });
    await addSource("s1", { kind: "google_analytics" });
    const ran = await sync(script(), { twice: true });
    expect(ran.steps.slice(ran.steps.indexOf("finish")).slice(0, 2)).toEqual(["finish", "reports"]);
    // Visits are in the content report and the one on AI assistants too.
    expect(await saved()).toEqual(["assistants", "content", "website"]);
    expect(await readReport(await at(later(0, 1)), "website")).toMatchObject({ old: false, report: { numbers: [{ value: null }, { value: 10 }, {}] } });
  });

  test("a sync that dies right before them is done all the same, and the next look sees that the copy is old", async () => {
    await addWorkspace({ timeZone: "America/New_York" });
    await addSource("s1", { kind: "google_analytics" });
    const before = (await sync(script())).steps.indexOf("reports");
    await syncUntil(before, script(), { now: later(1) });
    expect((await sourceOf()).lastOkAt).toEqual(later(1));
    expect(await readReport(await at(later(1, 1)), "website")).toMatchObject({ old: true });
  });

  test("activity that comes in during the day makes no new copy, because no report has any", async () => {
    await addWorkspace();
    await addSource("s1", { activityKinds: ["call"] });
    const ran = await sync(fakeConnector({}), { only: "activity" });
    expect(ran.status).toBe("ok");
    expect(ran.steps).not.toContain("reports");
  });

  test("a report that can't be made is noted, and the sync still counts as good", async () => {
    await addWorkspace();
    await addSource("s1", { kind: "google_analytics" });
    const broken = { ...env, DB: new Proxy(env.DB, { get: (target, key) => {
      if (key === "prepare") return (sql: string) => { if (sql.includes("report_cache")) throw new Error("no such table"); return target.prepare(sql); };
      const found = Reflect.get(target, key);
      return typeof found === "function" ? found.bind(target) : found;
    } }) } as Env;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await sync(script(), { using: broken })).toMatchObject({ status: "ok" });
    expect((await db.select().from(appErrors)).map((row) => row.route)).toEqual(["job:reports"]);
    expect((await db.select().from(dailyMetrics)).length).toBe(1);
  });
});
