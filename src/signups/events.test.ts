import { env } from "cloudflare:workers";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openConnector, tidyKey } from "../connectors/index.ts";
import { TOTAL } from "../connectors/posthog/index.ts";
import { namesQuery } from "../connectors/posthog/query.ts";
import { answerWith, db, json, type Sent } from "../connectors/test-helpers.ts";
import { addDays } from "../core/dates.ts";
import { dailyMetrics, reportCache, sources, syncCursors, workspace } from "../db/schema.ts";
import { buildReport, reportRows, type MetricsContext } from "../metrics/index.ts";
import { spanOf } from "../metrics/periods.ts";
import { quote, readTables } from "../ops/tables.ts";
import { addSource, later, sourceOf, sync, TUESDAY } from "../sync/test-kit.ts";
import { NO_RULES } from "./shape.ts";

const ZONE = "America/New_York", TODAY = "2027-01-12", YESTERDAY = "2027-01-11";
const settings = { key: tidyKey("posthog", `phx_${"made".repeat(8)}`, "https://eu.posthog.com/project/123"), choice: { id: "eu:123", label: "No signup event yet" } };
const want = (dailyTotals: boolean) => db.update(workspace).set({ signupRulesJson: { ...NO_RULES, dailyTotals } });
const kept = () => db.select().from(dailyMetrics).orderBy(dailyMetrics.day, dailyMetrics.metric);
const ctx = async (now = TUESDAY): Promise<MetricsContext> => ({ db, workspace: (await db.select().from(workspace))[0]!, now });
const run = (now = TUESDAY, more = {}) => sync({ open: openConnector, reads: [] }, { now, ...more });

beforeEach(async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane", timeZone: ZONE });
  await addSource("s1", { kind: "posthog", label: "PostHog" }, settings);
});
afterEach(() => void vi.restoreAllMocks());

type Happened = { day: string; name: string; times: number; people: number };
/** A made-up PostHog. It reads the question the way the real one does: by moments, never by the names of days. */
function onPosthog(all: () => Happened[], fail?: (query: string) => Response | undefined): Sent[] {
  return answerWith((sent) => {
    const query: string = sent.body.query.query;
    const failed = fail?.(query);
    if (failed) return failed;
    if (query === "SELECT 1") return json({ results: [[1]] });
    const at = [...query.matchAll(/toDateTime\('([^']+)'\)/g)].map((one) => Date.parse(one[1]!));
    const [from, to] = [Date.parse(/timestamp >= toDateTime\('([^']+)'\)/.exec(query)![1]!), at.at(-1)!];
    const noon = (day: string) => spanOf({ from: day, to: day }, ZONE).from + 60_000;
    const inside = all().filter(({ day }) => noon(day) >= from && noon(day) < to);
    if (query.startsWith("SELECT event,")) {
      const sums = new Map<string, number>();
      for (const { name, times } of inside) sums.set(name, (sums.get(name) ?? 0) + times);
      return json({ results: [...sums].sort((a, b) => b[1] - a[1]).slice(0, 200) });
    }
    const ends = at.slice(0, -2), names = new Set([...(/event IN \(([^)]*)\)/.exec(query)?.[1] ?? "").matchAll(/'([^']+)'/g)].map((one) => one[1]));
    const rows = new Map<string, [number, string, number, number]>();
    for (const { day, name, times, people } of inside) {
      const n = ends.filter((end) => noon(day) >= end).length, shown = names.has(name) ? name : "All others", row = rows.get(`${n} ${shown}`) ?? [n, shown, 0, 0];
      rows.set(`${n} ${shown}`, [n, shown, row[2] + times, row[3] + people]);
    }
    return json({ results: [...rows.values()] });
  });
}
const views = (from: string, days: number, times: number, name = "$pageview"): Happened[] => Array.from({ length: days }, (_, i) => ({ day: addDays(from, i), name, times, people: 2 }));

test("off, as it is from the start: PostHog isn't asked for a single event, and the report says how to turn it on", async () => {
  const sent = onPosthog(() => views("2026-07-01", 195, 5));
  await want(false);
  expect((await run()).status).toBe("ok");
  expect(new Set(sent.map(({ body }) => body.query.query))).toEqual(new Set(["SELECT 1"]));
  expect(await kept()).toEqual([]);
  const report = await buildReport(await ctx(), "events");
  expect([report.numbers[0]!.value, report.tables, report.main]).toEqual([null, [], "Daily totals of events are off. An owner can turn them on at PostHog under Connections."]);
});

test("on: every whole day of 26 weeks, each on its own date, and nothing about who", async () => {
  await want(true);
  // Winter time began on November 1, so that day has 25 hours.
  const happened = [...views("2026-07-14", 183, 5), { day: "2026-11-01", name: "book_opened", times: 3, people: 1 }, { day: YESTERDAY, name: "book_opened", times: 4, people: 2 },
    { day: YESTERDAY, name: "opened by ann@wrenfield.example", times: 2, people: 1 }, { day: YESTERDAY, name: "it's odd", times: 1, people: 1 }, { day: YESTERDAY, name: "user 48213377", times: 1, people: 1 }];
  const sent = onPosthog(() => happened);
  expect((await run()).status).toBe("ok");
  const rows = await kept();
  expect(rows.filter(({ metric }) => metric === "event_count").map(({ day, dimensionsJson, value }) => `${day} ${dimensionsJson.event} ${value}`).sort()).toEqual([
    ...views("2026-07-14", 182, 5).map(({ day }) => `${day} $pageview 5`), "2026-11-01 book_opened 3", `${YESTERDAY} book_opened 4`, `${YESTERDAY} All others 4`].sort());
  expect(rows.some(({ day }) => day === TODAY)).toBe(false);
  expect(rows.find(({ day, metric, dimensionsJson }) => day === YESTERDAY && metric === "event_people" && dimensionsJson.event === "book_opened")!.value).toBe(2);
  // A person's address or number in the name of an event is never asked for by name, and never kept.
  const queries = sent.map(({ body }) => body.query.query as string);
  const everything = (await Promise.all((await readTables(env.DB)).map(async ({ name }) => JSON.stringify((await env.DB.prepare(`SELECT * FROM ${quote(name)}`).all()).results)))).join("\n");
  for (const text of [queries.join("\n"), everything]) for (const word of ["wrenfield", "48213377", "it's odd"]) expect(text).not.toContain(word);
  for (const query of queries) expect(query).not.toMatch(/properties|email|distinct_id|;/);
  expect(queries.filter((query) => query.includes("AS people"))).toHaveLength(27);
});

test("each later sync reads the last days again, takes corrections over, and the same twice changes nothing", async () => {
  await want(true);
  let happened = views("2026-07-14", 182, 5);
  const sent = onPosthog(() => happened);
  await run();
  const first = await kept();
  await run(later(0, 240), { twice: true });
  expect((await kept()).map(({ id, value }) => [id, value])).toEqual(first.map(({ id, value }) => [id, value]));
  sent.length = 0;
  happened = [...happened.filter(({ day }) => day !== "2027-01-10").map((one) => (one.day === YESTERDAY ? { ...one, times: 9 } : one)), ...views(TODAY, 1, 7)];
  await db.insert(dailyMetrics).values({ id: "own", sourceId: "s1", externalId: "own", day: YESTERDAY, source: "posthog", metric: TOTAL, dimensionsJson: {}, value: 3, isFinal: true, updatedAt: later(-3) });
  await run(later(1));
  expect(sent.filter(({ body }) => body.query.query.includes("AS people"))).toHaveLength(1);
  const counts = new Map((await kept()).filter(({ metric }) => metric === "event_count").map(({ day, value }) => [day, value]));
  expect([counts.get("2027-01-10"), counts.get(YESTERDAY), counts.get(TODAY), counts.get("2026-07-14")]).toEqual([undefined, 9, 7, 5]);
  // PostHog's own number of signups stands in the same table and isn't an event.
  expect(await db.select().from(dailyMetrics).where(eq(dailyMetrics.id, "own"))).toHaveLength(1);
});

test("PostHog fails partway: what came in stays, the numbers aren't called fresh, and the next sync goes on", async () => {
  await want(true);
  await db.update(sources).set({ lastOkAt: null });
  let broken = true, asked = 0;
  onPosthog(() => views("2026-07-14", 182, 5), (query) => (broken && query.includes("AS people") && ++asked > 3 ? json({}, 400) : undefined));
  expect((await run()).status).toBe("partial");
  expect((await kept()).length).toBe((3 * 7 - 1) * 2); // PostHog has nothing on the first of them
  expect((await sourceOf()).lastOkAt).toBeNull();
  broken = false;
  expect((await run(later(0, 240))).status).toBe("ok");
  expect((await kept()).length).toBe(182 * 2);
  expect((await sourceOf()).lastOkAt).not.toBeNull();
});

test("an answer of another shape, or about something nobody asked for, saves nothing", async () => {
  await want(true);
  for (const row of [[0, "$pageview", "5", 2], [0, "$pageview", 5], [9, "$pageview", 5, 2], [0, "someone@wrenfield.example", 5, 2]]) {
    onPosthog(() => views("2026-07-14", 182, 5), (query) => (query.includes("AS people") ? json({ results: [row] }) : undefined));
    expect((await run()).status).toBe("partial");
    expect(await kept()).toEqual([]);
    vi.restoreAllMocks();
    await db.delete(syncCursors);
  }
});

test("turned off again: the report hides them at once, the next sync deletes them, and turning it on starts over", async () => {
  await want(true);
  onPosthog(() => views("2026-07-14", 182, 5));
  await run();
  expect((await buildReport(await ctx(), "events")).numbers[0]!.value).toBe(28 * 5);
  await want(false);
  const report = await buildReport(await ctx(), "events");
  expect([report.numbers[0]!.value, report.tables]).toEqual([null, []]);
  expect((await reportRows(await ctx(), "event_count", report.period, {})).rows).toEqual([]);
  expect((await run(later(0, 240))).status).toBe("ok");
  expect(await kept()).toEqual([]);
});

test("the report: each event next to the four weeks before, one that stopped too, and the rows behind them", async () => {
  await want(true);
  // Four whole weeks up to Sunday, January 10.
  onPosthog(() => [...views("2026-07-14", 182, 10), ...views("2026-12-14", 28, 3, "book_opened"), ...views("2026-11-20", 5, 4, "link_clicked")]);
  await run();
  const report = await buildReport(await ctx(), "events");
  expect(report.period).toEqual({ from: "2026-12-14", to: "2027-01-10" });
  expect(report.numbers.map(({ id, value, before }) => [id, value, before])).toEqual([["event_count", 28 * 13, 28 * 10 + 20]]);
  expect(report.tables[0]!.rows.map(({ label, values }) => [label, ...values])).toEqual([["$pageview", 280, 280, 2], ["book_opened", 84, 0, 2], ["link_clicked", 0, 20, 0]]);
  expect(report.trend!.points.at(-1)).toMatchObject({ value: 91, complete: true });
  const opens = report.tables[0]!.rows[1]!.opens[0]!;
  const behind = await reportRows(await ctx(), opens.show, { from: opens.from, to: opens.to }, { part: opens.part! });
  expect([behind.total, behind.rows[0]!.title, behind.number.title, behind.rows.reduce((sum, row) => sum + row.value, 0)]).toEqual([28, "book_opened", "Events", 84]);
  // The copy is made right after the sync.
  expect(await db.select({ id: reportCache.id }).from(reportCache).where(eq(reportCache.id, "events"))).toHaveLength(1);
  // Nothing else on the pages takes these for visits.
  expect((await buildReport(await ctx(), "website")).numbers.every((one) => one.value === null)).toBe(true);
});

test("a product with very many events: 200 by name, the rest as one, and the list in the report ends at 50", async () => {
  await want(true);
  const many = Array.from({ length: 230 }, (_, n) => ({ day: "2027-01-05", name: `event_${String.fromCharCode(97 + (n % 26))}${n}`, times: 300 - n, people: 1 }));
  onPosthog(() => [...views("2026-07-14", 182, 500), ...many]);
  await run();
  const day = await db.select().from(dailyMetrics).where(sql`day = '2027-01-05' and metric = 'event_count'`);
  expect(day).toHaveLength(201);
  const all = 500 + many.reduce((sum, one) => sum + one.times, 0);
  expect(day.reduce((sum, one) => sum + one.value, 0)).toBe(all);
  const report = await buildReport(await ctx(), "events");
  expect(report.tables[0]!.rows).toHaveLength(51);
  expect(report.tables[0]!.rows.at(-1)).toMatchObject({ label: "All others", opens: [null, null, null] });
  expect(report.tables[0]!.rows.reduce((sum, row) => sum + row.values[0]!, 0)).toBe(report.numbers[0]!.value);
  expect(namesQuery(spanOf({ from: "2027-01-05", to: "2027-01-05" }, ZONE))).toMatch(/LIMIT 200$/);
});
