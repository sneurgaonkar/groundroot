// How often a tool may sync, when the next one is due, and that an owner's choice holds.
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, test } from "vitest";
import { isLate } from "../connectors/late.ts";
import { TOOLS } from "../connectors/tools.ts";
import type { ToolKind } from "../connectors/types.ts";
import { AppError } from "../core/errors.ts";
import { appErrors, syncRuns } from "../db/schema.ts";
import { db } from "../ops/test-helpers.ts";
import { AFTER_SYNC, afterSync, type Listener, type Synced } from "./after.ts";
import { syncActivity, syncAll, syncCalendars, syncOften, syncSignups } from "./index.ts";
import { choicesFor, isDue, nextSync } from "./often.ts";
import { company, contact } from "./fake-connector.ts";
import { addOurs } from "./test-company.ts";
import { addSource, later, noted, sync, TUESDAY } from "./test-kit.ts";

const SMALL = { companies: 300, contacts: 1_000, deals: 200 };
const reasons = (kind: ToolKind, held = SMALL, route: "direct" | "csv" = "direct") => Object.fromEntries(choicesFor(kind, route, held).map(({ hours, reason }) => [`${hours}`, reason]));
const at = (clock: string, day = "2027-01-12") => new Date(`${day}T${clock}:00-05:00`);

describe("what can be picked", () => {
  test("each night and by hand always work, for every tool", () => {
    for (const kind of Object.keys(TOOLS) as ToolKind[]) expect(reasons(kind, { companies: 1e6, contacts: 1e7, deals: 1e6 })).toMatchObject({ null: null, 0: null });
  });

  test.each(["hubspot", "salesforce", "attio", "pipedrive"] as const)("%s: a small account can sync each hour, a very large one can't, and it says why", (kind) => {
    expect(reasons(kind)).toMatchObject({ 1: null, 4: null });
    const large = reasons(kind, { companies: 200_000, contacts: 2_000_000, deals: 100_000 });
    expect(large["1"]).toMatch(/^You have 2,300,000 records there\. Reading them this often could use more than .+ Each night or by hand works\.$/);
    expect(large["4"]).not.toBeNull();
  });

  test("whatever can be picked stays within a quarter of the tool's own limit for a day", () => {
    // Requests for one full read, by the page sizes of each connector, against the smallest plan that can connect.
    const day = { hubspot: [250_000, (n: number) => n / 100 + n / 100 + (3 * n) / 50], salesforce: [15_000, (n: number) => (7 * n) / 200], pipedrive: [30_000, (n: number) => (10 * 4 * n) / 500] } as const;
    for (const [kind, [limit, cost]] of Object.entries(day)) for (let n = 10; n < 3e6; n *= 1.5) for (const hours of [1, 4]) {
      if (reasons(kind as ToolKind, { companies: Math.round(n), contacts: Math.round(n), deals: Math.round(n) })[hours] === null) expect((cost(n) * 24) / hours).toBeLessThanOrEqual(limit / 4);
    }
  });

  test("a tool between the two sizes can sync every few hours", () => {
    expect(reasons("salesforce", { companies: 2_000, contacts: 20_000, deals: 2_000 })).toEqual({ null: null, 4: null, 1: expect.stringMatching(/Every few hours works\.$/), 0: null });
  });

  test("totals by day, reads that cost money, and a small daily limit each have their own reason", () => {
    expect(reasons("google_analytics")).toMatchObject({ 1: expect.stringContaining("one total for each day"), 4: expect.stringContaining("one total for each day") });
    expect(reasons("bigquery")["4"]).toContain("Google charges your project for each read.");
    expect(reasons("fireflies")).toMatchObject({ 1: expect.stringContaining("500 requests a day"), 4: null });
    expect(reasons("google_calendar")).toMatchObject({ 1: null, 4: null });
  });
});

describe("when the next one is", () => {
  test("due once the hours are over, and one that began late doesn't push the others back", () => {
    const last = TUESDAY.getTime(), now = (minutes: number) => later(0, minutes);
    expect([isDue(1, last, now(45)), isDue(1, last, now(56)), isDue(1, last, now(60)), isDue(4, last, now(180)), isDue(4, last, now(240))]).toEqual([false, true, true, false, true]);
    expect([isDue(1, null, now(0)), isDue(0, null, now(0)), isDue(null, null, now(0))]).toEqual([true, false, false]);
  });

  test("the time that is shown is the one the scheduler goes by", () => {
    const next = (kind: ToolKind, hours: number | null, last: Date | null, now: Date) => nextSync(kind, hours, last && last.getTime(), "America/New_York", now)?.toISOString() ?? null;
    expect(next("hubspot", null, null, at("12:00"))).toBe(at("03:00", "2027-01-13").toISOString());
    // On Mondays the backup goes first.
    expect(next("hubspot", null, null, at("12:00", "2027-01-17"))).toBe(at("04:00", "2027-01-18").toISOString());
    expect(next("google_calendar", null, null, at("12:00"))).toBe(at("17:30").toISOString());
    expect(next("posthog", null, null, at("12:00"))).toBe(at("15:10").toISOString());
    expect(next("hubspot", 0, null, at("12:00"))).toBeNull();
    expect(next("hubspot", 4, at("10:15"), at("12:00"))).toBe(at("14:15").toISOString());
    // Overdue: the scheduler looks every 15 minutes.
    expect(next("hubspot", 1, at("08:00"), at("12:05"))).toBe(at("12:15").toISOString());
  });
});

describe("what starts by itself", () => {
  beforeEach(async () => {
    await addOurs();
    await addSource("night", { kind: "hubspot" });
    await addSource("hourly", { kind: "attio", syncHours: 1, activityKinds: ["call"] });
    await addSource("hand", { kind: "pipedrive", syncHours: 0, activityKinds: ["call"] });
    await addSource("calendar", { kind: "google_calendar", syncHours: 0 });
    await addSource("signups", { kind: "posthog", syncHours: 4 });
  });
  const run = (sourceId: string, started: Date) => db.insert(syncRuns).values({ id: `${sourceId}-${started.getTime()}`, sourceId, started, status: "ok" });
  const startedBy = async (start: (env: Env, database: typeof db, now: Date) => Promise<void>, now = TUESDAY) => { const { env: using, started } = noted(); await start(using, db, now); return started.map((one) => one.sourceId).sort(); };

  test("at night everything but what is only by hand", async () => {
    expect(await startedBy(syncAll)).toEqual(["hourly", "night", "signups"]);
  });

  test("hourly: only what an owner set so, and only once it is due", async () => {
    await run("hourly", later(0, -60));
    await run("signups", later(0, -120));
    await run("night", later(-3));
    expect(await startedBy(syncOften)).toEqual(["hourly"]);
    await run("hourly", later(0, 0));
    expect(await startedBy(syncOften, later(0, 15))).toEqual([]);
  });

  test("the syncs of the day leave out what has hours of its own or is by hand", async () => {
    expect([await startedBy(syncCalendars), await startedBy(syncSignups), await startedBy(syncActivity)]).toEqual([[], [], []]);
  });

  test("a tool that is synced by hand is never late", () => {
    const source = { id: "x", kind: "hubspot", route: "direct", status: "connected", lastOkAt: later(-30), createdAt: later(-60), syncHours: null as number | null };
    expect([isLate(source, TUESDAY, new Map()), isLate({ ...source, syncHours: 0 }, TUESDAY, new Map())]).toEqual([true, false]);
  });
});

describe("after a sync", () => {
  const synced: Synced = { sourceId: "s1", kind: "hubspot", runId: "r1", status: "ok", objects: ["deals"], at: TUESDAY.toISOString() };

  test("each listener is called with what came in, and one that breaks stops neither the others nor the sync", async () => {
    const heard: Synced[] = [];
    const listeners: Listener[] = [{ name: "broken", run: async () => { throw new Error("Maya Ferris"); } }, { name: "fine", run: async (_context, what) => { heard.push(what); } }];
    expect(await afterSync({ env, db, now: TUESDAY }, synced, listeners)).toBe(1);
    expect(heard).toEqual([synced]);
    const errors = await db.select().from(appErrors);
    expect(errors).toMatchObject([{ code: "internal", route: "job:after_sync_broken" }]);
    expect(JSON.stringify(errors)).not.toContain("Maya");
  });

  test("a full sync calls them once it is done, and a failed or a short one doesn't", async () => {
    await addOurs();
    await addSource();
    const heard: Synced[] = [], list = AFTER_SYNC as Listener[];
    list.push({ name: "test", run: async ({ db: database }, what) => { heard.push(what); expect((await database.select().from(syncRuns)).some((run) => run.id === what.runId && run.status === what.status)).toBe(true); } });
    try {
      const { runId } = await sync({ companies: [company(1)], contacts: [contact(1)] });
      expect(heard).toMatchObject([{ sourceId: "s1", kind: "hubspot", runId, status: "ok", at: TUESDAY.toISOString() }]);
      expect(heard[0]!.objects).toEqual(expect.arrayContaining(["companies", "contacts", "deals"]));
      await sync({ before: () => { throw new AppError("no_access"); } }, { now: later(1) });
      await sync({ contacts: [contact(1)] }, { now: later(2), only: "activity" });
      expect(heard).toHaveLength(1);
    } finally { list.pop(); }
    expect(await db.select().from(appErrors)).toEqual(expect.not.arrayContaining([expect.objectContaining({ route: "job:after_sync_test" })]));
  });
});
