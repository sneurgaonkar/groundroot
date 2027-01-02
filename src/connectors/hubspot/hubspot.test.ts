import { afterEach, describe, expect, test, vi } from "vitest";
import { openConnector, sameStage } from "../index.ts";
import { BAD_REF, connectorChecks, GOOD, PLANTED, type CrmObject, type Fault } from "../test-checks.ts";
import { addWorkspace, answerWith, context, json, source, timeOut } from "../test-helpers.ts";
import type { ContactRecord, DealRecord } from "../types.ts";
import type { Json } from "../../db/schema.ts";

afterEach(() => void vi.restoreAllMocks());

const CREATED = "2026-05-04T15:30:00.000Z";
const PROPERTIES: Record<CrmObject, Record<string, string | null>> = {
  companies: { name: "Harbor Lane", domain: "harborlane.example", numberofemployees: "120", industry: "COMPUTER_SOFTWARE" },
  contacts: { firstname: "Ada", lastname: "Birch", email: "ada@harborlane.example", createdate: CREATED },
  deals: { dealname: "Harbor Lane, 40 seats", dealstage: "contractsent", amount: "1500.00", deal_currency_code: "USD", createdate: CREATED, hs_is_closed: "false", hs_is_closed_won: "false" },
};
/** What makes a record of each kind unusable. */
const BROKEN: Record<CrmObject, object> = {
  companies: { id: BAD_REF, properties: `${PLANTED} is not a list of fields` },
  contacts: { id: BAD_REF, properties: { firstname: PLANTED, createdate: PLANTED } },
  deals: { id: BAD_REF, properties: { ...PROPERTIES.deals, dealname: PLANTED, amount: PLANTED } },
};
const records = (object: CrmObject): object[] => [
  ...Array.from({ length: GOOD }, (_, index) => ({ id: String(index + 1), createdAt: CREATED, properties: PROPERTIES[object], ...(object === "deals" ? { propertiesWithHistory: {} } : {}) })),
  BROKEN[object],
];
function listed(all: object[], query: { limit: number; after?: string | undefined; propertiesWithHistory?: unknown }): Response {
  if (query.propertiesWithHistory && query.limit > 50) return json({ category: "VALIDATION_ERROR" }, 400);
  const start = Number(query.after ?? 0);
  const end = start + query.limit;
  return json({ results: all.slice(start, end), ...(end < all.length ? { paging: { next: { after: String(end) } } } : {}) });
}

const DIRECT: Record<Fault, () => Response> = {
  slow_down: () => json({ policyName: "SECONDLY" }, 429, { "retry-after": "7" }), time_out: timeOut, wrong_key: () => json({ category: "INVALID_AUTHENTICATION" }, 401),
  no_permission: () => json({ category: "MISSING_SCOPES" }, 403),
};
const direct = (all: object[], fault?: Fault, roles: object[] = [], properties: object[] = []) => answerWith((sent) => {
  if (fault) return DIRECT[fault]();
  if (sent.path === "/crm/pipelines/2026-09/deals") return json({ results: [{ id: "default", label: "Sales", stages: [{ id: "contractsent", label: "Paperwork" }, { id: "88123", label: "Pilot running" }] }] });
  if (sent.path.startsWith("/crm/properties/2026-09/")) return json({ results: properties });
  if (sent.path === "/crm/objects/2026-09/contacts/batch/read") return json({ results: roles });
  if (sent.method === "POST" && sent.path.endsWith("/search")) return json({ total: all.length, results: [] });
  const query = sent.url.searchParams;
  return listed(all, { limit: Number(query.get("limit")), after: query.get("after") ?? undefined, propertiesWithHistory: query.get("propertiesWithHistory") });
});
const openDirect = async () => openConnector(context, await source("hubspot", "direct", { key: "pat-na1-made-up" }));

connectorChecks({
  name: "HubSpot with a service key",
  open: async (object, fault) => (await addWorkspace(), direct(records(object), fault), openDirect()),
  faults: { slow_down: "tool_slow_down", time_out: "tool_timeout", wrong_key: "hubspot_key_wrong", no_permission: "hubspot_needs_contacts" },
});
const read = async <T>(object: "contacts" | "deals", raw: object): Promise<T> => {
  direct([raw]);
  const page = await (await openDirect()).read(`${object}.page`, { position: null });
  expect(page.skipped).toEqual([]);
  return page.records[0] as T;
};
test("who belongs to a deal, with the buying role that HubSpot keeps on the contact", async () => {
  await addWorkspace();
  const sent = direct([{ ...FULL_DEAL, properties: { ...FULL_DEAL.properties, closed_won_reason: "Fast setup", closed_lost_reason: "Too expensive" }, associations: { contacts: { results: [{ id: "71", type: "deal_to_contact" }, { id: "72", type: "deal_to_contact" }, { id: "71", type: "deal_to_contact_unlabeled" }], paging: { next: { after: "72" } } } } }],
    undefined, [{ id: "71", properties: { hs_buying_role: ";DECISION_MAKER;BUDGET_HOLDER" } }, { id: "72", properties: { hs_buying_role: null } }]);
  const { records } = await (await openDirect()).read("deals.page", { position: null });
  expect(records).toMatchObject([{ closeReason: "Fast setup", people: [{ contactExternalId: "71", role: "Decision maker, Budget holder" }, { contactExternalId: "72", role: null }], morePeople: true }]);
  // One question for everyone on the page, and for nothing but the role.
  expect(sent.filter(({ path }) => path.endsWith("/batch/read")).map(({ body }) => body)).toEqual([{ properties: ["hs_buying_role"], inputs: [{ id: "71" }, { id: "72" }] }]);
});
test("why a deal was lost, and nothing while it is open", async () => {
  await addWorkspace();
  const reasons = { closed_won_reason: "Fast setup", closed_lost_reason: "Too expensive" };
  expect(await deal({ ...reasons, hs_is_closed: "true" })).toMatchObject({ isWon: false, closeReason: "Too expensive" });
  expect(await deal(reasons)).toMatchObject({ closeReason: null });
});
test("the newer fields of a company and a contact, and nothing said where HubSpot says nothing", async () => {
  expect(await contact({ jobtitle: "Head of Finance", hubspot_owner_id: "55", hs_email_optout: "true" })).toMatchObject({ jobTitle: "Head of Finance", ownerExternalId: "55", optedOut: true });
  expect(await contact({ jobtitle: null, hubspot_owner_id: null, hs_email_optout: null })).toMatchObject({ jobTitle: null, ownerExternalId: null, optedOut: false });
  expect(await contact({})).toMatchObject({ jobTitle: undefined, ownerExternalId: undefined, optedOut: undefined });
  direct([{ id: "1", properties: { ...PROPERTIES.companies, hubspot_owner_id: "55", country: "FR" } }, { id: "2", properties: { ...PROPERTIES.companies, country: "United States" } }]);
  expect((await (await openDirect()).read("companies.page", { position: null })).records).toMatchObject([{ ownerExternalId: "55", region: "France" }, { region: "United States" }]);
});
const contact = (properties: object) => read<ContactRecord>("contacts", { id: "7", properties: { ...PROPERTIES.contacts, ...properties } });
const deal = (properties: object, extra: object = {}) => read<DealRecord>("deals", { id: "8", properties: { ...PROPERTIES.deals, ...properties }, ...extra });

const FULL_DEAL = {
  id: "8", createdAt: CREATED,
  properties: { ...PROPERTIES.deals, dealstage: "closedwon", hs_is_closed: "true", hs_is_closed_won: "true", closedate: "2026-06-02T02:15:00Z", hubspot_owner_id: "55", pipeline: "default", hs_analytics_source: "PAID_SEARCH" },
  propertiesWithHistory: {
    dealstage: [{ value: "closedwon", timestamp: "2026-06-01T10:00:00Z" }, { value: "contractsent", timestamp: "2026-05-10T10:00:00Z" }],
    amount: [{ value: "1500", timestamp: "2026-05-20T10:00:00Z" }, { value: "", timestamp: "2026-05-04T15:30:00Z" }],
    closedate: [{ value: "1780366500000", timestamp: "2026-05-11T10:00:00Z" }],
    hubspot_owner_id: [{ value: "55", timestamp: "2026-05-25T10:00:00Z" }, { value: "", timestamp: "2026-05-24T10:00:00Z" }],
  },
  associations: { companies: { results: [{ id: "31", type: "deal_to_company_unlabeled" }, { id: "30", type: "deal_to_company" }] } },
};

describe("a HubSpot deal", () => {
  test("keeps every value", async () => {
    await addWorkspace();
    const expected: DealRecord = {
      externalId: "8", name: "Harbor Lane, 40 seats", companyExternalId: "30", ownerRef: null, ownerExternalId: "55", stage: "Closed won", stageExternalId: "closedwon", pipelineExternalId: "default", amount: 150_000, currency: "USD", createdAt: CREATED,
      people: [],
      // Late evening on June 1 in New York is already June 2 in London.
      closedAt: "2026-06-02T02:15:00.000Z", closeDate: "2026-06-01", source: "Google Ads", isOpen: false, isWon: true,
      history: [
        { field: "amount", value: null, happenedAt: "2026-05-04T15:30:00.000Z" }, { field: "stage", value: "Paperwork", ref: "contractsent", happenedAt: "2026-05-10T10:00:00.000Z" },
        { field: "close_date", value: "2026-06-01", happenedAt: "2026-05-11T10:00:00.000Z" }, { field: "amount", value: "150000", happenedAt: "2026-05-20T10:00:00.000Z" },
        // Only the owner's ID comes with a deal. The name is looked up when it is saved.
        { field: "owner", value: null, ref: null, happenedAt: "2026-05-24T10:00:00.000Z" }, { field: "owner", value: null, ref: "55", happenedAt: "2026-05-25T10:00:00.000Z" },
        { field: "stage", value: "Closed won", ref: "closedwon", happenedAt: "2026-06-01T10:00:00.000Z" },
      ],
    };
    // The account's own name for a stage wins, and one that it no longer has gets HubSpot's usual name.
    expect(await read<DealRecord>("deals", FULL_DEAL)).toEqual(expected);
  });

  test("is open or won by HubSpot's own answer, not by the stage's name", async () => {
    await addWorkspace();
    expect(await deal({ dealstage: "closedwon", hs_is_closed: "false", hs_is_closed_won: "false", closedate: CREATED })).toMatchObject({ isOpen: true, isWon: false, closedAt: null });
    expect(await deal({ dealstage: "88123", hs_is_closed: "true", hs_is_closed_won: "true" })).toMatchObject({ stage: "Pilot running", isOpen: false, isWon: true });
    expect(await deal({ dealstage: "99999" })).toMatchObject({ stage: "99999" });
    expect(await deal({ dealstage: "closedlost", hs_is_closed: undefined, hs_is_closed_won: undefined })).toMatchObject({ isOpen: false, isWon: false });
  });

  test("counts in the currency's own units, and uses the workspace's currency when it has none", async () => {
    await addWorkspace({ currency: "EUR" });
    expect(await deal({ amount: "1200", deal_currency_code: "JPY" })).toMatchObject({ amount: 1200, currency: "JPY" });
    expect(await deal({ amount: "19.99", deal_currency_code: null })).toMatchObject({ amount: 1999, currency: "EUR" });
    expect(await deal({ amount: null })).toMatchObject({ amount: null });
  });
});

test("a stage read on two routes is told apart from a real change", () => {
  expect([["closedwon", "Closed Won"], ["Decision maker bought-in", "Decision Maker Bought-In"], ["88123", "Pilot running"], ["Pilot running", "88123"]].map(([before, after]) => sameStage(before!, after!))).toEqual([true, true, true, true]);
  expect([["Contract sent", "Closed won"], ["88123", "88124"]].map(([before, after]) => sameStage(before!, after!))).toEqual([false, false]);
});

describe("a HubSpot contact", () => {
  test("is qualified on the earliest date HubSpot knows", async () => {
    const early = "2026-05-06T09:00:00.000Z";
    const late = "2026-06-06T09:00:00.000Z";
    expect(await contact({ hs_lifecyclestage_salesqualifiedlead_date: late, hs_v2_date_entered_salesqualifiedlead: early })).toMatchObject({ qualifiedAt: early });
    expect(await contact({ hs_lifecyclestage_salesqualifiedlead_date: early })).toMatchObject({ qualifiedAt: early });
    expect(await contact({ associatedcompanyid: "30" })).toMatchObject({ name: "Ada Birch", companyExternalId: "30", qualifiedAt: null, source: null, createdByImport: false });
  });

  test("lists the IDs it had before a merge, and nothing else that stands there", async () => {
    expect(await contact({ hs_merged_object_ids: "632845577931;632845577956" })).toMatchObject({ mergedFrom: ["632845577931", "632845577956"] });
    expect(await contact({ hs_merged_object_ids: null })).toMatchObject({ mergedFrom: [] });
    expect(await contact({ hs_merged_object_ids: " 41 ;;x' OR 1=1;42" })).toMatchObject({ mergedFrom: ["41", "42"] });
  });

  test.each([
    ["PAID_SOCIAL", "LinkedIn", "Spring launch", "LinkedIn", "Spring launch"], ["PAID_SOCIAL", "Facebook", "Spring launch", "Other ads", "Spring launch"],
    ["PAID_SEARCH", "Brand terms", "scheduling", "Google Ads", "Brand terms"], ["SOCIAL_MEDIA", "LinkedIn", null, "Organic social", null], ["ORGANIC_SEARCH", "Unknown keywords", null, "Organic search", null],
    ["EMAIL_MARKETING", "June news", "Issue 6", "Email", "June news"], ["REFERRALS", "partner.example", null, "Referral", null], ["AI_REFERRALS", "assistant.example", null, "Referral", null],
    ["OTHER_CAMPAIGNS", "Fair", null, "Other", "Fair"], ["DIRECT_TRAFFIC", null, null, "Direct", null], ["OFFLINE", "CRM_UI", null, "Other", null], ["OFFLINE", "IMPORT", "list 4", "Import", null],
  ])("from %s, %s", async (from, one, two, channel, campaign) => {
    const found = await contact({ hs_analytics_source: from, hs_analytics_source_data_1: one, hs_analytics_source_data_2: two });
    expect(found).toMatchObject({ source: channel, campaign, createdByImport: one === "IMPORT" });
  });
});

describe("HubSpot with a service key", () => {
  test("connect checks all three permissions and names the missing one", async () => {
    for (const object of ["companies", "contacts", "deals"]) {
      answerWith((sent) => (sent.path.endsWith(object) ? json({ category: "MISSING_SCOPES" }, 403) : json({ results: [] })));
      await expect((await openDirect()).connect()).rejects.toMatchObject({ code: `hubspot_needs_${object}` });
      expect(await (await openDirect()).status()).toEqual({ state: "broken", code: `hubspot_needs_${object}` });
    }
    answerWith(() => json({ results: [] }));
    await (await openDirect()).connect();
    expect(await (await openDirect()).status()).toEqual({ state: "connected" });
  });

  test("tells the daily limit apart from a short one, and waits out a locked or moving account", async () => {
    const failing = async (response: () => Response) => {
      answerWith(response);
      return (await openDirect()).read("companies.page", { position: null }).catch((error: unknown) => error);
    };
    expect(await failing(() => json({ policyName: "DAILY" }, 429))).toMatchObject({ name: "AppError", code: "tool_daily_limit" });
    // The key is fine, so a sync that ran into it goes on the next night.
    expect(await (await openDirect()).status()).toEqual({ state: "connected" });
    expect(await failing(DIRECT.slow_down)).toMatchObject({ code: "tool_slow_down", waitSeconds: 7 });
    expect(await failing(() => json({}, 423))).toMatchObject({ name: "TryAgain", code: "tool_unavailable" });
    expect(await failing(() => new Response("<h1>Bad gateway</h1>", { status: 502 }))).toMatchObject({ name: "TryAgain", code: "tool_unavailable" });
    expect(await failing(() => json({ results: "none" }))).toMatchObject({ code: "tool_bad_answer" });
    expect(await failing(() => new Response("x".repeat(12_000_001)))).toMatchObject({ code: "tool_bad_answer" });
  });

  test("only reads: every request is a GET or a search", async () => {
    await addWorkspace();
    const sent = direct(records("deals"));
    const connector = await openDirect();
    await connector.connect();
    for (const object of ["companies", "contacts", "deals"] as const) {
      await connector.read(`${object}.page`, { position: null });
      await connector.read("count", { object });
    }
    for (const request of sent) {
      expect([request.method, request.path.endsWith("/search")]).toEqual([request.path.endsWith("/search") ? "POST" : "GET", request.path.endsWith("/search")]);
      expect(request.url.origin).toBe("https://api.hubapi.com");
      expect(request.init).toMatchObject({ redirect: "manual", signal: expect.any(AbortSignal) });
    }
  });

  test("new contacts are found by a search, in the order of their ID, with the same fields as all the others", async () => {
    const sent = answerWith(() => json({ results: [{ id: "70", properties: { ...PROPERTIES.contacts, email: "ada@harborlane.example" } }, { id: "71", properties: PROPERTIES.contacts }] }));
    const connector = await openDirect();
    const page = await connector.read("contacts.page", { position: "69", createdSince: "2027-01-12T07:00:00.000Z" });
    expect(page).toMatchObject({ next: null, skipped: [], records: [{ externalId: "70", email: "ada@harborlane.example" }, { externalId: "71" }] });
    const body = JSON.parse(String(sent[0]!.init.body));
    expect([sent.length, sent[0]!.path]).toEqual([1, "/crm/objects/2026-09/contacts/search"]);
    expect(body).toMatchObject({ limit: 100, sorts: [{ propertyName: "hs_object_id", direction: "ASCENDING" }], filterGroups: [{ filters: [{ propertyName: "createdate", operator: "GTE", value: String(Date.parse("2027-01-12T07:00:00Z")) }, { propertyName: "hs_object_id", operator: "GT", value: "69" }] }] });
    const list = answerWith(() => json({ results: [] }));
    await connector.read("contacts.page", { position: null });
    expect(body.properties.join()).toBe(list[0]!.url.searchParams.get("properties"));
    answerWith(() => json({ results: Array.from({ length: 100 }, (_, i) => ({ id: String(100 + i), properties: PROPERTIES.contacts })) }));
    expect(await connector.read("contacts.page", { position: null, createdSince: "2027-01-12T07:00:00.000Z" })).toMatchObject({ next: "199" });
    answerWith(() => json({ results: [{ id: "71", properties: PROPERTIES.contacts }, { id: "70", properties: PROPERTIES.contacts }] }));
    await expect(connector.read("contacts.page", { position: null, createdSince: "2027-01-12T07:00:00.000Z" })).rejects.toMatchObject({ code: "tool_bad_answer" });
  });

  test("stops when HubSpot points to the same page again", async () => {
    answerWith(() => json({ results: [], paging: { next: { after: "5" } } }));
    await expect((await openDirect()).read("companies.page", { position: "5" })).rejects.toMatchObject({ code: "tool_bad_answer" });
  });
});

describe("fields that an owner picked", () => {
  const property = (name: string, type: string, more: object = {}) => ({ name, label: name.replaceAll("_", " "), type, fieldType: "text", hidden: false, calculated: false, ...more });
  const LIST = [
    property("territory", "enumeration", { label: "Territory", options: [{ value: "emea_1", label: "Europe" }, { value: "na", label: "North America" }] }), property("contract_end", "datetime"), property("seats", "number"), property("is_partner", "enumeration", { fieldType: "booleancheckbox" }),
    property("name", "string"), property("hs_score", "number", { calculated: true }), property("old", "string", { hidden: true }), property("health", "string", { dataSensitivity: "sensitive" }), property("main_contact_email", "string"), property("portal_password", "string"),
  ];
  const openWith = async (syncRulesJson: Json) => openConnector(context, { ...(await source("hubspot", "direct", { key: "pat-na1-made-up" })), syncRulesJson });
  const pick = (name: string, type: string) => ({ name, label: name, type });

  test("the list leaves out what is read anyway, hidden, worked out or sensitive, and warns about the rest", async () => {
    await addWorkspace();
    const sent = direct([], undefined, [], LIST);
    const { companies } = await (await openDirect()).read("fields", {});
    expect(companies.map(({ name, type, warning }) => [name, type, warning])).toEqual([["contract_end", "date", null], ["is_partner", "yesno", null], ["main_contact_email", "text", "personal"], ["portal_password", "text", "secret"], ["seats", "number", null], ["territory", "choice", null]]);
    expect(sent.map(({ path }) => path)).toEqual(["/crm/properties/2026-09/companies", "/crm/properties/2026-09/deals"]);
  });

  test("come in as their own value, the words of a list, and empty where they are empty", async () => {
    await addWorkspace();
    const company = (id: string, own: object) => ({ id, properties: { ...PROPERTIES.companies, country: "France", ...own } });
    const sent = direct([company("1", { territory: "emea_1;na", contract_end: "2027-06-01T02:00:00Z", seats: "40", is_partner: "true" }), company("2", { territory: null, contract_end: "", seats: "many", is_partner: null })], undefined, [], LIST);
    const rules = { companies: { region: pick("territory", "choice"), renewal: pick("contract_end", "date") }, extra: { companies: [pick("seats", "number"), pick("is_partner", "yesno")], deals: [] } };
    const page = await (await openWith(rules)).read("companies.page", { position: null });
    // A moment is the day it was where the company is.
    expect(page.records).toMatchObject([{ region: "Europe, North America", renewsOn: "2027-05-31", extra: { seats: 40, is_partner: true } }, { region: null, renewsOn: null, extra: null }]);
    expect(page.records[0]).not.toHaveProperty("contractStartsOn", expect.anything());
    expect(page.lacks).toBeUndefined();
    expect(sent.find(({ path }) => path.endsWith("/companies") && path.includes("objects"))!.url.searchParams.get("properties")).toContain("territory");
  });

  test("the reason is the one for how the deal ended, and a field that is gone is named and changes nothing", async () => {
    await addWorkspace();
    const closed = (id: string, won: string, more: object) => ({ id, createdAt: CREATED, properties: { ...PROPERTIES.deals, hs_is_closed: "true", hs_is_closed_won: won, closed_lost_reason: "Standard", ...more }, propertiesWithHistory: {} });
    direct([closed("1", "false", { why_lost: "Too slow" }), closed("2", "true", { why_lost: "Too slow" })], undefined, [], [property("why_lost", "string")]);
    const rules = { deals: { lostReason: pick("why_lost", "text"), wonReason: null } };
    expect((await (await openWith(rules)).read("deals.page", { position: null })).records.map(({ closeReason }) => closeReason)).toEqual(["Too slow", null]);
    direct([closed("1", "false", {})]);
    const page = await (await openWith(rules)).read("deals.page", { position: null });
    expect([page.records[0]!.closeReason, page.lacks]).toEqual([undefined, ["picked_deals"]]);
  });
});
