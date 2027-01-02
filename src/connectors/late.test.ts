import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, test } from "vitest";
import { addDays, weekdayOf } from "../core/dates.ts";
import { openDb } from "../db/index.ts";
import { dailyMetrics, sources, workspace } from "../db/schema.ts";
import { readMetric } from "../metrics/index.ts";
import { pickSources } from "../metrics/sources.ts";
import { hasStopped, isLate, isSyncLate, newestDays } from "./late.ts";

const db = openDb(env);
/** A Wednesday at 5:00 AM in New York. */
const NOW = new Date("2027-03-10T10:00:00Z");
const TODAY = "2027-03-10";
const back = (n: number) => addDays(TODAY, -n);

beforeEach(async () => void await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts", timeZone: "America/New_York" }));

const add = (values: Partial<typeof sources.$inferInsert> = {}) =>
  db.insert(sources).values({ id: "s", kind: "google_analytics", route: "direct", label: "Web", status: "connected", allowedActions: [], createdAt: new Date(NOW.getTime() - 90 * 86_400_000), lastOkAt: NOW, ...values });
/** Visits on each day from `oldest` to `newest` days ago that `had` says yes to. */
async function visits(newest: number, oldest: number, had: (day: string) => boolean = () => true, metric = "sessions") {
  const days = Array.from({ length: oldest - newest + 1 }, (_, i) => back(newest + i)).filter(had);
  for (let i = 0; i < days.length; i += 10) {
    await db.insert(dailyMetrics).values(days.slice(i, i + 10).map((day) => ({ id: `${metric}${day}`, sourceId: "s", externalId: `${metric}${day}`, day, source: "x", metric, dimensionsJson: {}, value: 5, isFinal: true })));
  }
}
const stopped = async () => (await newestDays(db)).get("s")?.stopped;
const weekday = (day: string) => ![0, 6].includes(weekdayOf(day));

describe("broken, or was there nothing?", () => {
  test("a site with visits every day is late once three expected days are missing", async () => {
    await add();
    await visits(5, 70);
    expect((await newestDays(db)).get("s")).toEqual({ day: back(5), stopped: true });
  });
  test("two missing days are a weekend, and so is the tool's own delay", async () => {
    await add();
    await visits(4, 70);
    expect(await stopped()).toBe(false);
  });
  test("Search Console may take a day longer", async () => {
    await add({ kind: "search_console" });
    await visits(5, 70, undefined, "search_impressions");
    expect(await stopped()).toBe(false);
    await db.delete(dailyMetrics);
    await visits(6, 70, undefined, "search_impressions");
    expect(await stopped()).toBe(true);
  });
  test("a site that is empty on weekends isn't late on a Monday, or after a long weekend", async () => {
    const days = (until: string) => new Set(Array.from({ length: 56 }, (_, i) => addDays(until, -i)).filter(weekday));
    // Friday, March 5, and then what is expected on each of the days after it.
    expect(["2027-03-07", "2027-03-08", "2027-03-09"].map((day) => hasStopped(days("2027-03-05"), "2027-03-05", day))).toEqual([false, false, false]);
    expect(hasStopped(days("2027-03-05"), "2027-03-05", "2027-03-10")).toBe(true);
  });
  test("a gap as long as one it had before is normal", async () => {
    await add();
    await visits(6, 70, (day) => !(day >= back(34) && day <= back(31)));
    expect(await stopped()).toBe(false);
    await db.delete(dailyMetrics);
    await visits(7, 70, (day) => !(day >= back(34) && day <= back(31)));
    expect(await stopped()).toBe(true);
  });
  test("a new website, a site with rare visits, and one with none stay quiet", async () => {
    await add();
    expect((await newestDays(db)).size).toBe(0);
    await visits(9, 30);
    expect(await stopped()).toBe(false);
    await db.delete(dailyMetrics);
    await visits(12, 70, (day) => weekdayOf(day) === 2);
    expect(await stopped()).toBe(false);
  });
  test("it counts from the last good sync, so a sync that fails isn't blamed on the data", async () => {
    await add({ lastOkAt: new Date(NOW.getTime() - 3 * 86_400_000) });
    await visits(5, 70);
    expect(await stopped()).toBe(false);
  });
  test("a file, a disconnected tool, the sample, ad spend and a CRM are never judged by their days", async () => {
    await add({ route: "csv" });
    await visits(20, 80);
    expect(await stopped()).toBe(false);
    for (const values of [{ route: "direct", status: "disconnected" }, { status: "connected", route: "sample" }, { route: "direct", kind: "hubspot" }, { kind: "ad_spend" }, { kind: "ad_spend", route: "direct" }] as const) {
      await db.update(sources).set(values);
      expect(await stopped() ?? false).toBe(false);
    }
  });
});

test("one rule: late by its last sync or by its newest day", async () => {
  await add();
  await visits(6, 70);
  const days = await newestDays(db);
  const source = { id: "s", kind: "google_analytics", route: "direct", status: "connected", lastOkAt: NOW, createdAt: NOW, syncHours: null };
  expect([isSyncLate(source, NOW), isLate(source, NOW, days), isLate(source, NOW, new Map())]).toEqual([false, true, false]);
  const { sources: picked } = await pickSources({ db }, ["visits"]);
  expect(picked.visits).toMatchObject({ lastDay: back(6), stopped: true });
});

test("days that never came are not shown as zero visits", async () => {
  await add();
  await visits(15, 70);
  const ctx = { db, workspace: (await db.select().from(workspace))[0]!, now: NOW };
  const week = await readMetric(ctx, "sessions", { from: "2027-03-01", to: "2027-03-07" });
  expect(week).toMatchObject({ value: null, late: true, complete: false });
  expect(week.notes.join(" ")).toContain("Web syncs, but the newest day it has is Feb 23, 2027.");
  expect(await readMetric(ctx, "sessions", { from: "2027-02-22", to: "2027-02-28" })).toMatchObject({ value: 10, complete: false });
});
