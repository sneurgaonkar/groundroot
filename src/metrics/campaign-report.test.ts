import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, test } from "vitest";
import { generateSample } from "../../sample/generate.ts";
import { loadSample } from "../../sample/load.ts";
import { API } from "../core/contract.ts";
import { localDay } from "../core/dates.ts";
import { openDb } from "../db/index.ts";
import { activities, calls, campaigns, companies, dailyMetrics, deals, forms, leads, meetings, people, sources, workspace } from "../db/schema.ts";
import { readCampaignReport } from "./campaign-report.ts";
import type { MetricsContext } from "./types.ts";

const db = openDb(env);
const NOW = new Date("2026-12-29T15:00:00Z"), zone = "America/New_York";
let ctx: MetricsContext;
beforeEach(async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane", timeZone: zone });
  ctx = { db, workspace: (await db.select().from(workspace))[0]!, now: NOW };
});
const read = async (id: string, names = true) => API.campaignReport.returns.parse(await readCampaignReport(ctx, id, names));
const steps = (report: Awaited<ReturnType<typeof read>>) => Object.fromEntries(report.steps.map((one) => [one.id, one.value]));
const plan = (report: Awaited<ReturnType<typeof read>>) => Object.fromEntries(report.plan.map((one) => [one.id, [one.planned, one.value]]));

test("the sample's campaigns match what was generated", async () => {
  await loadSample(env, { timeZone: zone }, NOW);
  const rows = generateSample(localDay(NOW, zone), zone);
  for (const campaign of rows.campaigns.filter((one) => one.status === "running" && !["smp_campaign_4", "smp_campaign_7"].includes(one.id!))) {
    const tag = campaign.linkTag!, report = await read(campaign.id!), own = rows.leads.filter((lead) => lead.campaign === tag && !lead.createdByImport);
    const sum = (metric: string) => rows.dailyMetrics.filter((row) => row.metric === metric && row.dimensionsJson.campaign === tag).reduce((all, row) => all + row.value, 0);
    expect(steps(report), tag).toMatchObject({ clicks: sum("ad_clicks"), people: own.length });
    expect(plan(report), tag).toMatchObject({ spend: [campaign.budget, sum("ad_spend")], leads: [campaign.plannedLeads, own.length], cost: [Math.round(campaign.budget! / campaign.plannedLeads!), Math.round(sum("ad_spend") / own.length)] });
    expect(report.sizes.reduce((all, one) => all + one.people, 0)).toBe(own.length);
    const { talked, demo, deal, won, people: all } = steps(report);
    for (const step of [talked, demo, deal]) expect(step!).toBeLessThanOrEqual(all!);
    expect(won!).toBeLessThanOrEqual(deal!);
    expect(report.waiting!.total).toBeGreaterThan(0);
  }
});

describe("with real tools", () => {
  let made = 0;
  const key = (id: string, sourceId = "CRM") => ({ id, sourceId, externalId: id });
  const source = (id: string, kind: string) => db.insert(sources).values({ id, kind, route: "direct", label: id, status: "connected", allowedActions: [], lastOkAt: NOW, createdAt: new Date("2026-01-01T00:00:00Z") });
  const at = (day: string, time = "15:00") => new Date(`2026-12-${day}T${time}:00Z`);
  const lead = async (company: string | null, day: string, campaign: string | null, more: { email?: string; name?: string; imported?: boolean; time?: string } = {}) => {
    const id = `p${++made}`;
    await db.insert(people).values({ ...key(id), companyId: company, name: more.name ?? null, emailHash: more.email ?? id });
    await db.insert(leads).values({ ...key(id), companyId: company, source: "LinkedIn", campaign, createdOn: at(day, more.time), createdByImport: more.imported ?? false });
    return id;
  };
  const deal = (id: string, companyId: string, day: string, more: Partial<typeof deals.$inferInsert> = {}) => db.insert(deals).values({ ...key(id), companyId, name: id, stage: "Proposal", amount: 1_000, createdOn: at(day), isOpen: true, isWon: false, ...more });
  const campaign = (id: string, more: Partial<typeof campaigns.$inferInsert> = {}) => db.insert(campaigns).values({ id, name: id, channel: "LinkedIn", status: "running", startsOn: "2026-12-01", linkTag: id, ...more });
  beforeEach(async () => {
    await source("CRM", "hubspot");
    await db.insert(companies).values(["Larkhollow", "Pinecrest", "Oakridge", "Fernwood"].map((name, i) => ({ ...key(name), name, employees: [40, 300, null, 8][i]!, segment: "Clinics" })));
  });

  test("a row added by hand is enough: plan, steps, who waits and the deals", async () => {
    await source("Ads", "ad_spend"); await source("Web", "google_analytics"); await source("Calendar", "google_calendar");
    await campaign("spring", { budget: 100_000, plannedLeads: 10, endsOn: "2027-01-29", matchRules: ["Q1 clinics push"], formIds: ["f1", "gone"], linksJson: [{ id: "k", label: "Ad", url: "https://quillmere.example/clinics/?utm_campaign=spring" }] });
    await db.insert(forms).values({ ...key("f1"), name: "Demo request" });
    const measure = (sourceId: string, tool: string, metric: string, dimensionsJson: Record<string, string>, value: number, day = "2026-12-05") => db.insert(dailyMetrics).values({ ...key(`m${++made}`, sourceId), day, source: tool, metric, dimensionsJson, value, isFinal: true });
    await measure("Ads", "linkedin_ads", "ad_spend", { campaign: "Q1: Clinics Push", currency: "USD" }, 30_000);
    await measure("Ads", "linkedin_ads", "ad_clicks", { campaign: "Q1: Clinics Push" }, 90);
    await measure("Ads", "linkedin_ads", "ad_spend", { campaign: "Something else", currency: "USD" }, 77_000);
    await measure("Web", "google_analytics", "sessions", { channel: "Direct" }, 500);
    await measure("Web", "google_analytics", "page_sessions", { page: "/clinics" }, 60);
    // Two forms from one person, one more from her company, one alone, and someone with no company.
    for (const [day, name] of [["03", "SPRING"], ["04", "spring"]] as const) await lead("Larkhollow", day, name, { email: "maya", name: "Maya Ortiz" });
    await lead("Larkhollow", "06", "q1-clinics-push");
    await lead("Pinecrest", "05", "spring", { name: "Dev Kowalczyk" });
    await lead(null, "07", "spring", { email: "ana" });
    await lead("Oakridge", "07", "another one");
    // Booked an hour before the CRM had her, on the same day.
    await db.insert(meetings).values([{ ...key("g1", "Calendar"), companyId: "Larkhollow", startsAt: at("03", "14:00"), title: "Intro", guestsHashJson: [] }, { ...key("g2", "Calendar"), startsAt: at("09"), title: "Product demo", guestsHashJson: ["ana"] }]);
    await deal("Larkhollow rollout", "Larkhollow", "10", { isOpen: false, isWon: true, closedAt: at("20"), amount: 9_000 });
    const report = await read("spring");
    expect(plan(report)).toEqual({ time: [60, 29], spend: [100_000, 30_000], leads: [10, 4], cost: [10_000, 7_500] });
    expect(report.plan.map((one) => one.say)).toEqual(["Dec 1, 2026 to Jan 29, 2027.", "$700 of the budget is left.", "6 leads to go.", "$25 less than planned."]);
    expect(steps(report)).toEqual({ clicks: 90, visits: 60, form: null, people: 4, talked: 2, demo: 1, deal: 2, won: 2 });
    expect(report.steps.find((one) => one.id === "form")!.say).toMatch(/^Demo request\. The CRM doesn't say/);
    expect(report.waiting).toEqual({ total: 1, rows: [expect.objectContaining({ company: "Pinecrest", employees: 300, person: "Dev Kowalczyk", since: "2026-12-05", days: 24 })] });
    expect((await read("spring", false)).waiting!.rows[0]).toMatchObject({ company: "Pinecrest", person: null });
    expect(report.sizes).toEqual([{ label: "11 to 50 people", people: 2 }, { label: "201 to 1,000 people", people: 1 }, { label: "Size not known", people: 1 }]);
    expect(report.deals).toMatchObject({ total: 1, open: 0, won: 9_000, rows: [{ name: "Larkhollow rollout", state: "won" }] });
    expect(report.notes.join(" ")).toContain("1 person has no company in the CRM, so a deal can't be linked to them.");
  });

  test("a deal of a company that was in the CRM before isn't the campaign's, and the report says so", async () => {
    await campaign("spring");
    await lead("Larkhollow", "01", null);
    await lead("Larkhollow", "10", "spring");
    await deal("Known before", "Larkhollow", "12");
    await lead("Fernwood", "10", "spring");
    await deal("Too early", "Fernwood", "09");
    await lead("Pinecrest", "10", "spring", { time: "15:00" });
    await deal("Same morning", "Pinecrest", "10", { createdOn: at("10", "13:00"), stage: "Demo booked" });
    // Someone who was in the CRM already is no new lead, even if the campaign reached her too.
    await lead("Oakridge", "01", "other", { email: "kim" });
    await lead("Oakridge", "11", "spring", { email: "kim" });
    const report = await read("spring");
    expect(steps(report)).toMatchObject({ people: 3, talked: null, demo: 1, deal: 1, won: 0 });
    expect(report.deals!.rows.map((one) => one.name)).toEqual(["Same morning"]);
    expect(report.notes.join(" ")).toContain("1 company got a deal, but was in the CRM before this campaign. So it isn't counted as coming from it.");
    // No calendar, no calls: who had no meeting isn't known, so nobody is accused of it.
    expect(report.waiting).toBeNull();
    expect(report.waitingSay).toContain("Connect a calendar");
  });

  test("a call or a noted meeting counts too, and an email doesn't", async () => {
    await campaign("spring");
    const [one, two, three] = [await lead("Larkhollow", "02", "spring"), await lead("Pinecrest", "02", "spring"), await lead(null, "02", "spring")];
    await db.insert(calls).values({ ...key("c1"), companyId: "Larkhollow", title: "Kick-off", startedAt: at("04"), durationSeconds: 60 } as typeof calls.$inferInsert);
    await db.insert(activities).values([{ ...key("a1"), kind: "email", happenedAt: at("04"), companyId: "Pinecrest", personId: two }, { ...key("a2"), kind: "call", happenedAt: at("05"), personId: three, subject: "DEMO for the team" }]);
    const report = await read("spring");
    expect(steps(report)).toMatchObject({ people: 3, talked: 2, demo: 1 });
    expect(report.waiting!.rows.map((row) => row.id)).toEqual([two]);
    expect(report.notes.join(" ")).toContain("The first meeting or call that Groundroot knows is from Dec 4, 2026.");
    expect(one).toBeTruthy();
  });

  test("what isn't known is said, never shown as zero", async () => {
    await campaign("spring", { currency: "EUR", budget: 5_000, plannedLeads: 5 });
    const report = await read("spring");
    expect(steps(report)).toEqual({ clicks: null, visits: null, form: null, people: null, talked: null, demo: null, deal: null, won: null });
    expect(report.plan.find((one) => one.id === "spend")).toMatchObject({ planned: null, say: "The budget is in EUR, so it can't be compared." });
    expect([report.deals, report.waiting, report.sizes]).toEqual([null, null, []]);
    await expect(readCampaignReport(ctx, "gone", true)).rejects.toMatchObject({ code: "not_found" });
  });
});
