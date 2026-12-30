import { afterEach, describe, expect, test, vi } from "vitest";
import { openConnector, sameStage } from "../index.ts";
import { BAD_REF, connectorChecks, GOOD, PLANTED, type CrmObject, type Fault } from "../test-checks.ts";
import { addWorkspace, answerWith, context, json, onPlatform, source, TENANT, timeOut } from "../test-helpers.ts";
import type { ContactRecord, DealRecord } from "../types.ts";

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
const direct = (all: object[], fault?: Fault) => answerWith((sent) => {
  if (fault) return DIRECT[fault]();
  if (sent.path === "/crm/pipelines/2026-09/deals") return json({ results: [{ stages: [{ id: "contractsent", label: "Paperwork" }, { id: "88123", label: "Pilot running" }] }] });
  if (sent.method === "POST" && sent.path.endsWith("/search")) return json({ total: all.length, results: [] });
  const query = sent.url.searchParams;
  return listed(all, { limit: Number(query.get("limit")), after: query.get("after") ?? undefined, propertiesWithHistory: query.get("propertiesWithHistory") });
});
const VIA_PLATFORM: Record<Fault, () => Response> = {
  slow_down: () => json({ error: "rate_limited", message: "slow" }, 429, { "retry-after": "7" }), time_out: timeOut, wrong_key: () => json({ error: "unauthorized", message: "no" }, 401),
  no_permission: () => json({ error: "permission_denied", message: "no" }, 403),
};
const platform = (all: object[], fault?: Fault) => onPlatform((operation, args) => {
  if (fault) return VIA_PLATFORM[fault]();
  const wrapped = (response: Response) => response.json().then((data) => json({ data }));
  return operation.endsWith(".getMany") ? wrapped(listed(all, args)) : json({ data: { total: all.length, results: [] } });
});
const openDirect = async () => openConnector(context, await source("hubspot", "direct", { key: "pat-na1-made-up" }));
const openPlatform = async () => openConnector(context, await source("hubspot", "platform", { tenant: TENANT }));

connectorChecks({
  name: "HubSpot with a service key",
  open: async (object, fault) => (await addWorkspace(), direct(records(object), fault), openDirect()),
  faults: { slow_down: "tool_slow_down", time_out: "tool_timeout", wrong_key: "hubspot_key_wrong", no_permission: "hubspot_needs_contacts" },
});
connectorChecks({
  name: "HubSpot through the platform",
  open: async (object, fault) => (await addWorkspace(), await platform(records(object), fault), openPlatform()),
  faults: { slow_down: "tool_slow_down", time_out: "tool_timeout", wrong_key: "platform_key_wrong", no_permission: "platform_blocks_reading" },
});

const read = async <T>(object: "contacts" | "deals", raw: object, route: "direct" | "platform" = "direct"): Promise<T> => {
  if (route === "direct") direct([raw]);
  else await platform([raw]);
  const page = await (route === "direct" ? await openDirect() : await openPlatform()).read(`${object}.page`, { position: null });
  expect(page.skipped).toEqual([]);
  return page.records[0] as T;
};
const contact = (properties: object) => read<ContactRecord>("contacts", { id: "7", properties: { ...PROPERTIES.contacts, ...properties } });
const deal = (properties: object, extra: object = {}) => read<DealRecord>("deals", { id: "8", properties: { ...PROPERTIES.deals, ...properties }, ...extra });

const FULL_DEAL = {
  id: "8", createdAt: CREATED,
  properties: { ...PROPERTIES.deals, dealstage: "closedwon", hs_is_closed: "true", hs_is_closed_won: "true", closedate: "2026-06-02T02:15:00Z", hubspot_owner_id: "55", hs_analytics_source: "PAID_SEARCH" },
  propertiesWithHistory: {
    dealstage: [{ value: "closedwon", timestamp: "2026-06-01T10:00:00Z" }, { value: "contractsent", timestamp: "2026-05-10T10:00:00Z" }],
    amount: [{ value: "1500", timestamp: "2026-05-20T10:00:00Z" }, { value: "", timestamp: "2026-05-04T15:30:00Z" }],
    closedate: [{ value: "1780366500000", timestamp: "2026-05-11T10:00:00Z" }],
  },
  associations: { companies: { results: [{ id: "31", type: "deal_to_company_unlabeled" }, { id: "30", type: "deal_to_company" }] } },
};

describe("a HubSpot deal", () => {
  test("keeps every value, on both routes", async () => {
    await addWorkspace();
    const expected: DealRecord = {
      externalId: "8", name: "Harbor Lane, 40 seats", companyExternalId: "30", ownerRef: null, stage: "Closed won", amount: 150_000, currency: "USD", createdAt: CREATED,
      // Late evening on June 1 in New York is already June 2 in London.
      closedAt: "2026-06-02T02:15:00.000Z", closeDate: "2026-06-01", source: "Google Ads", isOpen: false, isWon: true,
      history: [
        { field: "amount", value: null, happenedAt: "2026-05-04T15:30:00.000Z" }, { field: "stage", value: "Contract sent", happenedAt: "2026-05-10T10:00:00.000Z" },
        { field: "close_date", value: "2026-06-01", happenedAt: "2026-05-11T10:00:00.000Z" }, { field: "amount", value: "150000", happenedAt: "2026-05-20T10:00:00.000Z" },
        { field: "stage", value: "Closed won", happenedAt: "2026-06-01T10:00:00.000Z" },
      ],
    };
    expect(await read<DealRecord>("deals", FULL_DEAL, "platform")).toEqual(expected);
    // With a key, the account's own name for a stage wins.
    expect(await read<DealRecord>("deals", FULL_DEAL, "direct")).toEqual({ ...expected, history: expected.history!.map((change) => (change.value === "Contract sent" ? { ...change, value: "Paperwork" } : change)) });
  });

  test("is open or won by HubSpot's own answer, not by the stage's name", async () => {
    await addWorkspace();
    expect(await deal({ dealstage: "closedwon", hs_is_closed: "false", hs_is_closed_won: "false", closedate: CREATED })).toMatchObject({ isOpen: true, isWon: false, closedAt: null });
    expect(await deal({ dealstage: "88123", hs_is_closed: "true", hs_is_closed_won: "true" })).toMatchObject({ stage: "Pilot running", isOpen: false, isWon: true });
    await platform([{ id: "8", properties: { ...PROPERTIES.deals, dealstage: "88123" } }]);
    expect((await (await openPlatform()).read("deals.page", { position: null })).records[0]).toMatchObject({ stage: "88123" });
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
    expect(await (await openDirect()).connect()).toEqual({ next: "ready" });
    expect(await (await openDirect()).status()).toEqual({ state: "connected" });
  });

  test("tells the daily limit apart from a short one, and waits out a locked or moving account", async () => {
    const failing = async (response: () => Response) => {
      answerWith(response);
      return (await openDirect()).read("companies.page", { position: null }).catch((error: unknown) => error);
    };
    expect(await failing(() => json({ policyName: "DAILY" }, 429))).toMatchObject({ name: "AppError", code: "tool_daily_limit" });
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

  test("stops when HubSpot points to the same page again", async () => {
    answerWith(() => json({ results: [], paging: { next: { after: "5" } } }));
    await expect((await openDirect()).read("companies.page", { position: "5" })).rejects.toMatchObject({ code: "tool_bad_answer" });
  });
});
