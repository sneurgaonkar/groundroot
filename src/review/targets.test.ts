// One approved target, on every page that shows it: Numbers, two reports, the
// weekly review and the leadership summary.
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { API } from "../core/contract.ts";
import { deals, facts, leads, outputs, sources, user } from "../db/schema.ts";
import { makeBody } from "../leadership/draft.ts";
import { readMetric } from "../metrics/index.ts";
import { job as numbers } from "../modules/numbers/job.ts";
import { output as numbersPage } from "../modules/numbers/output.ts";
import { readReport, refreshReport } from "../reports/saved.ts";
import { makeDraft } from "./draft.ts";
import { loadReview } from "./store.ts";
import { makeCall } from "./test-calls.ts";
import { addSample, db, makeWeek, NOW, settings, startOf } from "./test-kit.ts";

const QUARTER = { from: "2027-01-01", to: "2027-03-31" };
const goal = (key: string, value: Record<string, string | number>) => db.insert(facts).values({ id: `own-${key}`, key, type: "target", statement: "About it.", valueJson: value, status: "approved" });
const clock = async () => ({ db, now: NOW, workspace: await settings() });
const WEEK = startOf(26);
/** What each page says about one number's goal. */
async function everywhere(id: string) {
  const ctx = await clock();
  const [page, funnel, pipeline, review, summary] = [
    numbersPage.parse(await numbers.read({ env, role: "reader", ...ctx })), (await readReport(ctx, "funnel")).report, (await readReport(ctx, "pipeline")).report, (await makeDraft(ctx, "run", WEEK, 1)).body, await makeBody(ctx, "2027-03", 1),
  ];
  return Object.fromEntries(Object.entries({ page, funnel, pipeline, review, summary }).map(([name, { targets }]) => [name, targets.filter((one) => one.id === id)]));
}
beforeEach(async () => {
  await addSample();
  await db.insert(user).values({ id: "person-owner", name: "Maya owner", email: "owner@quillmere.example", role: "owner" });
});

test("a changed target changes every page, and one for the quarter with three for its months is one goal everywhere", async () => {
  const goals = async (id = "qualified_leads") => Object.fromEntries(Object.entries(await everywhere(id)).map(([name, found]) => [name, found.map((one) => one.goal)]));
  for (const report of ["funnel", "pipeline"] as const) await refreshReport(await clock(), report);
  expect(await goals()).toEqual({ page: [45], funnel: [45], pipeline: [], review: [45], summary: [45] });
  await db.update(facts).set({ valueJson: { per_month: 60 } }).where(eq(facts.key, "target.qualified_leads"));
  expect(await goals()).toEqual({ page: [60], funnel: [60], pipeline: [], review: [60], summary: [60] });

  for (const [month, last, amount] of [["01", "31", 50], ["02", "28", 55], ["03", "31", 65]] as const) await goal(`target.qualified_leads_2027_${month}_01_to_2027_${month}_${last}`, { in_all: amount, from: `2027-${month}-01`, to: `2027-${month}-${last}` });
  await goal("target.qualified_leads_2027_01_01_to_2027_03_31", { in_all: 160, ...QUARTER });
  expect(await goals()).toEqual({ page: [160], funnel: [160], pipeline: [], review: [160], summary: [160] });

  await goal("target.won_revenue_quarter", { cents_per_quarter: 40_000_000 });
  const revenue = await everywhere("won_revenue");
  expect(Object.values(revenue).map((found) => found.length)).toEqual([1, 0, 1, 1, 1]);
  const { value } = await readMetric(await clock(), "won_revenue", { from: QUARTER.from, to: "2027-03-10" });
  for (const name of ["page", "pipeline"]) expect(revenue[name]![0]).toMatchObject({ value, period: QUARTER });
});

test("a review and a summary count up to their own last day, and keep what they said", async () => {
  await goal("target.leads_quarter", { per_quarter: 900 });
  const ctx = await clock(), { id, body } = await makeWeek(26);
  const ours = body.targets.find((one) => one.id === "leads")!;
  expect(ours.value).toBe((await readMetric(ctx, "leads", { from: QUARTER.from, to: body.week.to })).value);
  expect(ours.passed).toBeCloseTo(66 / 90, 2);
  const summary = await makeBody(ctx, "2027-03", 1);
  expect(summary.targets.find((one) => one.id === "leads")!.value).toBe((await readMetric(ctx, "leads", { from: QUARTER.from, to: summary.period.to })).value);

  expect((await makeCall("owner", API.approveReview, { id: id }, { rev: 0 })).status).toBe(200);
  await db.update(facts).set({ valueJson: { per_quarter: 1 } }).where(eq(facts.key, "target.leads_quarter"));
  expect((await loadReview(db, id))!.body.targets).toEqual(body.targets);
  // Whoever has the private link reads the same, and nothing in it leads into the app.
  const { body: link } = await makeCall("owner", API.shareReview, { id: id }, { showNames: false });
  const seen = await makeCall(null, API.sharedReview, {}, { token: (link.url as string).split("#")[1]! });
  expect(seen.body.targets).toEqual(body.targets);
});

test("a review from before there were targets still opens", async () => {
  const review = await makeWeek(26);
  const { targets: _, ...before } = review.body;
  await db.update(outputs).set({ bodyJson: before }).where(eq(outputs.id, review.id));
  expect((await loadReview(db, review.id))!.body.targets).toEqual([]);
});

test("a number of the sample next to a real tool has no goal in a review or a summary", async () => {
  await goal("target.won_revenue", { cents_per_month: 5_000_000 });
  await goal("target.leads", { per_month: 50 });
  const [one] = await db.select().from(leads).limit(1);
  await db.insert(sources).values({ id: "crm", kind: "hubspot", label: "HubSpot", route: "direct", status: "connected", lastOkAt: NOW, allowedActions: [] });
  await db.insert(leads).values({ ...one!, id: "real", sourceId: "crm", externalId: "real", companyId: null });
  const [deal] = await db.select().from(deals).limit(1);
  await db.insert(deals).values({ ...deal!, id: "real-deal", sourceId: "crm", externalId: "real-deal", companyId: null });
  await goal("target.sessions", { per_month: 9_000 });
  const visits = await everywhere("sessions");
  expect(visits.page).toMatchObject([{ goal: 9_000, sample: true }]);
  expect([visits.review, visits.summary]).toEqual([[], []]);
  expect((await everywhere("leads")).review).toMatchObject([{ goal: 50, sample: false }]);
});
