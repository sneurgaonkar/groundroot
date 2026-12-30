import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, test } from "vitest";
import { generateSample } from "../../../sample/generate.ts";
import { loadSample } from "../../../sample/load.ts";
import { paidKey, reportWeeks } from "../../../sample/report-key.ts";
import { localDay } from "../../core/dates.ts";
import { openDb } from "../../db/index.ts";
import { campaigns, dailyMetrics, leads, people, settingsSnapshots, sources, workspace } from "../../db/schema.ts";
import { readMoves } from "../moves.ts";
import { prepare, readAll } from "../read.ts";
import { settingChanges } from "../settings.ts";
import type { MetricsContext } from "../types.ts";
import { buildReport, reportRows } from "./index.ts";
import type { Report } from "./shape.ts";

const db = openDb(env);
const NOW = new Date("2026-12-29T15:00:00Z");
const zone = "America/New_York";
const { period, before } = reportWeeks(localDay(NOW, zone));
let ctx: MetricsContext;
beforeEach(async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane", timeZone: zone });
  ctx = { db, workspace: (await db.select().from(workspace))[0]!, now: NOW };
});
const rowsOf = (report: Report, id: string) => Object.fromEntries((report.tables.find((one) => one.id === id)?.rows ?? []).map((row) => [row.label, row.values]));
const numbers = (report: Report) => Object.fromEntries(report.numbers.map((one) => [one.id, one.value]));

/** Everything behind one number, over all of its pages. */
async function behind(opens: { show: string; part: string | null; from: string; to: string }) {
  const rows = [];
  let after: string | undefined, total = 0;
  do { const found = await reportRows(ctx, opens.show, opens, { part: opens.part ?? undefined, after }); rows.push(...found.rows); total = found.total; after = found.next ?? undefined; } while (after);
  return { rows, total };
}

describe("the sample company", () => {
  beforeEach(async () => { await loadSample(env, { timeZone: zone }, NOW); });

  test("every number matches the answer key, by platform, campaign, keyword, search term and page", async () => {
    const rows = generateSample(localDay(NOW, zone), zone), key = paidKey(rows, zone, period), then = paidKey(rows, zone, before);
    const report = await buildReport(ctx, "paid");
    const order = ["paid_people", "paid_cost", "paid_spend", "paid_clicks", "paid_platform_leads"], at = [2, 3, 0, 1, 4];
    expect(report.numbers.map((one) => [one.id, one.value, one.before])).toEqual(order.map((id, i) => [id, key.all[at[i]!], then.all[at[i]!]]));
    expect(rowsOf(report, "platforms")).toEqual({ "LinkedIn Ads": key.platforms.linkedin_ads, "Google Ads": key.platforms.google_ads, "All ads": key.all });
    const named = new Map(rows.campaigns.map((one) => [one.linkTag!, one.name]));
    expect(rowsOf(report, "campaigns")).toEqual({ ...Object.fromEntries(Object.entries(key.campaigns).map(([tag, sums]) => [named.get(tag), sums])), "All ads": key.all });
    for (const id of ["keywords", "terms", "pages"] as const) expect(Object.fromEntries(Object.entries(rowsOf(report, id)).map(([label, values]) => [label, values[0]])), id).toEqual(key[id]);
    // The platforms count a form again when someone sends it twice, so theirs is never the same number as ours.
    expect(key.all[4]).toBeGreaterThan(key.all[2]);
    expect(report.tables.find((one) => one.id === "platforms")!.note).toContain("it differs");
  });

  test("the rows behind every number and cell add up to it", async () => {
    const report = await buildReport(ctx, "paid");
    const cells = [...report.numbers.map((one) => ({ value: one.value, opens: one.opens, name: one.id })), ...report.tables.flatMap((one) => one.rows.flatMap((row) => row.values.map((value, i) => ({ value, opens: row.opens[i]!, name: `${one.id} ${row.label} ${i}` }))))];
    for (const { value, opens, name } of cells) {
      if (!opens || opens.show === "paid_cost") continue;
      const { rows, total } = await behind(opens);
      expect([rows.reduce((sum, row) => sum + row.value, 0), rows.length], name).toEqual([value, total]);
    }
    expect((await behind(report.numbers[1]!.opens)).rows.reduce((sum, row) => sum + row.value, 0)).toBe(report.numbers[2]!.value);
  }, 120_000);
});

describe("with real tools", () => {
  const source = (id: string, kind: string, more: Partial<typeof sources.$inferInsert> = {}) => db.insert(sources).values({ id, kind, route: "direct", label: id, status: "connected", allowedActions: [], lastOkAt: NOW, createdAt: new Date("2026-01-01T00:00:00Z"), ...more });
  let made = 0;
  const measure = (sourceId: string, platform: string, metric: string, value: number, dimensions: Record<string, string> = { campaign: "Spring" }, day = "2026-12-10") =>
    db.insert(dailyMetrics).values({ id: `m${++made}`, sourceId, externalId: `m${made}`, day, source: platform, metric, dimensionsJson: metric.endsWith("spend") ? { currency: "USD", ...dimensions } : dimensions, value, isFinal: true });
  const person = async (email: string | null, channel: string, campaign: string | null, at: string, more: Partial<typeof leads.$inferInsert> = {}) => {
    const key = { id: `p${++made}`, sourceId: "CRM", externalId: `p${made}` };
    if (email) await db.insert(people).values({ ...key, emailHash: email });
    await db.insert(leads).values({ ...key, source: channel, campaign, createdOn: new Date(at), ...more });
  };
  beforeEach(async () => { await source("CRM", "hubspot"); });

  test("someone who sends a form three times counts once, on the first day", async () => {
    await source("Google", "google_ads");
    await measure("Google", "google_ads", "ad_spend", 9_000);
    await measure("Google", "google_ads", "ad_leads", 4);
    for (const day of ["10", "11", "12"]) await person("maya", "Google Ads", "spring", `2026-12-${day}T15:00:00Z`);
    await person("dev", "Google Ads", "Spring!", "2026-12-12T15:00:00Z");
    // Known from an earlier month, from an import, or from no ad at all.
    await person("ana", "Organic search", null, "2026-10-01T15:00:00Z");
    await person("ana", "Google Ads", "spring", "2026-12-12T15:00:00Z");
    await person(null, "Google Ads", "spring", "2026-12-12T15:00:00Z", { createdByImport: true });
    await person("leo", "Email", "spring", "2026-12-12T15:00:00Z");
    const report = await buildReport(ctx, "paid");
    expect(numbers(report)).toEqual({ paid_people: 2, paid_cost: 4_500, paid_spend: 9_000, paid_clicks: null, paid_platform_leads: 4 });
    expect(rowsOf(report, "campaigns")).toEqual({ Spring: [9_000, null, 2, 4_500, 4], "All ads": [9_000, null, 2, 4_500, 4] });
    expect((await behind({ show: "paid_people", part: "campaign:Spring", ...period })).rows.map((row) => row.on)).toEqual(["2026-12-12", "2026-12-10"]);
    expect(report.notes.join(" ")).toContain("The ad data has no clicks.");
  });

  test("Google Ads from its own connection and the other platforms from a file: added up, and never twice", async () => {
    await source("Google", "google_ads");
    await source("File", "ad_spend", { route: "csv" });
    await measure("Google", "google_ads", "ad_spend", 5_000);
    await measure("File", "google_ads", "ad_spend", 4_900);
    await measure("File", "meta_ads", "ad_spend", 700);
    await measure("File", "microsoft_ads", "ad_spend", 300);
    await person("maya", "Email", null, "2026-12-01T15:00:00Z");
    await measure("File", "meta_ads", "ad_spend", 700, { campaign: "Spring" }, "2026-12-27");
    const report = await buildReport(ctx, "paid");
    expect(numbers(report).paid_spend).toBe(6_700);
    // The CRM can't tell the two smaller ones apart, so they share a row.
    expect(rowsOf(report, "platforms")).toMatchObject({ "Google Ads": [5_000, null, 0, null, null], "Meta Ads and Microsoft Ads": [1_700, null, 0, null, null] });
    expect(report.notes).toContain("File has Google Ads too. That part comes from Google only, so that nothing counts twice.");
    expect((await behind({ show: "paid_spend", part: null, ...period })).total).toBe(4);
    // The Numbers page and its rows say the same.
    const setup = await prepare(ctx, ["ad_spend"]);
    expect((await readAll(ctx, setup, ["ad_spend"], [period])).get("ad_spend")![0]).toMatchObject({ value: 6_700 });
    // Without the connection's days, the file goes on where it can.
    await db.update(sources).set({ status: "disconnected" }).where((await import("drizzle-orm")).eq(sources.id, "Google"));
    expect(numbers(await buildReport(ctx, "paid")).paid_spend).toBe(6_600);
  });

  test("a paused campaign is noticed once, from the source that its platform is read from", async () => {
    await source("Google", "google_ads");
    await source("File", "ad_spend", { route: "csv" });
    await measure("Google", "google_ads", "ad_spend", 5_000);
    for (const platform of ["google_ads", "meta_ads"]) await measure("File", platform, "ad_spend", 100);
    const setting = (sourceId: string, ref: string, day: string, status: string) => ({ id: `s${++made}`, sourceId, externalId: `s${made}`, day, campaignRef: ref, name: "Spring", status });
    await db.insert(settingsSnapshots).values(["Google", "File"].flatMap((id) => ["google_ads|1", "meta_ads|1"].flatMap((ref) => [setting(id, ref, "2026-12-21", "running"), setting(id, ref, "2026-12-23", "paused")])));
    const { spendFrom } = await readMoves(ctx, "2026-12-21");
    expect(spendFrom).toEqual([{ id: "Google" }, { id: "File", skips: "google_ads" }]);
    const found = (await Promise.all(spendFrom.map((from) => settingChanges(ctx, from, { from: "2026-12-21", to: "2026-12-27" })))).map((list) => list.length);
    expect(found).toEqual([2, 1]);
  });

  test("money in two currencies is never added, and then there is no cost per lead", async () => {
    await source("Google", "google_ads");
    await measure("Google", "google_ads", "ad_spend", 5_000);
    await measure("Google", "google_ads", "ad_spend", 8_000, { campaign: "Paris", currency: "EUR" });
    await measure("Google", "google_ads", "ad_keyword_spend", 8_000, { keyword: "rota", currency: "EUR" });
    await person("maya", "Google Ads", "Spring", "2026-12-10T15:00:00Z");
    const report = await buildReport(ctx, "paid");
    expect(numbers(report)).toMatchObject({ paid_spend: 5_000, paid_people: 1, paid_cost: null });
    expect(rowsOf(report, "campaigns").Paris![0]).toBeNull();
    expect(report.notes.join(" ")).toMatch(/Spend in EUR is left out.*different currencies/);
    expect(report.notes.join(" ")).toContain("Part of the spend is in another currency, so there is no cost per lead.");
  });

  test("names are put together whatever the spaces, dashes and capitals, and a plan's name wins", async () => {
    await source("Google", "google_ads");
    await db.insert(campaigns).values({ id: "c1", name: "Clinics in spring", linkTag: "clinics-spring", channel: "Google Ads", status: "running" });
    await measure("Google", "google_ads", "ad_spend", 100, { campaign: "Clinics: Spring" });
    await measure("Google", "google_ads", "ad_spend", 200, { campaign: "clinics_spring" });
    await measure("Google", "google_ads", "ad_spend", 50, { campaign: "Not planned" });
    await person("maya", "Google Ads", "CLINICS SPRING", "2026-12-10T15:00:00Z");
    await person("dev", "Google Ads", "not-planned", "2026-12-10T15:00:00Z");
    expect(rowsOf(await buildReport(ctx, "paid"), "campaigns")).toMatchObject({ "Clinics in spring": [300, null, 1, 300, null], "Not planned": [50, null, 1, 50, null] });
    expect((await behind({ show: "paid_spend", part: "campaign:Clinics in spring", ...period })).total).toBe(2);
  });

  test("nothing connected says what to do, and half from the sample gives no lead count", async () => {
    expect((await buildReport(ctx, "paid")).main).toContain("Connect Google Ads or upload a file with your ad spend under Connections");
    await loadSample(env, { timeZone: zone }, NOW);
    await person("maya", "Google Ads", "x", "2026-12-10T15:00:00Z");
    const report = await buildReport(ctx, "paid");
    expect(numbers(report)).toMatchObject({ paid_people: null, paid_cost: null });
    expect(report.numbers.find((one) => one.id === "paid_spend")).toMatchObject({ sample: true });
    await expect(reportRows(ctx, "paid_people", period, { part: "nonsense" })).rejects.toMatchObject({ code: "bad_input" });
  });
});
