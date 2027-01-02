import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AppError } from "../../core/errors.ts";
import { openConnector, tidyKey } from "../index.ts";
import { connectorChecks, GOOD, PLANTED, type CrmObject, type Fault } from "../test-checks.ts";
import { addWorkspace, context, db, json, source, timeOut } from "../test-helpers.ts";
import type { Action, Page } from "../types.ts";
import type { Json } from "../../db/schema.ts";
import { MAIN_OBJECTS, NEEDED, noField, noObject } from "./fields.ts";
import { longId, shortId } from "./ids.ts";
import { salesforceConnector } from "./read.ts";
import { CLIENT_ID, HOST, onSalesforce, questions, refusal, SECRET, settings, sfId, short, type Options, type Records } from "./test-fake.ts";

beforeEach(() => addWorkspace());
afterEach(() => void vi.restoreAllMocks());

const NOW = () => new Date("2027-01-12T08:00:00Z");
const AT = "2026-12-01T15:00:00.000+0000";
const open = async () => openConnector(context, await source("salesforce", "direct", settings));
/** Every page, as a sync reads them, with a new connector for each. */
async function readAll(action: Action, params: object = {}): Promise<Page<any>> {
  const all: Page<any> = { records: [], skipped: [], next: null };
  let position: string | null = null, pages = 0;
  do {
    const page: Page<any> = await salesforceConnector(db, settings, NOW).read(action, { position, ...params } as never) as Page<any>;
    all.records.push(...page.records);
    all.skipped.push(...page.skipped);
    position = page.next;
    if (++pages > 20) throw new Error("no end");
  } while (position);
  return all;
}
const codeOf = (work: Promise<unknown>) => work.then(() => null, (error: { code?: string; name: string }) => error.code ?? error.name);
const lead = (n: number, more: object = {}) => ({ Id: sfId("00Q", n), Name: `Lead ${n}`, Email: `Lead${n}@Brightwave.example`, LeadSource: "Web", CreatedDate: AT, ...more });
const person = (n: number, more: object = {}) => ({ Id: sfId("003", n), Name: `Person ${n}`, Email: `person${n}@brightwave.example`, AccountId: sfId("001", 1), LeadSource: null, CreatedDate: AT, ...more });
const deal = (n: number, more: object = {}) => ({ Id: sfId("006", n), Name: `Deal ${n}`, StageName: "Proposal", Amount: 1200.5, CloseDate: "2027-02-01", AccountId: sfId("001", 1), OwnerId: sfId("005", 1), LeadSource: null, CreatedDate: AT, IsClosed: false, IsWon: false, ...more });
const was = (n: number, of: number, StageName: string, Amount: number | null, CloseDate: string, CreatedDate: string) => ({ Id: sfId("008", n), OpportunityId: sfId("006", of), StageName, Amount, CloseDate, CreatedDate });

const FAULTS: Record<Fault, Options> = {
  slow_down: { instead: () => refusal("REQUEST_LIMIT_EXCEEDED", 403, "ConcurrentRequests (Concurrent API Requests) Limit exceeded.") }, time_out: { instead: timeOut },
  wrong_key: { token: () => json({ error: "invalid_client_id", error_description: "client identifier invalid" }, 400) }, no_permission: { closed: ["Contact", "Lead"] },
};
const many: Record<CrmObject, () => Records> = {
  companies: () => ({ Account: [...Array.from({ length: GOOD }, (_, i) => ({ Id: sfId("001", i + 1), Name: `Company ${i + 1}`, Website: "https://www.brightwave.example/home", NumberOfEmployees: 12, Industry: "Software" })), { Id: sfId("001", 9999), Name: [PLANTED] as never }] }),
  contacts: () => ({ Contact: [...Array.from({ length: GOOD - 50 }, (_, i) => person(i + 51)), person(9999, { Name: PLANTED, CreatedDate: "last week" })], Lead: Array.from({ length: 50 }, (_, i) => lead(i + 1)) }),
  deals: () => ({ Opportunity: [...Array.from({ length: GOOD }, (_, i) => deal(i + 1)), deal(9999, { Name: PLANTED, CreatedDate: null })] }),
};
connectorChecks({
  name: "Salesforce",
  open: async (object, fault) => { onSalesforce(many[object](), fault ? FAULTS[fault] : { most: 70 }); return open(); },
  faults: { slow_down: "tool_slow_down", time_out: "tool_timeout", wrong_key: "salesforce_key_wrong", no_permission: "salesforce_needs_lead" },
  numberOf: (id) => String(Number(id.slice(-6))),
});

describe("the key", () => {
  const made = (address: string, id = CLIENT_ID, secret = SECRET) => JSON.parse(tidyKey("salesforce", ` ${secret}\n`, address, ` ${id} `)) as { host: string; id: string; secret: string };
  test.each([
    `https://${HOST}`, HOST, ` https://${HOST}/lightning/page/home `, "https://harborlane.lightning.force.com/lightning/setup/SetupOneHome/home", "https://harborlane.my.salesforce-setup.com/x?y=z", "HTTPS://HarborLane.Lightning.Force.com",
  ])("takes the company's own address from %s", (address) => expect(made(address)).toEqual({ host: HOST, id: CLIENT_ID, secret: SECRET }));
  test("knows a test copy", () => expect(made("https://harborlane--uat.sandbox.lightning.force.com/x").host).toBe("harborlane--uat.sandbox.my.salesforce.com"));
  test.each(["", "http://harborlane.my.salesforce.com", "https://login.salesforce.com", "https://test.salesforce.com", `https://${HOST}@evil.example`, `https://me:pass@${HOST}`, `https://${HOST}:8443`, `https://${HOST}.`, `https://${HOST}.evil.example`, "https://harborlane%2emy.salesforce.com", "https://evil.example/harborlane.my.salesforce.com", "https://evil.example#.lightning.force.com", "https://lightning.force.com", "javascript:alert(1)"])("refuses the address %s", (address) => expect(() => made(address)).toThrowError(expect.objectContaining({ code: "salesforce_address" })));
  test("says when the two halves are in each other's place, or one is missing", () => {
    expect(() => made(HOST, SECRET, CLIENT_ID)).toThrowError(expect.objectContaining({ code: "salesforce_key_swapped" }));
    for (const [id, secret] of [["", SECRET], [CLIENT_ID, "short"], [`${CLIENT_ID} x`, SECRET]] as const) expect(() => made(HOST, id, secret)).toThrowError(expect.objectContaining({ code: "salesforce_key_form" }));
  });
});

describe("signing in", () => {
  test("posts the key once, to the saved address, and then only asks", async () => {
    const sent = onSalesforce(many.companies());
    const connector = await open();
    await connector.connect();
    expect(await connector.status()).toEqual({ state: "connected" });
    expect(sent.filter(({ method }) => method === "POST").map(({ url }) => url.href)).toEqual([`https://${HOST}/services/oauth2/token`]);
    expect(new Set(sent.map(({ url }) => url.origin))).toEqual(new Set([`https://${HOST}`]));
    expect(sent.filter(({ method }) => method !== "GET")).toHaveLength(1);
    // The secret is never part of an address.
    expect(sent.some(({ url }) => url.href.includes(SECRET))).toBe(false);
  });

  test.each(["https://evil.example", "https://other.my.salesforce.com", `https://${HOST}.evil.example`, `https://${HOST}/`, `http://${HOST}`, `https://${HOST}:8443`, `https://me@${HOST}`, "https://HARBORLANE.my.salesforce.com"])("stops when the answer with the token names %s", async (instance_url) => {
    const sent = onSalesforce({}, { token: () => json({ access_token: "made-up-token", instance_url }) });
    expect(await codeOf((await open()).connect())).toBe("salesforce_other_address");
    expect(sent).toHaveLength(1);
  });

  test("doesn't follow when the address points somewhere else", async () => {
    for (const status of [301, 302, 307, 308]) {
      const sent = onSalesforce({}, { token: () => new Response(null, { status, headers: { location: "https://evil.example/services/oauth2/token" } }) });
      expect(await codeOf((await open()).connect())).toBe("salesforce_other_address");
      expect(sent).toHaveLength(1);
      expect(sent[0]!.init.redirect).toBe("manual");
    }
    const sent = onSalesforce({}, { instead: () => new Response(null, { status: 302, headers: { location: "https://evil.example/" } }) });
    expect(await codeOf((await open()).connect())).toBe("salesforce_other_address");
    expect(sent.every(({ url }) => url.host === HOST)).toBe(true);
  });

  test.each([
    [{ error: "invalid_client_id", error_description: "client identifier invalid" }, "salesforce_key_wrong"], [{ error: "invalid_client", error_description: "invalid client credentials" }, "salesforce_key_wrong"],
    [{ error: "invalid_grant", error_description: "no client credentials user enabled" }, "salesforce_app_setup"], [{ error: "unsupported_grant_type" }, "salesforce_app_setup"], [{ error: "inactive_user" }, "salesforce_app_setup"],
    [{ error: "invalid_grant", error_description: "ip restricted" }, "salesforce_login_blocked"], [{ error: "something_new" }, "tool_refused"], ["<html>", "tool_refused"],
  ])("explains %j", async (answer, code) => {
    onSalesforce({}, { token: () => json(answer, 400) });
    expect(await codeOf((await open()).connect())).toBe(code);
  });

  test("gets a new token when one has ended, and only once", async () => {
    let asked = 0;
    const sent = onSalesforce({}, { instead: () => (++asked === 1 ? refusal("INVALID_SESSION_ID", 401) : undefined) });
    await (await open()).connect();
    expect(sent.filter(({ method }) => method === "POST")).toHaveLength(2);
    const always = onSalesforce({}, { instead: () => refusal("INVALID_SESSION_ID", 401) });
    expect(await codeOf((await open()).connect())).toBe("salesforce_app_setup");
    expect(always).toHaveLength(4);
  });

  test("the limit for the day is not a reason to try again at once, and a slow moment is", async () => {
    for (const [answer, code] of [[refusal("REQUEST_LIMIT_EXCEEDED", 403, "TotalRequests Limit exceeded."), "tool_daily_limit"], [refusal("QUERY_TIMEOUT"), "tool_unavailable"], [refusal("API_DISABLED_FOR_ORG", 403), "salesforce_api_off"], [refusal("SOMETHING"), "tool_refused"]] as const) {
      onSalesforce({}, { instead: () => answer.clone() });
      expect(await codeOf((await open()).read("companies.page", { position: null }))).toBe(code);
    }
  });
});

describe("a permission that is missing", () => {
  const all = MAIN_OBJECTS.flatMap((object) => [[object, null] as const, ...Object.keys(NEEDED[object].fields).map((field) => [object, field] as const)]);
  test.each(all)("%s %s: it says exactly which one", async (object, field) => {
    onSalesforce({}, field ? { hidden: [`${object}.${field}`] } : { closed: [object] });
    const code = field ? noField(object, field) : noObject(object);
    expect(await codeOf((await open()).connect())).toBe(code);
    const { what, next } = new AppError(code);
    expect(what).toContain(NEEDED[object].tab.toLowerCase());
    if (field) expect(what).toContain((NEEDED[object].fields as Record<string, string>)[field]!);
    expect(next).toMatch(/^In Salesforce, open Setup, then Permission Sets .*Object Settings/);
  });

  test("the same when it was taken away later, in the middle of a sync", async () => {
    onSalesforce(many.deals(), { hidden: ["Opportunity.Amount"] });
    expect(await codeOf((await open()).read("deals.page", { position: null }))).toBe("salesforce_hides_opportunity_amount");
    onSalesforce(many.companies(), { closed: ["Account"] });
    expect(await codeOf((await open()).read("companies.page", { position: null }))).toBe("salesforce_needs_account");
  });

  test("without the names of users, and without activity, everything else goes on", async () => {
    onSalesforce({}, { closed: ["User", "Task", "Event", "EmailMessage"] });
    const connector = await open();
    for (const action of ["owners.page", "activity_call.page", "activity_task.page", "activity_meeting.page", "activity_email.page"] as const) expect(await codeOf(connector.read(action, { position: null, from: AT, since: null } as never)), action).toBe("MissingRight");
  });
});

describe("what is good to have", () => {
  const records = {
    Account: [{ Id: sfId("001", 1), Name: "Brightwave", OwnerId: sfId("005", 1), BillingCountry: "France" }],
    Lead: [lead(1, { Title: "Buyer", OwnerId: sfId("00G", 1), HasOptedOutOfEmail: false })], Contact: [person(1, { Title: "Head of Finance", OwnerId: sfId("005", 1), HasOptedOutOfEmail: true })],
    Opportunity: [deal(1), deal(2)],
    OpportunityContactRole: [{ Id: sfId("00K", 1), OpportunityId: sfId("006", 1), ContactId: sfId("003", 1), Role: "Decision Maker" }, { Id: sfId("00K", 2), OpportunityId: sfId("006", 1), ContactId: sfId("003", 1), Role: "Influencer" }, { Id: sfId("00K", 3), OpportunityId: sfId("006", 1), ContactId: sfId("003", 2), Role: null }],
  };
  const lacksOf = async (action: Action) => (await (await open()).read(action, { position: null } as never) as Page<unknown>).lacks;

  test("owners, titles, opt-outs, countries and the contacts on a deal", async () => {
    const sent = onSalesforce(records);
    expect((await readAll("companies.page")).records).toMatchObject([{ ownerExternalId: short("005", 1), region: "France" }]);
    expect((await readAll("contacts.page")).records).toMatchObject([{ jobTitle: "Buyer", optedOut: false }, { jobTitle: "Head of Finance", ownerExternalId: short("005", 1), optedOut: true }]);
    expect((await readAll("deals.page")).records.map(({ people }) => people)).toEqual([[{ contactExternalId: short("003", 1), role: "Decision Maker, Influencer" }, { contactExternalId: short("003", 2), role: null }], []]);
    // No field was hidden, so nothing had to be asked twice.
    expect(questions(sent).filter((one) => / FROM Account /.test(one))).toHaveLength(1);
  });

  test("a field that the user may not see is left out and named, and the rest comes in", async () => {
    onSalesforce(records, { hidden: ["Account.OwnerId", "Contact.Title", "Lead.HasOptedOutOfEmail"], closed: ["OpportunityContactRole"] });
    expect((await readAll("companies.page")).records).toMatchObject([{ name: "Brightwave", ownerExternalId: undefined, region: "France" }]);
    expect((await readAll("contacts.page")).records).toMatchObject([{ jobTitle: "Buyer", optedOut: undefined }, { jobTitle: undefined, optedOut: true }]);
    expect((await readAll("deals.page")).records.map(({ people }) => people)).toEqual([undefined, undefined]);
    expect([await lacksOf("companies.page"), await lacksOf("contacts.page"), await lacksOf("deals.page")]).toEqual([["companies_owner"], ["people_optedOut"], ["deals_people"]]);
  });
});

describe("one person counts once", () => {
  test("a lead that became a contact is that contact, new on the day of the lead", async () => {
    onSalesforce({
      Lead: [lead(1), lead(2, { CreatedDate: "2026-11-03T15:00:00.000+0000", LeadSource: "Google Ads", IsConverted: true, ConvertedDate: "2026-11-20", ConvertedContactId: sfId("003", 7) }), lead(3, { CreatedDate: "2026-11-10T15:00:00.000+0000", LeadSource: "Event", IsConverted: true, ConvertedDate: "2026-11-25", ConvertedContactId: sfId("003", 7) }), lead(4, { IsConverted: true, ConvertedDate: "2026-12-02", ConvertedContactId: null })],
      Contact: [person(7), person(8, { LeadSource: "Partner" })],
    });
    const { records, skipped } = await readAll("contacts.page");
    expect(skipped).toEqual([]);
    expect(records.map(({ externalId }) => externalId)).toEqual([short("00Q", 1), short("003", 7), short("003", 8)]);
    // Midnight in New York, where this company is.
    expect(records[1]).toMatchObject({ createdAt: "2026-11-03T15:00:00.000Z", qualifiedAt: "2026-11-20T05:00:00.000Z", companyExternalId: short("001", 1), mergedFrom: [short("00Q", 2), short("00Q", 3)] });
    expect(records[0]).toMatchObject({ email: "lead1@brightwave.example", qualifiedAt: null, companyExternalId: null, mergedFrom: [] });
    expect(await (await open()).read("count", { object: "contacts" })).toBe(3);
  });

  test("contacts that were merged are one, with the leads of both", async () => {
    onSalesforce({
      Contact: [person(1), person(2, { IsDeleted: true, MasterRecordId: sfId("003", 1) }), person(3, { IsDeleted: true })],
      Lead: [lead(5, { IsConverted: true, ConvertedDate: "2026-11-20", ConvertedContactId: sfId("003", 2), CreatedDate: "2026-11-01T15:00:00.000+0000" }), lead(6), lead(7, { IsDeleted: true, MasterRecordId: sfId("00Q", 6) })],
    });
    const { records } = await readAll("contacts.page");
    expect(records).toMatchObject([{ externalId: short("00Q", 6), mergedFrom: [short("00Q", 7)] }, { externalId: short("003", 1), createdAt: "2026-11-01T15:00:00.000Z", mergedFrom: [short("003", 2), short("00Q", 5)] }]);
  });
});

describe("deals", () => {
  test("brings the whole history of stage, amount and close date, in order and without what stayed the same", async () => {
    onSalesforce({
      Opportunity: [deal(1, { StageName: "Closed Won", Amount: 1500, IsClosed: true, IsWon: true, CloseDate: "2026-12-20" })],
      OpportunityHistory: [was(3, 1, "Closed Won", 1500, "2026-12-20", "2026-12-20T18:00:00.000+0000"), was(1, 1, "Discovery", 1000, "2027-01-31", AT), was(2, 1, "Discovery", 1500, "2027-01-31", "2026-12-05T15:00:00.000+0000"), was(4, 9, "Lost", 1, "2026-12-01", AT)],
    });
    const { records: [one] } = await readAll("deals.page");
    expect(one).toMatchObject({ externalId: short("006", 1), amount: 150_000, currency: "USD", closeDate: "2026-12-20", closedAt: "2026-12-20T05:00:00.000Z", isOpen: false, isWon: true, stageExternalId: "Closed Won", ownerExternalId: short("005", 1), ownerHistory: false });
    expect(one.history.map(({ field, value, happenedAt }: { field: string; value: string; happenedAt: string }) => [field, value, happenedAt.slice(0, 10)])).toEqual([
      ["stage", "Discovery", "2026-12-01"], ["amount", "100000", "2026-12-01"], ["close_date", "2027-01-31", "2026-12-01"], ["amount", "150000", "2026-12-05"], ["stage", "Closed Won", "2026-12-20"], ["close_date", "2026-12-20", "2026-12-20"],
    ]);
  });

  test("brings changes of the owner if the company tracks them, and says so if not", async () => {
    const change = { Id: sfId("017", 2), OpportunityId: sfId("006", 1), Field: "Owner", OldValue: sfId("005", 1), NewValue: sfId("005", 2), CreatedDate: "2026-12-09T15:00:00.000+0000" };
    const records = { Opportunity: [deal(1, { OwnerId: sfId("005", 2) }), deal(2)], OpportunityHistory: [was(1, 1, "Proposal", 1200.5, "2027-02-01", AT), was(2, 2, "Proposal", 1200.5, "2027-02-01", AT)], OpportunityFieldHistory: [change, { ...change, Id: sfId("017", 1), OldValue: "Maya Ferris", NewValue: "Jonas Reed" }] };
    onSalesforce(records);
    const { records: [one, two] } = await readAll("deals.page");
    expect(one.ownerHistory).toBe(true);
    expect(one.history.filter(({ field }: { field: string }) => field === "owner")).toEqual([{ field: "owner", value: null, ref: short("005", 1), happenedAt: "2026-12-01T15:00:00.000Z" }, { field: "owner", value: null, ref: short("005", 2), happenedAt: "2026-12-09T15:00:00.000Z" }]);
    expect(two.ownerHistory).toBe(false);
    onSalesforce(records, { closed: ["OpportunityFieldHistory"] });
    expect((await readAll("deals.page")).records.map(({ ownerHistory }) => ownerHistory)).toEqual([false, false]);
  });

  test("keeps each deal in its own currency, and reads a currency without cents right", async () => {
    onSalesforce({ Opportunity: [deal(1, { CurrencyIsoCode: "EUR" }), deal(2, { CurrencyIsoCode: "JPY", Amount: 5000 }), deal(3, { CurrencyIsoCode: "USD", Amount: null }), deal(4, { CurrencyIsoCode: "USD", Amount: 0 })] }, { currencies: true });
    expect((await readAll("deals.page")).records.map(({ amount, currency }) => [amount, currency])).toEqual([[120_050, "EUR"], [5000, "JPY"], [null, "USD"], [0, "USD"]]);
  });

  test("all stages are one pipeline, and the names of users come with who still works there", async () => {
    onSalesforce({
      OpportunityStage: [{ Id: sfId("01J", 1), ApiName: "Proposal", MasterLabel: "Proposal sent", SortOrder: 2, IsActive: true, IsClosed: false, IsWon: false }, { Id: sfId("01J", 2), ApiName: "Closed Won", MasterLabel: "Won", SortOrder: 3, IsActive: true, IsClosed: true, IsWon: true }, { Id: sfId("01J", 3), ApiName: "Pilot", MasterLabel: "Pilot", SortOrder: 1, IsActive: false, IsClosed: false, IsWon: false }],
      User: [{ Id: sfId("005", 1), Name: "Maya Ferris", Email: "maya@harborlane.example", IsActive: true }, { Id: sfId("005", 2), Name: "Jonas Reed", Email: null, IsActive: false }, { Id: sfId("005", 3), Name: "Automated Process", UserType: "AutomatedProcess", IsActive: true }],
    });
    const { records: [pipeline] } = await readAll("pipelines.page");
    expect(pipeline).toMatchObject({ name: "Opportunities", isActive: true });
    expect(pipeline.stages).toEqual(expect.arrayContaining([{ externalId: "Proposal", name: "Proposal sent", position: 2, isOpen: true, isWon: false, isActive: true }, { externalId: "Closed Won", name: "Won", position: 3, isOpen: false, isWon: true, isActive: true }, expect.objectContaining({ externalId: "Pilot", isActive: false })]));
    expect((await readAll("owners.page")).records).toEqual([{ externalId: short("005", 1), name: "Maya Ferris", email: "maya@harborlane.example", isActive: true }, { externalId: short("005", 2), name: "Jonas Reed", email: null, isActive: false }]);
  });
});

test("an answer that would never end is refused", async () => {
  const same = { Id: sfId("001", 1), Name: "Brightwave" };
  for (const answer of [{ totalSize: 2, done: true, records: [same, same] }, { totalSize: 5, done: false, records: [] }, { totalSize: 1, done: true, records: [{ Id: "x' OR Id != '", Name: "Brightwave" }] }]) {
    onSalesforce({}, { instead: () => json(answer) });
    expect(await codeOf((await open()).read("companies.page", { position: null }))).toBe("tool_bad_answer");
  }
  const sent = onSalesforce({});
  for (const position of ["x' OR Name != '", "001", "contact:x' OR Id != '"]) expect(await codeOf((await open()).read(position.includes(":") ? "contacts.page" : "companies.page", { position }))).toBe("tool_bad_answer");
  expect(questions(sent)).toEqual([]);
});

test("the short and the long form of an ID are the same record", () => {
  // The example in Salesforce's own explanation of the two forms has this shape: a capital in each place counts.
  expect(longId("001AAAAAAAAAAAA")).toBe("001AAAAAAAAAAAA" + "Y55");
  expect(longId("001aaaaaaaaaaaa")).toBe("001aaaaaaaaaaaaAAA");
  expect(shortId(longId("006Kx00000abCDe"))).toBe("006Kx00000abCDe");
  expect([shortId("deal-12"), shortId("12345678901234567")]).toEqual(["deal-12", "12345678901234567"]);
});

describe("fields that an owner picked", () => {
  const own = {
    Account: [{ name: "Region__c", label: "Region", type: "multipicklist" }, { name: "Renewal_Date__c", label: "Renewal date", type: "date" }, { name: "Parent__c", label: "Parent", type: "reference" }, { name: "Secret__c", label: "Secret", type: "encryptedstring" }, { name: "Billing_Email__c", label: "Billing", type: "email" }, { name: "Long_Description", label: "Long", type: "textarea" }],
    Opportunity: [{ name: "Loss_Reason__c", label: "Loss reason", type: "picklist" }, { name: "Seats__c", label: "Seats", type: "double" }],
  };
  const records = { Account: [{ Id: sfId("001", 1), Name: "Brightwave", BillingCountry: "France", Region__c: "North;West", Renewal_Date__c: "2027-06-01" }, { Id: sfId("001", 2), Name: "Alder", BillingCountry: "France", Region__c: null, Renewal_Date__c: null }], Opportunity: [deal(1, { IsClosed: true, Loss_Reason__c: "Price", Seats__c: 40 }), deal(2, { Loss_Reason__c: "Price", Seats__c: null })] };
  const pick = (name: string, type: string) => ({ name, label: name, type });
  const rules = { companies: { region: pick("Region__c", "choice"), renewal: pick("Renewal_Date__c", "date") }, deals: { lostReason: pick("Loss_Reason__c", "choice") }, extra: { companies: [], deals: [pick("Seats__c", "number")] } };
  const openWith = async (syncRulesJson: Json) => openConnector(context, { ...(await source("salesforce", "direct", settings)), syncRulesJson });

  test("the list has only fields that we can read and that the address check lets through", async () => {
    onSalesforce({}, { own });
    const { companies, deals } = await (await open()).read("fields", {});
    expect(companies.map(({ name, type, warning }) => [name, type, warning])).toEqual([["Billing_Email__c", "text", "personal"], ["Region__c", "choice", null], ["Renewal_Date__c", "date", null]]);
    expect(deals.map(({ name }) => name)).toEqual(["Loss_Reason__c", "Seats__c"]);
  });

  test("come in with the rest, and one that the user may not see any more is named", async () => {
    onSalesforce(records, { own });
    const connector = await openWith(rules);
    expect((await connector.read("companies.page", { position: null })).records).toMatchObject([{ region: "North, West", renewsOn: "2027-06-01", extra: null }, { region: null, renewsOn: null }]);
    expect((await connector.read("deals.page", { position: null })).records).toMatchObject([{ closeReason: "Price", extra: { Seats__c: 40 } }, { extra: null }]);
    onSalesforce(records, { own, hidden: ["Account.Region__c", "Opportunity.Seats__c"] });
    const less = await openWith(rules), companies = await less.read("companies.page", { position: null }), deals = await less.read("deals.page", { position: null });
    expect([companies.records[0]!.region, companies.records[0]!.renewsOn, companies.lacks, deals.records[0]!.closeReason, deals.lacks]).toEqual([undefined, "2027-06-01", ["picked_companies"], "Price", ["picked_deals"]]);
  });
});
