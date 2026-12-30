import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, test } from "vitest";
import { generateSample } from "../../sample/generate.ts";
import { loadSample } from "../../sample/load.ts";
import { openDb } from "../db/index.ts";
import { campaigns, dailyMetrics, leads, sources, workspace } from "../db/schema.ts";
import { readCampaignResults, type MetricsContext, type PlannedCampaign } from "./index.ts";

const db = openDb(env);
const NOW = new Date("2027-03-16T15:00:00Z");
let ctx: MetricsContext;
const at = (day: string) => new Date(`${day}T15:00:00Z`);
const plan = (id: string, more: Partial<PlannedCampaign> = {}): PlannedCampaign => ({ id, name: id, linkTag: id, startsOn: "2027-02-01", endsOn: null, ...more });
const source = (id: string, kind: string, more: Partial<typeof sources.$inferInsert> = {}) =>
  db.insert(sources).values({ id, kind, route: "direct", label: id, status: "connected", allowedActions: [], lastOkAt: NOW, createdAt: at("2026-01-01"), ...more });
let made = 0;
const lead = (campaign: string | null, created: string, more: Partial<typeof leads.$inferInsert> = {}) => db.insert(leads).values({ id: `l${++made}`, sourceId: "CRM", externalId: `l${made}`, createdOn: at(created), campaign, ...more });
const spend = (campaign: string, day: string, value: number, more: { currency?: string; platform?: string } = {}) =>
  db.insert(dailyMetrics).values({ id: `m${++made}`, sourceId: "Ads", externalId: `m${made}`, day, source: more.platform ?? "linkedin_ads", metric: "ad_spend", dimensionsJson: { campaign, currency: more.currency ?? "USD" }, value, isFinal: true });
const read = async (...plans: PlannedCampaign[]) => { const { results, unplanned } = await readCampaignResults(ctx, plans); return { of: (id: string) => results.get(id)!, unplanned }; };

beforeEach(async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software", timeZone: "America/New_York" });
  ctx = { db, workspace: (await db.select().from(workspace))[0]!, now: NOW };
});

describe("with real tools", () => {
  beforeEach(async () => { await source("CRM", "hubspot"); await source("Ads", "ad_spend"); });

  test("leads and spend join by tag or name, however the ad tool writes it", async () => {
    for (const label of ["spring-clinics", "Spring-Clinics", "Spring Clinics"]) await lead(label, "2027-02-10", { qualifiedOn: at("2027-02-20") });
    await lead("spring-clinics", "2027-02-11", { createdByImport: true });
    await lead("other", "2027-02-10");
    await spend("Spring Clinics", "2027-02-05", 60_000);
    await spend("Clinics: Spring!", "2027-02-06", 30_000); // by name
    const { of, unplanned } = await read(plan("a", { name: "Clinics: spring", linkTag: "spring-clinics" }), plan("b", { linkTag: "nothing-yet" }));
    expect(of("a")).toMatchObject({ leads: 3, qualified: 3, spend: 90_000, costPerQualified: 30_000 });
    expect(of("b")).toMatchObject({ leads: 0, qualified: 0, spend: null, costPerQualified: null });
    expect(of("b").notes).toContain("Ads has no ad spend under this campaign's tag or name.");
    expect(unplanned).toEqual([]);
  });

  test("a row is never counted for two campaigns", async () => {
    await lead("spring", "2027-02-10");
    const { of } = await read(plan("a", { name: "Spring", linkTag: "clinics" }), plan("b", { name: "Clinics", linkTag: "spring" }));
    expect([of("a").leads, of("b").leads]).toEqual([0, 1]);
  });

  test("a CRM that says no campaign gives no number, not zero", async () => {
    await lead(null, "2027-02-10");
    await spend("a", "2027-02-05", 5_000);
    const { leads: count, qualified, spend: spent, costPerQualified, notes } = (await read(plan("a"))).of("a");
    expect([count, qualified, spent, costPerQualified]).toEqual([null, null, 5_000, null]);
    expect(notes).toContain("None of the contacts in CRM say which campaign they came from, so leads can't be counted by campaign.");
  });

  test("spend in another currency is said and leaves the cost per lead open", async () => {
    await lead("a", "2027-02-10", { qualifiedOn: at("2027-02-12") });
    await spend("a", "2027-02-05", 5_000);
    await spend("a", "2027-02-05", 9_000, { currency: "EUR" });
    const { spend: spent, costPerQualified, notes } = (await read(plan("a"))).of("a");
    expect([spent, costPerQualified]).toEqual([5_000, null]);
    expect(notes).toContain("Spend in EUR is left out, because amounts in different currencies can't be added up.");
  });

  test("an upload that starts late or ends early says so", async () => {
    await db.update(sources).set({ route: "csv" });
    await lead("a", "2027-02-10");
    await spend("a", "2027-02-20", 5_000);
    expect((await read(plan("a"))).of("a").notes).toEqual(expect.arrayContaining(["The newest day in the uploaded file is Feb 20, 2027.", "The first day Ads has is Feb 20, 2027."]));
    // It ended before the file ends, so nothing is missing.
    expect((await read(plan("a", { startsOn: "2027-02-20", endsOn: "2027-02-20" }))).of("a").notes).toEqual(["No qualified lead yet, so there is no cost per lead."]);
  });

  test("ad campaigns without a plan are listed if they spent lately, biggest first", async () => {
    await spend("Old one", "2026-11-01", 90_000);
    await spend("Small", "2027-03-10", 1_000);
    await spend("Big", "2027-03-10", 9_000, { platform: "google_ads" });
    await spend("", "2027-03-10", 9_000);
    expect((await read(plan("a"))).unplanned.map(({ label, channel, sample }) => [label, channel, sample])).toEqual([["Big", "Google Ads", false], ["Small", "LinkedIn", false]]);
  });
});

test("without any tool the notes say what to connect", async () => {
  expect((await read(plan("a"))).of("a")).toEqual({ leads: null, qualified: null, spend: null, costPerQualified: null, notes: ["No connected tool has brought contacts yet. Connect your CRM under Connections.", "No ad spend is connected, so there is no cost per lead."] });
});

test("the sample's campaigns add up to the sample's own rows, and never borrow from a real CRM", async () => {
  await loadSample(env, { timeZone: "America/New_York" }, NOW);
  const rows = generateSample("2027-03-16", "America/New_York");
  const plans = await db.select().from(campaigns);
  const { of, unplanned } = await read(...plans, plan("mine", { linkTag: "newsletter" }));
  for (const campaign of plans) {
    const own = rows.leads.filter((one) => one.campaign === campaign.linkTag);
    const spent = rows.dailyMetrics.filter((one) => one.metric === "ad_spend" && one.dimensionsJson.campaign === campaign.linkTag).reduce((sum, one) => sum + one.value, 0);
    expect(of(campaign.id), campaign.name).toMatchObject({ leads: own.length, qualified: own.filter((one) => one.qualifiedOn).length, spend: spent > 0 ? spent : null });
  }
  expect(of("smp_campaign_1").costPerQualified).toBeGreaterThan(0);
  expect(unplanned).toEqual([]);
  // A plan of one's own next to the sample waits for a tool of one's own.
  expect(of("mine").leads).toBeNull();

  await source("CRM", "hubspot");
  await lead("newsletter", "2027-03-01");
  const mixed = await read(...plans, plan("mine", { linkTag: "newsletter" }));
  expect(mixed.of("mine").leads).toBe(1);
  expect(mixed.of("smp_campaign_4")).toMatchObject({ leads: null, notes: expect.arrayContaining([expect.stringContaining("belongs to the sample company")]) });
  // Real leads and made-up money don't make a cost.
  expect(mixed.of("smp_campaign_1")).toMatchObject({ leads: null, costPerQualified: null });
});
