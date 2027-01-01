// Only for tests: one made-up company, told once and written down in the words of
// each CRM. So every connector can be held against the numbers that HubSpot gives.
import { asc, eq } from "drizzle-orm";
import { expect } from "vitest";
import { openConnector } from "../connectors/index.ts";
import { answerWith, json } from "../connectors/test-helpers.ts";
import type { ConnectionSettings, ToolKind } from "../connectors/types.ts";
import { dealEvents, deals, workspace } from "../db/schema.ts";
import { METRICS, readBridge, readMetric, readRows, readWeeks, type MetricId, type MetricsContext } from "../metrics/index.ts";
import { db, freshInstall } from "../ops/test-helpers.ts";
import { addSource, later, sync } from "./test-kit.ts";

export const addOurs = () => db.insert(workspace).values({ id: "workspace", name: "Harbor Lane", timeZone: "America/New_York", currency: "USD" });

export type Person = { n: number; name: string; email: string; came: string; source: string; /** The day sales took them over. */ taken?: string; company?: number };
export type Step = { at: string; stage: string; amount: number; close: string };
export type Deal = { n: number; name: string; company: number; owner: number; source: string; steps: Step[]; /** A later owner. */ moved?: { at: string; to: number } };
export const COMPANIES = [{ n: 1, name: "Brightwave Studio", domain: "brightwave.example", employees: 40 }, { n: 2, name: "Fernhill Clinic", domain: "fernhill.example", employees: 220 }];
export const OWNERS = [{ n: 1, first: "Maya", last: "Ferris" }, { n: 2, first: "Jonas", last: "Reed" }];
export const STAGES = [{ id: "Discovery", open: true, won: false }, { id: "Proposal", open: true, won: false }, { id: "Closed Won", open: false, won: true }, { id: "Closed Lost", open: false, won: false }];
export const SOURCES: Record<string, { hubspot: string; detail?: string }> = { "Organic search": { hubspot: "ORGANIC_SEARCH" }, "Paid search": { hubspot: "PAID_SEARCH" }, Referral: { hubspot: "REFERRALS" }, "Email marketing": { hubspot: "EMAIL_MARKETING" } };
export const PEOPLE: Person[] = [
  { n: 1, name: "Ada Birch", email: "ada@brightwave.example", came: "2026-12-15T15:00:00Z", source: "Paid search" }, { n: 2, name: "Ivo Lund", email: "ivo@brightwave.example", came: "2026-12-29T15:00:00Z", source: "Referral" },
  { n: 3, name: "Nela Moss", email: "nela@fernhill.example", came: "2026-12-30T02:00:00Z", source: "Organic search", taken: "2027-01-05", company: 2 }, { n: 4, name: "Otto Vale", email: "otto@fernhill.example", came: "2027-01-06T15:00:00Z", source: "Paid search", taken: "2027-01-07", company: 2 },
  { n: 5, name: "Rhea Sund", email: "rhea@brightwave.example", came: "2027-01-07T15:00:00Z", source: "Email marketing" }, { n: 6, name: "Tova Hale", email: "tova@brightwave.example", came: "2026-11-02T15:00:00Z", source: "Referral", taken: "2026-11-09", company: 1 },
];
export const DEALS: Deal[] = [
  { n: 1, name: "Brightwave, 40 seats", company: 1, owner: 1, source: "Paid search", steps: [{ at: "2026-11-10T15:00:00Z", stage: "Discovery", amount: 12000, close: "2026-12-20" }, { at: "2026-12-16T15:00:00Z", stage: "Proposal", amount: 15000.5, close: "2027-01-08" }, { at: "2027-01-08T15:00:00Z", stage: "Closed Won", amount: 15000.5, close: "2027-01-08" }] },
  { n: 2, name: "Fernhill, pilot", company: 2, owner: 1, source: "Organic search", moved: { at: "2026-12-10T15:00:00Z", to: 2 }, steps: [{ at: "2026-12-02T15:00:00Z", stage: "Discovery", amount: 8000, close: "2026-12-31" }, { at: "2026-12-28T15:00:00Z", stage: "Discovery", amount: 8000, close: "2027-02-15" }, { at: "2027-01-06T15:00:00Z", stage: "Proposal", amount: 9500, close: "2027-02-15" }] },
  { n: 3, name: "Fernhill, second site", company: 2, owner: 2, source: "Referral", steps: [{ at: "2026-12-22T15:00:00Z", stage: "Discovery", amount: 4000, close: "2027-01-07" }, { at: "2027-01-07T15:00:00Z", stage: "Closed Lost", amount: 4000, close: "2027-01-07" }] },
  { n: 4, name: "Brightwave, add-on", company: 1, owner: 2, source: "Email marketing", steps: [{ at: "2027-01-05T15:00:00Z", stage: "Discovery", amount: 2500, close: "2027-03-01" }] },
];
export const midnight = (day: string) => `${day}T05:00:00Z`;
export const ownerNow = (one: Deal) => one.moved?.to ?? one.owner;

/** `called`: another name for a stage, for a CRM that names the end of a deal itself. */
export function onHubspot(called: Record<string, string> = {}): void {
  const stageId = (id: string) => `s${STAGES.findIndex((one) => one.id === id)}`;
  const sourceOfIt = (source: string) => ({ hs_analytics_source: SOURCES[source]!.hubspot });
  const all: Record<string, object[]> = {
    companies: COMPANIES.map(({ n, name, domain, employees }) => ({ id: String(n), properties: { name, domain, numberofemployees: String(employees), industry: "Services" } })),
    contacts: PEOPLE.map(({ n, name, email, came, source, taken, company }) => ({ id: String(n), properties: { firstname: name.split(" ")[0], lastname: name.split(" ")[1], email, createdate: came, associatedcompanyid: company ? String(company) : null, hs_v2_date_entered_salesqualifiedlead: taken ? midnight(taken) : null, ...sourceOfIt(source) } })),
    deals: DEALS.map((one) => {
      const last = one.steps.at(-1)!, stage = STAGES.find(({ id }) => id === last.stage)!;
      const through = (make: (step: Step) => string) => one.steps.map((step) => ({ value: make(step), timestamp: step.at }));
      return {
        id: String(one.n), associations: { companies: { results: [{ id: String(one.company), type: "deal_to_company" }] } },
        properties: { dealname: one.name, dealstage: stageId(last.stage), pipeline: "default", hubspot_owner_id: String(ownerNow(one)), amount: String(last.amount), deal_currency_code: "USD", createdate: one.steps[0]!.at, closedate: midnight(last.close), hs_is_closed: String(!stage.open), hs_is_closed_won: String(stage.won), ...sourceOfIt(one.source) },
        propertiesWithHistory: { dealstage: through(({ stage: at }) => stageId(at)), amount: through(({ amount }) => String(amount)), closedate: through(({ close }) => midnight(close)), hubspot_owner_id: [{ value: String(one.owner), timestamp: one.steps[0]!.at }, ...(one.moved ? [{ value: String(one.moved.to), timestamp: one.moved.at }] : [])] },
      };
    }),
  };
  answerWith(({ path, url }) => {
    if (path.startsWith("/crm/pipelines/")) return json({ results: [{ id: "default", label: "Opportunities", displayOrder: 0, stages: STAGES.map(({ id, open, won }, i) => ({ id: stageId(id), label: called[id] ?? id, displayOrder: i, metadata: { isClosed: String(!open), probability: won ? "1.0" : open ? "0.4" : "0.0" } })) }] });
    if (path.startsWith("/crm/owners/")) return json({ results: url.searchParams.get("archived") === "true" ? [] : OWNERS.map(({ n, first, last }) => ({ id: String(n), firstName: first, lastName: last, email: `${first.toLowerCase()}@harborlane.example` })) });
    if (path.startsWith("/marketing/")) return json({ results: [] });
    return json({ results: all[path.split("/").at(-1)!] });
  });
}

/** Everything on the Numbers page that comes from a CRM, without the name of the tool. */
export async function numbers() {
  const ctx: MetricsContext = { db, workspace: (await db.select().from(workspace))[0]!, now: later(0) };
  const ids: MetricId[] = ["leads", "qualified_leads", "deals_created", "deals_created_value", "open_pipeline", "pushed_deals", "pushed_value", "won_revenue", "win_rate"];
  const periods = [{ from: "2027-01-04", to: "2027-01-10" }, { from: "2026-12-28", to: "2027-01-03" }, { from: "2026-11-01", to: "2026-12-31" }, { from: "2027-01-01", to: "2027-01-11" }];
  const found: Record<string, unknown> = {};
  for (const id of ids) {
    expect(METRICS).toContain(id);
    found[`${id} by week`] = (await readWeeks(ctx, id, 10)).map(({ value, weekStart }) => [weekStart, value]);
    for (const period of periods) {
      const { value, parts, currency, complete } = await readMetric(ctx, id, period);
      found[`${id} ${period.from}`] = { value, parts, currency, complete };
      if (id !== "win_rate") { const { rows } = await readRows(ctx, id, period); found[`${id} rows ${period.from}`] = rows.map((row) => JSON.parse(JSON.stringify(row, (key, value: unknown) => (key === "id" || key === "link" ? undefined : value))) as object)
        // Rows of equal size come in the order of their IDs, which are made at random.
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))); }
    }
  }
  for (const period of periods) { const { parts, notes: _notes, ...bridge } = await readBridge(ctx, period) as unknown as Record<string, unknown>; found[`bridge ${period.from}`] = { parts, ...bridge }; }
  return found;
}
export const steps = async () => (await db.select({ deal: deals.name, field: dealEvents.field, from: dealEvents.oldValue, to: dealEvents.newValue, at: dealEvents.happenedAt, origin: dealEvents.origin }).from(dealEvents).innerJoin(deals, eq(deals.id, dealEvents.dealId)).orderBy(asc(deals.name), asc(dealEvents.happenedAt), asc(dealEvents.field)));

/** Reads the company through HubSpot and then through another CRM, each step twice, and expects the same numbers and the same history. */
export async function sameAsHubspot(kind: ToolKind, settings: ConnectionSettings, answer: () => void, called?: Record<string, string>): Promise<void> {
  onHubspot(called);
  await addSource("s1", { kind: "hubspot" }, { key: "pat-na1-made-up" });
  expect(await sync({ open: openConnector } as never)).toMatchObject({ status: "ok" });
  const [hubspot, itsSteps] = [await numbers(), await steps()];
  // Not the same because both are empty.
  expect(hubspot["leads 2026-11-01"]).toMatchObject({ value: 4, complete: true });
  expect(hubspot["qualified_leads 2027-01-04"]).toMatchObject({ value: 2 });
  expect(hubspot["won_revenue 2027-01-04"]).toMatchObject({ value: 1_500_050 });
  expect(hubspot["open_pipeline 2027-01-04"]).toMatchObject({ value: 1_200_000 });
  expect(hubspot["pushed_deals 2026-12-28"]).toMatchObject({ value: 1 });

  await freshInstall();
  await addOurs();
  answer();
  await addSource("s1", { kind }, settings);
  expect(await sync({ open: openConnector } as never, { twice: true })).toMatchObject({ status: "ok" });
  expect(await numbers()).toEqual(hubspot);
  expect(await steps()).toEqual(itsSteps);
}
