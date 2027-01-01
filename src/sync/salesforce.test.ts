// Salesforce from end to end: the real connector, sync and numbers, with only the tool itself made up.
import { env } from "cloudflare:workers";
import { asc, eq, like } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { openConnector } from "../connectors/index.ts";
import { uploadRoutes } from "../connectors/csv/routes.ts";
import { openSettings, sealSettings } from "../connectors/settings.ts";
import { connectionRoutes } from "../connectors/routes.ts";
import { longId } from "../connectors/salesforce/ids.ts";
import { CLIENT_ID, HOST, onSalesforce, questions, SECRET, settings, sfId, short, type Options, type Records } from "../connectors/salesforce/test-fake.ts";
import { answerWith, json } from "../connectors/test-helpers.ts";
import { activities, companies, dealEvents, deals, leads, people, sources, syncCursors, user, workspace } from "../db/schema.ts";
import { METRICS, readBridge, readFollowups, readMetric, readRows, readWeeks, type MetricId, type MetricsContext } from "../metrics/index.ts";
import { as, db, freshInstall, request } from "../ops/test-helpers.ts";
import { addPrints, recordPrint } from "../your-data/forgotten.ts";
import { addSource, count, later, noted, sourceOf, sync, TUESDAY } from "./test-kit.ts";
import { runSync, type Steps } from "./run.ts";

const ZONE = "America/New_York";
const addOurs = () => db.insert(workspace).values({ id: "workspace", name: "Harbor Lane", timeZone: ZONE, currency: "USD" });
beforeEach(async () => { await addOurs(); });
afterEach(() => void vi.restoreAllMocks());

// --- One made-up company, told once and written down in the words of both tools ---
type Person = { n: number; name: string; email: string; came: string; source: string; /** The day sales took them over. */ taken?: string; company?: number };
type Step = { at: string; stage: string; amount: number; close: string };
type Deal = { n: number; name: string; company: number; owner: number; source: string; steps: Step[]; /** A later owner. */ moved?: { at: string; to: number } };
const COMPANIES = [{ n: 1, name: "Brightwave Studio", domain: "brightwave.example", employees: 40 }, { n: 2, name: "Fernhill Clinic", domain: "fernhill.example", employees: 220 }];
const OWNERS = [{ n: 1, first: "Maya", last: "Ferris" }, { n: 2, first: "Jonas", last: "Reed" }];
const STAGES = [{ id: "Discovery", open: true, won: false }, { id: "Proposal", open: true, won: false }, { id: "Closed Won", open: false, won: true }, { id: "Closed Lost", open: false, won: false }];
const SOURCES: Record<string, { hubspot: string; detail?: string }> = { "Organic search": { hubspot: "ORGANIC_SEARCH" }, "Paid search": { hubspot: "PAID_SEARCH" }, Referral: { hubspot: "REFERRALS" }, "Email marketing": { hubspot: "EMAIL_MARKETING" } };
const PEOPLE: Person[] = [
  { n: 1, name: "Ada Birch", email: "ada@brightwave.example", came: "2026-12-15T15:00:00Z", source: "Paid search" }, { n: 2, name: "Ivo Lund", email: "ivo@brightwave.example", came: "2026-12-29T15:00:00Z", source: "Referral" },
  { n: 3, name: "Nela Moss", email: "nela@fernhill.example", came: "2026-12-30T02:00:00Z", source: "Organic search", taken: "2027-01-05", company: 2 }, { n: 4, name: "Otto Vale", email: "otto@fernhill.example", came: "2027-01-06T15:00:00Z", source: "Paid search", taken: "2027-01-07", company: 2 },
  { n: 5, name: "Rhea Sund", email: "rhea@brightwave.example", came: "2027-01-07T15:00:00Z", source: "Email marketing" }, { n: 6, name: "Tova Hale", email: "tova@brightwave.example", came: "2026-11-02T15:00:00Z", source: "Referral", taken: "2026-11-09", company: 1 },
];
const DEALS: Deal[] = [
  { n: 1, name: "Brightwave, 40 seats", company: 1, owner: 1, source: "Paid search", steps: [{ at: "2026-11-10T15:00:00Z", stage: "Discovery", amount: 12000, close: "2026-12-20" }, { at: "2026-12-16T15:00:00Z", stage: "Proposal", amount: 15000.5, close: "2027-01-08" }, { at: "2027-01-08T15:00:00Z", stage: "Closed Won", amount: 15000.5, close: "2027-01-08" }] },
  { n: 2, name: "Fernhill, pilot", company: 2, owner: 1, source: "Organic search", moved: { at: "2026-12-10T15:00:00Z", to: 2 }, steps: [{ at: "2026-12-02T15:00:00Z", stage: "Discovery", amount: 8000, close: "2026-12-31" }, { at: "2026-12-28T15:00:00Z", stage: "Discovery", amount: 8000, close: "2027-02-15" }, { at: "2027-01-06T15:00:00Z", stage: "Proposal", amount: 9500, close: "2027-02-15" }] },
  { n: 3, name: "Fernhill, second site", company: 2, owner: 2, source: "Referral", steps: [{ at: "2026-12-22T15:00:00Z", stage: "Discovery", amount: 4000, close: "2027-01-07" }, { at: "2027-01-07T15:00:00Z", stage: "Closed Lost", amount: 4000, close: "2027-01-07" }] },
  { n: 4, name: "Brightwave, add-on", company: 1, owner: 2, source: "Email marketing", steps: [{ at: "2027-01-05T15:00:00Z", stage: "Discovery", amount: 2500, close: "2027-03-01" }] },
];
const midnight = (day: string) => `${day}T05:00:00Z`;
const ownerNow = (one: Deal) => one.moved?.to ?? one.owner;

const inSalesforce = (): Records => ({
  Account: COMPANIES.map(({ n, name, domain, employees }) => ({ Id: sfId("001", n), Name: name, Website: `https://www.${domain}/`, NumberOfEmployees: employees, Industry: "Services" })),
  User: OWNERS.map(({ n, first, last }) => ({ Id: sfId("005", n), Name: `${first} ${last}`, Email: `${first.toLowerCase()}@harborlane.example`, IsActive: true })),
  OpportunityStage: STAGES.map(({ id, open, won }, i) => ({ Id: sfId("01J", i), ApiName: id, MasterLabel: id, SortOrder: i, IsActive: true, IsClosed: !open, IsWon: won })),
  // Sales took over some leads, which Salesforce then keeps twice: as the old lead and as a new contact, made that day.
  Lead: PEOPLE.map(({ n, name, email, came, source, taken }) => ({ Id: sfId("00Q", n), Name: name, Email: email, LeadSource: source, CreatedDate: came, IsConverted: taken !== undefined, ConvertedDate: taken ?? null, ConvertedContactId: taken ? sfId("003", n) : null })),
  Contact: PEOPLE.filter(({ taken }) => taken).map(({ n, name, email, source, taken, company }) => ({ Id: sfId("003", n), Name: name, Email: email, LeadSource: source, CreatedDate: `${taken}T18:00:00Z`, AccountId: sfId("001", company!) })),
  Opportunity: DEALS.map((one) => { const last = one.steps.at(-1)!, stage = STAGES.find(({ id }) => id === last.stage)!; return { Id: sfId("006", one.n), Name: one.name, StageName: last.stage, Amount: last.amount, CloseDate: last.close, AccountId: sfId("001", one.company), OwnerId: sfId("005", ownerNow(one)), LeadSource: one.source, CreatedDate: one.steps[0]!.at, IsClosed: !stage.open, IsWon: stage.won }; }),
  OpportunityHistory: DEALS.flatMap((one) => one.steps.map((step, i) => ({ Id: sfId("008", one.n * 10 + i), OpportunityId: sfId("006", one.n), StageName: step.stage, Amount: step.amount, CloseDate: step.close, CreatedDate: step.at }))),
  OpportunityFieldHistory: DEALS.flatMap(({ n, owner, moved }) => (moved ? [{ Id: sfId("017", n), OpportunityId: sfId("006", n), Field: "Owner", OldValue: sfId("005", owner), NewValue: sfId("005", moved.to), CreatedDate: moved.at }] : [])),
});

function onHubspot(): void {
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
    if (path.startsWith("/crm/pipelines/")) return json({ results: [{ id: "default", label: "Opportunities", displayOrder: 0, stages: STAGES.map(({ id, open, won }, i) => ({ id: stageId(id), label: id, displayOrder: i, metadata: { isClosed: String(!open), probability: won ? "1.0" : open ? "0.4" : "0.0" } })) }] });
    if (path.startsWith("/crm/owners/")) return json({ results: url.searchParams.get("archived") === "true" ? [] : OWNERS.map(({ n, first, last }) => ({ id: String(n), firstName: first, lastName: last, email: `${first.toLowerCase()}@harborlane.example` })) });
    if (path.startsWith("/marketing/")) return json({ results: [] });
    return json({ results: all[path.split("/").at(-1)!] });
  });
}

/** Everything on the Numbers page that comes from a CRM, without the name of the tool. */
async function numbers() {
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
const steps = async () => (await db.select({ deal: deals.name, field: dealEvents.field, from: dealEvents.oldValue, to: dealEvents.newValue, at: dealEvents.happenedAt, origin: dealEvents.origin }).from(dealEvents).innerJoin(deals, eq(deals.id, dealEvents.dealId)).orderBy(asc(deals.name), asc(dealEvents.happenedAt), asc(dealEvents.field)));

test("the same company gives the same numbers through HubSpot and through Salesforce", async () => {
  onHubspot();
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
  onSalesforce(inSalesforce(), { most: 3 });
  await addSource("s1", { kind: "salesforce" }, settings);
  expect(await sync({ open: openConnector } as never, { twice: true })).toMatchObject({ status: "ok" });
  expect(await numbers()).toEqual(hubspot);
  expect(await steps()).toEqual(itsSteps);
});

// --- From a file to the connection ---
const routes = [...connectionRoutes, ...uploadRoutes];
const plainSteps: Steps = { run: async (_name, work) => JSON.parse(JSON.stringify((await work()) ?? null)), sleep: async () => {} };
const workflow = noted();
async function send(method: string, path: string, body?: BodyInit, type = "application/json") {
  const response = await request(method, path, "owner", { ...(body && { body, headers: { "content-type": type } }) }, workflow.env, routes);
  return (await response.json()) as any;
}
const syncNow = (now = TUESDAY) => runSync(env, workflow.started.at(-1)!, plainSteps, openConnector, () => now);
const FILES = {
  companies: (id: (n: number) => string) => ["Account ID,Account Name,Website", ...COMPANIES.map(({ n, name, domain }) => `${id(n)},${name},${domain}`)],
  deals: (id: (n: number) => string, companyId: (n: number) => string) => ["Opportunity ID,Opportunity Name,Account ID,Opportunity Owner,Stage,Amount,Created Date,Close Date,Closed,Won", ...DEALS.slice(0, 3).map((one) => { const at = one.steps[0]!; return `${id(one.n)},"${one.name}",${companyId(one.company)},${OWNERS[one.owner - 1]!.first} ${OWNERS[one.owner - 1]!.last},${at.stage},${at.amount},${at.at.slice(0, 10)},${at.close},false,false`; })],
  contacts: (id: (n: number) => string) => ["Lead ID,Full Name,Email,Created Date,Lead Source,Qualified Date,Campaign", ...PEOPLE.map(({ n, name, email, came, source }) => `${id(n)},${name},${email},${came.slice(0, 10)},${source},${n === 1 ? "2026-12-18" : ""},${n === 1 ? "Winter offer" : ""}`)],
};
const MATCH = {
  companies: { externalId: "Account ID", name: "Account Name", domain: "Website" },
  deals: { externalId: "Opportunity ID", name: "Opportunity Name", companyExternalId: "Account ID", ownerRef: "Opportunity Owner", stage: "Stage", amount: "Amount", createdAt: "Created Date", closeDate: "Close Date", isClosed: "Closed", isWon: "Won" },
  contacts: { externalId: "Lead ID", name: "Full Name", email: "Email", createdAt: "Created Date", source: "Lead Source", qualifiedAt: "Qualified Date", campaign: "Campaign" },
};
async function upload(kind: "salesforce" | "other_crm", object: keyof typeof FILES, lines: string[], now = TUESDAY): Promise<string> {
  const { id } = await send("POST", "/api/connections", JSON.stringify({ kind, route: "csv" }));
  const { fileId } = await send("POST", `/api/connections/${id}/files?object=${object}`, `${lines.join("\n")}\n`, "text/csv");
  expect(await send("POST", `/api/connections/${id}/imports`, JSON.stringify({ fileId, object, match: MATCH[object] }))).toEqual({ next: "syncing", id });
  expect((await syncNow(now)).status).toBe("ok");
  return id as string;
}
const connect = (more: object = {}) => send("POST", "/api/connections", JSON.stringify({ kind: "salesforce", route: "direct", address: `https://${HOST}/lightning/page/home`, clientId: CLIENT_ID, key: SECRET, ...more }));

describe("from a file to the connection", () => {
  beforeEach(async () => { await db.insert(user).values({ id: as("owner")!.id, name: "Maya", email: "maya@harborlane.example", role: "owner" }); });
  const long = (start: string) => (n: number) => sfId(start, n), brief = (start: string) => (n: number) => short(start, n);

  test.each([
    ["Another CRM, with the long form of each ID", "other_crm", long], ["Another CRM, with the short form", "other_crm", brief], ["Salesforce itself", "salesforce", long],
  ] as const)("files under %s: the same records go on, with all they had", async (_name, kind, form) => {
    onSalesforce(inSalesforce());
    const id = await upload(kind, "companies", FILES.companies(form("001")));
    await upload(kind, "contacts", FILES.contacts(form("00Q")));
    await upload(kind, "deals", FILES.deals(form("006"), form("001")));
    // A second file, three weeks later: one deal has another owner.
    await upload(kind, "deals", FILES.deals(form("006"), form("001")).map((line) => line.replace("Jonas Reed", "Nils Berg")), later(-1));
    const before = { deals: await db.select().from(deals), companies: await db.select().from(companies), leads: await db.select().from(leads) };
    expect(await count("deal_events", "field = 'owner' AND new_value = 'Nils Berg'")).toBe(1);

    expect(await connect()).toEqual({ next: "syncing", id });
    expect(await db.select().from(sources)).toMatchObject([{ id, kind: "salesforce", route: "direct", label: "Salesforce", status: "connected" }]);
    expect((await syncNow()).status).toBe("ok");

    // The same rows, and not new ones next to them.
    const after = { deals: await db.select().from(deals), companies: await db.select().from(companies), leads: await db.select().from(leads), people: await db.select().from(people) };
    for (const one of before.deals) expect(after.deals.find((row) => row.id === one.id)).toMatchObject({ externalId: one.externalId.slice(0, 15), deletedAt: null });
    for (const one of before.companies) expect(after.companies.map((row) => row.id)).toContain(one.id);
    expect([after.deals.length, after.companies.length, after.leads.length, after.people.length]).toEqual([DEALS.length, COMPANIES.length, PEOPLE.length, PEOPLE.length]);
    // What only the file knew stays, for someone whom Salesforce says nothing about.
    expect(after.leads.find((one) => one.externalId === short("00Q", 1))).toMatchObject({ campaign: "Winter offer", qualifiedOn: new Date("2026-12-18T05:00:00Z") });
    // The guesses gave way to Salesforce's own history. The owner it doesn't know about stays.
    const ofThird = (await steps()).filter((one) => one.deal === "Fernhill, second site");
    expect(ofThird.filter(({ field }) => field === "stage").map(({ from, to }) => [from, to])).toEqual([[null, "Discovery"], ["Discovery", "Closed Lost"]]);
    expect(ofThird.filter(({ field }) => field === "owner").map(({ from, to }) => [from, to])).toEqual([[null, "Jonas Reed"], ["Jonas Reed", "Nils Berg"]]);
    const ofSecond = (await steps()).filter((one) => one.deal === "Fernhill, pilot" && one.field === "owner");
    expect(ofSecond.map(({ from, to, at }) => [from, to, at.toISOString().slice(0, 10)])).toEqual([[null, "Maya Ferris", "2026-12-02"], ["Maya Ferris", "Jonas Reed", "2026-12-10"]]);
    expect(await count("deal_events", "length(substr(external_id, 1, instr(external_id, '|') - 1)) <> 15")).toBe(0);

    const events = await count("deal_events");
    await sync({ open: openConnector } as never, { id, now: later(1) });
    expect(await count("deal_events")).toBe(events);
  });

  test("a Google Sheet under Another CRM moves over too, and isn't read any more", async () => {
    onSalesforce(inSalesforce());
    const id = await upload("other_crm", "companies", FILES.companies(long("001")));
    await upload("other_crm", "deals", FILES.deals(long("006"), long("001")));
    // As it stands once a sheet took the place of the file.
    await db.update(sources).set({ route: "direct", secretEncrypted: await sealSettings(env, id, { key: "a Google key", sheet: { id: "1MadeUpSheetForTests0001", name: "Deals", tab: "Deals", object: "deals", match: MATCH.deals, fixed: {} } }) });
    await db.update(syncCursors).set({ position: "direct" }).where(like(syncCursors.object, "%:route"));
    const before = (await db.select().from(deals)).map((one) => one.id).sort();
    expect(await connect()).toEqual({ next: "syncing", id });
    const [row] = await db.select().from(sources), settings = await openSettings(env, row!);
    expect([row!.kind, row!.route, settings.sheet, settings.key?.includes(SECRET)]).toEqual(["salesforce", "direct", undefined, true]);
    expect((await syncNow()).status).toBe("ok");
    expect((await db.select().from(deals)).map((one) => one.id)).toEqual(expect.arrayContaining(before));
    expect((await steps()).filter((one) => one.deal === "Fernhill, second site" && one.field === "owner")).toHaveLength(1);
  });

  test("two files that name a person in both forms still count one person", async () => {
    onSalesforce(inSalesforce());
    const contacts = FILES.contacts(long("00Q"));
    const id = await upload("other_crm", "contacts", [...contacts, ...FILES.contacts(brief("00Q")).slice(1)]);
    expect(await count("leads")).toBe(2 * PEOPLE.length);
    expect(await connect()).toEqual({ next: "syncing", id });
    expect(await count("leads")).toBe(PEOPLE.length);
    await syncNow();
    expect([await count("leads"), await count("people")]).toEqual([PEOPLE.length, PEOPLE.length]);
  });

  test("files that aren't all from this Salesforce stay where they are", async () => {
    const other = { ...inSalesforce(), Account: [], Contact: [], Lead: [], Opportunity: [] };
    const sent = onSalesforce(other);
    const id = await upload("other_crm", "companies", FILES.companies(long("001")));
    expect((await connect()).id).not.toBe(id);
    expect(questions(sent).some((one) => one.startsWith("SELECT Id FROM Account WHERE Id IN"))).toBe(true);
    expect((await db.select().from(sources).orderBy(sources.kind)).map(({ kind, route }) => [kind, route])).toEqual([["other_crm", "csv"], ["salesforce", "direct"]]);
  });

  test("and so do files with a record from another tool in them", async () => {
    onSalesforce(inSalesforce());
    const id = await upload("other_crm", "companies", [...FILES.companies(long("001")), "77,Third Company,third.example"]);
    expect((await connect()).id).not.toBe(id);
  });

  test("a wrong key or a missing permission changes nothing", async () => {
    const id = await upload("other_crm", "companies", FILES.companies(long("001")));
    const before = await sourceOf(id);
    onSalesforce(inSalesforce(), { hidden: ["Lead.ConvertedDate"] });
    expect((await connect()).error).toMatchObject({ code: "salesforce_hides_lead_converteddate" });
    expect((await connect({ key: "WRONG".repeat(6) })).error).toMatchObject({ code: "salesforce_key_wrong" });
    expect((await connect({ address: "https://evil.example" })).error).toMatchObject({ code: "salesforce_address" });
    expect((await connect({ clientId: undefined })).error).toMatchObject({ code: "salesforce_key_form" });
    expect(await db.select().from(sources)).toEqual([before]);
  });

  test("someone who was forgotten under the file doesn't come back, in any form of their ID", async () => {
    for (const [i, print] of [["other_crm", "contacts", longId(short("00Q", 1))], ["other_crm", "contacts", short("00Q", 3)], ["salesforce", "contacts", short("00Q", 4)]].entries()) {
      await env.DB.batch(addPrints(env.DB, [await recordPrint(env.ENCRYPTION_SECRET, print[0]!, "contacts", print[2]!)]));
      expect(await count("forgotten")).toBe(i + 1);
    }
    await env.DB.batch(addPrints(env.DB, [await recordPrint(env.ENCRYPTION_SECRET, "other_crm", "companies", longId(short("001", 1)))]));
    onSalesforce({ ...inSalesforce(), Task: [{ Id: sfId("00T", 1), TaskSubtype: "Call", Subject: "Ada Birch", CompletedDateTime: "2027-01-05T15:00:00Z", CreatedDate: "2027-01-05T15:00:00Z", WhoId: sfId("00Q", 1), OwnerId: sfId("005", 1) }] });
    await addSource("s1", { kind: "salesforce", activityKinds: ["call"] }, settings);
    expect((await sync({ open: openConnector } as never)).status).toBe("ok");
    // Ada as a lead, Nela and Otto as contacts that were leads before.
    expect((await db.select().from(people)).map(({ name }) => name).sort()).toEqual(["Ivo Lund", "Rhea Sund", "Tova Hale"]);
    expect(await count("leads")).toBe(3);
    expect(await db.select().from(activities)).toEqual([]);
    expect((await db.select().from(companies)).map(({ name }) => name).sort()).toEqual(["Fernhill Clinic", "Name removed"]);
  });
});

describe("day after day", () => {
  const start = async (records: Records, options?: Options) => { onSalesforce(records, options); await addSource("s1", { kind: "salesforce", activityKinds: ["call"] }, settings); };
  const again = (days: number) => sync({ open: openConnector } as never, { now: later(days) });
  const ownersOf = async (name: string) => (await steps()).filter((one) => one.deal === name && one.field === "owner").map(({ from, to }) => [from, to]);

  test("a lead that sales takes over becomes the contact, with the same calls and counted once", async () => {
    const call = { Id: sfId("00T", 1), TaskSubtype: "Call", Subject: "First call", CompletedDateTime: "2027-01-05T15:00:00Z", CreatedDate: "2027-01-05T15:00:00Z", WhoId: sfId("00Q", 5), OwnerId: sfId("005", 1) };
    const before: Records = { ...inSalesforce(), Task: [call] };
    await start(before);
    expect((await again(0)).status).toBe("ok");
    const [one] = await db.select().from(activities);
    expect(one!.personId).toBe((await db.select().from(people).where(eq(people.externalId, short("00Q", 5))))[0]!.id);
    onSalesforce({ ...before, Lead: before.Lead!.map((lead) => (lead.Id === sfId("00Q", 5) ? { ...lead, IsConverted: true, ConvertedDate: "2027-01-12", ConvertedContactId: sfId("003", 5) } : lead)), Contact: [...before.Contact!, { Id: sfId("003", 5), Name: "Rhea Sund", Email: "rhea@brightwave.example", CreatedDate: "2027-01-12T18:00:00Z", AccountId: sfId("001", 1), LeadSource: null }] });
    expect((await again(1)).status).toBe("ok");
    // Nobody changed the call, so Salesforce doesn't send it again.
    expect((await db.select().from(activities)).map(({ id, personId }) => [id, personId])).toEqual([[one!.id, (await db.select().from(people).where(eq(people.externalId, short("003", 5))))[0]!.id]]);
    expect([await count("leads"), await count("people")]).toEqual([PEOPLE.length, PEOPLE.length]);
    expect(await db.select().from(leads).where(eq(leads.externalId, short("003", 5)))).toMatchObject([{ createdOn: new Date("2027-01-07T15:00:00Z"), qualifiedOn: new Date("2027-01-12T05:00:00Z"), source: "Email" }]);
  });

  test("a new lead is here by day, waits for a first answer in Follow-ups, and leaves that list once someone called", async () => {
    const night = inSalesforce();
    onSalesforce(night);
    await addSource("s1", { kind: "salesforce", activityKinds: ["email", "call", "meeting"] }, settings);
    expect((await again(0)).status).toBe("ok");
    const byDay = (minutes: number) => sync({ open: openConnector } as never, { now: later(0, minutes), only: "activity" });
    const waiting = async (minutes: number) => { const { knowledge, items } = await readFollowups({ env, db, now: later(0, minutes), workspace: (await db.select().from(workspace))[0]! } as MetricsContext); expect([knowledge.state, knowledge.tools, knowledge.silent]).toEqual(["ok", ["Salesforce"], ["Salesforce"]]); return items.filter((one) => one.kind === "lead").map((one) => one.person); };
    const rest = await waiting(0);
    expect(rest).not.toContain("Ulla Brandt");
    // One is new. Another came as a contact, whom Salesforce never had as a lead. And one who was here already has another name now.
    const day: Records = { ...night, Lead: [...night.Lead!.map((one) => (one.Id === sfId("00Q", 1) ? { ...one, Name: "Ada Changed" } : one)), { Id: sfId("00Q", 21), Name: "Ulla Brandt", Email: "ulla@pinecrest.example", LeadSource: "Referral", CreatedDate: later(0, 100).toISOString(), IsConverted: false, ConvertedDate: null, ConvertedContactId: null }], Contact: [...night.Contact!, { Id: sfId("003", 22), Name: "Vito Lang", Email: "vito@fernhill.example", LeadSource: null, CreatedDate: later(0, 110).toISOString(), AccountId: sfId("001", 2) }] };
    const sent = onSalesforce(day);
    expect((await byDay(900)).status).toBe("ok");
    const asked = questions(sent).filter((one) => /^SELECT Id, Name, Email.* FROM (Lead|Contact) /.test(one));
    expect(asked.map((one) => one.split(" WHERE ")[1])).toEqual(["IsConverted = false AND CreatedDate >= 2027-01-12T07:00:00Z ORDER BY Id LIMIT 200", "CreatedDate >= 2027-01-12T07:00:00Z ORDER BY Id LIMIT 200"]);
    expect((await db.select().from(people)).map(({ name }) => name)).toEqual(expect.arrayContaining(["Ada Birch", "Ulla Brandt", "Vito Lang"]));
    expect([await count("leads"), await count("people")]).toEqual([PEOPLE.length + 2, PEOPLE.length + 2]);
    expect((await waiting(900)).filter((one) => !rest.includes(one)).sort()).toEqual(["Ulla Brandt", "Vito Lang"]);
    onSalesforce({ ...day, Task: [{ Id: sfId("00T", 9), TaskSubtype: "Call", Subject: "First call", SystemModstamp: later(0, 905).toISOString(), CompletedDateTime: later(0, 905).toISOString(), CreatedDate: later(0, 905).toISOString(), WhoId: sfId("00Q", 21), OwnerId: sfId("005", 1) }] });
    expect((await byDay(1000)).status).toBe("ok");
    expect(await waiting(1000)).toEqual(expect.not.arrayContaining(["Ulla Brandt"]));
  });

  test("where owners aren't tracked, a new owner shows from the next sync on, and a new name isn't one", async () => {
    const records = inSalesforce(), untracked = { closed: ["OpportunityFieldHistory"] };
    await start(records, untracked);
    await again(0);
    expect(await ownersOf("Brightwave, add-on")).toEqual([[null, "Jonas Reed"]]);
    onSalesforce({ ...records, User: records.User!.map((one) => (one.Id === sfId("005", 2) ? { ...one, Name: "Jonas Reed-Lund" } : one)), Opportunity: records.Opportunity!.map((one) => (one.Id === sfId("006", 1) ? { ...one, OwnerId: sfId("005", 2) } : one)) }, untracked);
    await again(1);
    await again(2);
    expect(await ownersOf("Brightwave, add-on")).toEqual([[null, "Jonas Reed"]]);
    expect(await ownersOf("Brightwave, 40 seats")).toEqual([[null, "Maya Ferris"], ["Maya Ferris", "Jonas Reed-Lund"]]);
    // Nobody may see the names any more: what we knew stays.
    onSalesforce(records, { closed: ["OpportunityFieldHistory", "User"] });
    expect((await again(3)).status).toBe("ok");
    expect((await sourceOf()).missingRights).toEqual(["owners"]);
    expect((await db.select().from(deals)).every((one) => one.ownerRef !== null)).toBe(true);
  });

  test("a deal that was deleted is marked as gone, and keeps its history", async () => {
    const records = inSalesforce();
    await start(records);
    await again(0);
    onSalesforce({ ...records, Opportunity: records.Opportunity!.filter((one) => one.Id !== sfId("006", 4)) });
    await again(1);
    expect(await db.select().from(deals).where(eq(deals.externalId, short("006", 4)))).toMatchObject([{ deletedAt: expect.any(Date) }]);
    expect((await steps()).filter((one) => one.deal === "Brightwave, add-on").map(({ field }) => field)).toContain("deleted");
  });

  test("a permission that is taken away stops the sync with its name, and nothing is removed", async () => {
    await start(inSalesforce());
    await again(0);
    onSalesforce(inSalesforce(), { hidden: ["Opportunity.Amount"] });
    expect((await again(1)).status).not.toBe("ok");
    expect([await count("deals", "deleted_at IS NULL"), await count("people")]).toEqual([DEALS.length, PEOPLE.length]);
    expect((await db.query.syncRuns.findMany()).at(-1)!.errorPlain).toContain("Amount");
  });
});
