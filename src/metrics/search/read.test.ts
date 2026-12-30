import { env } from "cloudflare:workers";
import { beforeEach, expect, test } from "vitest";
import { SEARCH_CAPS } from "../../connectors/searches.ts";
import { addDays } from "../../core/dates.ts";
import { searchRows, sitePages, workspace } from "../../db/schema.ts";
import { addWorkspace, db } from "../../ops/test-helpers.ts";
import { addSource } from "../../sync/test-kit.ts";
import { buildReport } from "../reports/index.ts";
import type { MetricsContext } from "../types.ts";
import { least, readSearches, searchSource } from "./read.ts";

const NOW = new Date("2027-01-12T15:00:00Z");
const period = { from: "2026-12-14", to: "2027-01-10" }, before = { from: "2026-11-16", to: "2026-12-13" };
const WEEKS = Array.from({ length: 8 }, (_, i) => addDays(before.from, 7 * i));
const A = "https://harborlane.example/a", B = "https://harborlane.example/b";
let ctx: MetricsContext;
beforeEach(async () => { await addWorkspace(); ctx = { db, workspace: (await db.select().from(workspace))[0]!, now: NOW }; });

const put = async (sourceId: string, rows: (Partial<typeof searchRows.$inferInsert> & { weekStart: string })[]) => {
  const all = rows.map((row, i) => [`${sourceId}-${row.weekStart}-${row.page ?? ""}-${row.query ?? ""}-${i}`, sourceId, row.weekStart, row.page ?? "", row.query ?? "", row.clicks ?? 10, row.impressions ?? 200, row.position ?? 4, Number(row.isFinal ?? true)]);
  await env.DB.prepare("INSERT INTO search_rows (id, source_id, week_start, page, query, clicks, impressions, position, is_final) SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4, value ->> 5, value ->> 6, value ->> 7, value ->> 8 FROM json_each(?1)").bind(JSON.stringify(all)).run();
};

test("one source counts: Google before an uploaded file, and either before the sample", async () => {
  await addSource("smp_source", { kind: "sample", route: "sample" });
  await put("smp_source", [{ weekStart: WEEKS[0]!, page: A }]);
  expect(await searchSource(ctx)).toMatchObject({ id: "smp_source", sample: true, others: [] });
  await addSource("file", { kind: "seo_files", route: "csv", label: "Rankings" });
  await put("file", [{ weekStart: WEEKS[0]!, page: A }]);
  expect(await searchSource(ctx)).toMatchObject({ id: "file", sample: false, others: [] });
  await addSource("google", { kind: "search_console", label: "Google Search Console" });
  await put("google", [{ weekStart: WEEKS[0]!, page: A, clicks: 1 }]);
  expect(await searchSource(ctx)).toMatchObject({ id: "google", others: ["Rankings"] });
  expect((await readSearches(ctx, { period, before }))!.pages.map((one) => one.clicks)).toEqual([[0, 1]]);
});

test("totals of pages, totals of searches and the two together are never mixed", async () => {
  await addSource("google", { kind: "search_console" });
  await put("google", WEEKS.flatMap((weekStart) => [{ weekStart, page: A, clicks: 10 }, { weekStart, query: "rota", clicks: 7 }, { weekStart, page: A, query: "rota", clicks: 5, impressions: 100, position: weekStart === WEEKS[7] ? 8 : 4 }]));
  const found = (await readSearches(ctx, { period, before }))!;
  expect([found.pages[0]!.clicks, found.searches[0]!.clicks, found.pairs[0]!.clicks]).toEqual([[40, 40], [28, 28], [20, 20]]);
  expect(found.pairs[0]!.place).toEqual([5, 4]);
  expect(found).toMatchObject({ whole: [true, true], hasViews: true, cut: false, notes: [] });
});

test("a missing week is said, and then nothing is called a change", async () => {
  await addSource("google", { kind: "search_console", label: "Google Search Console" });
  await put("google", WEEKS.slice(1).map((weekStart, i) => ({ weekStart, page: A, clicks: i < 3 ? 100 : 1, isFinal: i < 6 })));
  const report = await buildReport(ctx, "search");
  expect(report.tables[0]).toMatchObject({ id: "moved_pages", rows: [], note: "This needs eight whole weeks of search numbers." });
  expect(report.notes).toEqual(expect.arrayContaining([expect.stringContaining("has nothing for 1 of the weeks before"), expect.stringContaining("Not final: the week from Jan 4, 2027")]));
});

test("a page that a full week left out isn't called a loser for it", async () => {
  await addSource("google", { kind: "search_console" });
  const full = Array.from({ length: SEARCH_CAPS.pages }, (_, i) => ({ page: `https://harborlane.example/p${i}`, clicks: 50 }));
  // B had 40 clicks a week and is missing from the weeks that are full: it can have up to 50 there.
  await put("google", WEEKS.flatMap((weekStart, i) => (i < 4 ? [{ weekStart, page: B, clicks: 40 }, { weekStart, page: A, clicks: 400 }] : full.map((row) => ({ weekStart, ...row })))));
  const found = (await readSearches(ctx, { period, before }))!;
  const of = (page: string) => found.pages.find((one) => one.page === page)!;
  expect(found.cut).toBe(true);
  expect(of(B)).toMatchObject({ clicks: [0, 160], unseen: [200, 0] });
  const lost = (await buildReport(ctx, "search")).tables[0]!.rows.filter((row) => row.values[0]! < 0).map((row) => row.label);
  expect(lost).toEqual(["/a"]);
  expect([least([0, 160], [200, 0]), least([0, 1_600], [200, 0]), least([90, 10], [0, 30]), least([90, 10], [0, 300])]).toEqual([[160, 160], [200, 1_600], [90, 40], [90, 90]]);
});

test("rankings without views still fill the lists they can", async () => {
  await addSource("file", { kind: "seo_files", route: "csv", label: "Rankings", lastOkAt: NOW });
  await put("file", WEEKS.flatMap((weekStart) => [A, B].flatMap((page) => [{ weekStart, page, clicks: 0, impressions: 0, position: 12 }, { weekStart, page, query: "rota", clicks: 0, impressions: 0, position: 12 }])));
  const report = await buildReport(ctx, "search");
  expect(report.main).toBe("Rankings has rankings and no clicks by day. The lists below come from it.");
  expect(Object.fromEntries(report.tables.map((one) => [one.id, one.rows.length]))).toEqual({ moved_pages: 0, moved_searches: 0, next_page: 2, competing: 1 });
  expect(report.notes).toContain("The uploaded file doesn't say how often a page was seen, so lists that need it are left out.");
});

test("the content report says what is missing instead of guessing", async () => {
  expect((await buildReport(ctx, "content")).main).toMatch(/doesn't know your website's pages yet/);
  await db.insert(sitePages).values({ id: "p1", url: A, kind: "article", title: "A", publishedOn: "2025-01-01", firstSeenAt: NOW, lastSeenAt: NOW });
  expect((await buildReport(ctx, "content")).main).toMatch(/^Your website has 1 article\. To say what to do with them, Groundroot needs search numbers\./);
  // The sample's searches say nothing about a real page.
  await addSource("smp_source", { kind: "sample", route: "sample" });
  await put("smp_source", [{ weekStart: WEEKS[7]!, page: A }]);
  expect((await buildReport(ctx, "content")).tables).toEqual([]);
  await addSource("google", { kind: "search_console", lastOkAt: NOW });
  // Google writes the address with "www." and a slash, and the website doesn't.
  await put("google", [{ weekStart: WEEKS[7]!, page: "https://www.harborlane.example/a/", clicks: 6 }]);
  const report = await buildReport(ctx, "content");
  expect(report.tables.map((one) => [one.id, one.rows[0]!.values[0], one.rows[0]!.note])).toEqual([["keep", 6, "There aren't enough weeks of search numbers yet to judge it."]]);
});
