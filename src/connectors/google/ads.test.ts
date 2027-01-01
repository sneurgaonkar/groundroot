import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openConnector, tidyKey } from "../index.ts";
import { context, googleFile, json, onGoogle, source, type Sent } from "../test-helpers.ts";
import { DAY_METRICS } from "../tools.ts";
import type { ConnectionSettings, DayRecord } from "../types.ts";

beforeEach(() => void vi.useFakeTimers({ now: new Date("2026-06-15T12:00:00Z"), toFake: ["Date"] }));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

const choice = { id: "customers/1234567890", label: "Harbor Lane (123-456-7890)" };
const open = async (settings: ConnectionSettings = { choice }) => openConnector(context, await source("google_ads", "direct", { key: tidyKey("google_ads", await googleFile()), ...settings }));
const range = { position: null, from: "2026-06-10", to: "2026-06-14" };

const account = (more = {}) => ({ customer: { resourceName: "customers/1234567890", id: "1234567890", descriptiveName: "Harbor Lane", currencyCode: "USD", timeZone: "America/New_York", manager: false, ...more } });
const metrics = (dollars: number, clicks: number, conversions = 0) => ({ metrics: { costMicros: String(Math.round(dollars * 1e6)), clicks: String(clicks), conversions } });
const on = (date: string) => ({ segments: { date } });
const campaign = (date: string, name: string, dollars: number, clicks: number, conversions = 0) => ({ ...on(date), campaign: { resourceName: "x", name }, ...metrics(dollars, clicks, conversions) });
const keyword = (text: string) => ({ adGroupCriterion: { keyword: { text } } }), term = (searchTerm: string) => ({ searchTermView: { searchTerm } }), page = (unexpandedFinalUrl: string) => ({ landingPageView: { unexpandedFinalUrl } });

/** Answers by what is asked for: "account", "campaign", "settings", or a view with "top" for its largest ones. */
const answers = (by: Record<string, object[]>) => ({ body }: Sent) => {
  const query: string = body.query, view = / FROM (\w+)/.exec(query)![1]!;
  const kind = view === "customer" ? "account" : view === "campaign" ? (query.includes("segments.date") ? "campaign" : "settings") : query.includes("ORDER BY") ? `${view} top` : view;
  return json({ results: by[kind] ?? (kind === "account" ? [account()] : []), fieldMask: "x" });
};
const of = (records: DayRecord[], metric: string) => records.filter((one) => one.metric === metric).map((one) => [one.day, Object.values(one.dimensions)[0], one.value]);
const asked = (sent: Sent[]) => sent.filter((one) => one.url.host === "googleads.googleapis.com");

test("a day's spend is Google's own total to the cent, whatever it is split by", async () => {
  const sent = onGoogle(answers({
    campaign: [campaign("2026-06-12", "Brand", 10.005, 4, 1), campaign("2026-06-12", "Scheduling", 20.015, 6, 0.5), campaign("2026-06-13", "Scheduling", 0, 0)],
    "keyword_view top": [{ ...keyword("staff scheduling"), ...metrics(18, 5) }, { ...keyword("clinic's rota"), ...metrics(2, 1) }],
    keyword_view: [{ ...on("2026-06-12"), ...keyword("staff scheduling"), ...metrics(17.5, 5, 0.5) }, { ...on("2026-06-12"), ...keyword("clinic's rota"), ...metrics(2, 1) }],
    "search_term_view top": [{ ...term("scheduling software"), ...metrics(9, 2) }, { ...term("maya@quillmere.example"), ...metrics(8, 2) }, { ...term("call 555 010 9999"), ...metrics(7, 2) }],
    search_term_view: [{ ...on("2026-06-12"), ...term("scheduling software"), ...metrics(9, 2) }],
    "landing_page_view top": [{ ...page("https://harborlane.example/scheduling?utm_source=google&x=1"), ...metrics(9, 2) }, { ...page("https://harborlane.example/scheduling?x=2"), ...metrics(1, 1) }],
    landing_page_view: [{ ...on("2026-06-12"), ...page("https://harborlane.example/scheduling?utm_source=google&x=1"), ...metrics(9, 2) }, { ...on("2026-06-12"), ...page("https://harborlane.example/scheduling?x=2"), ...metrics(1, 1) }],
    settings: [{ campaign: { id: "7", name: "Brand", status: "ENABLED" }, campaignBudget: { amountMicros: "50000000" } }, { campaign: { id: "8", name: "Scheduling", status: "PAUSED" } }],
  }));
  const { records, settings, skipped, next } = await (await open()).read("days.page", range);
  expect(of(records, "ad_spend")).toEqual([["2026-06-12", "Brand", 1000.5], ["2026-06-12", "Scheduling", 2001.5]]);
  expect(of(records, "ad_clicks")).toEqual([["2026-06-12", "Brand", 4], ["2026-06-12", "Scheduling", 6]]);
  expect(of(records, "ad_leads")).toEqual([["2026-06-12", "Brand", 1], ["2026-06-12", "Scheduling", 0.5]]);
  expect(records.find((one) => one.metric === "ad_spend")).toMatchObject({ source: "google_ads", dimensions: { currency: "USD" }, isFinal: false });
  // Each split adds up to the 3,002 cents of that day.
  expect(of(records, "ad_keyword_spend")).toEqual([["2026-06-12", "staff scheduling", 1750], ["2026-06-12", "clinic's rota", 200], ["2026-06-12", "All others", 1052]]);
  expect(of(records, "ad_term_spend")).toEqual([["2026-06-12", "scheduling software", 900], ["2026-06-12", "All others", 2102]]);
  expect(of(records, "ad_page_spend")).toEqual([["2026-06-12", "harborlane.example/scheduling", 1000], ["2026-06-12", "All others", 2002]]);
  expect([of(records, "ad_keyword_clicks").at(-1), of(records, "ad_keyword_leads")]).toEqual([["2026-06-12", "All others", 4], [["2026-06-12", "staff scheduling", 0.5], ["2026-06-12", "All others", 1]]]);
  // What someone typed into a search can be an address or a phone number. Neither is ever kept.
  expect(JSON.stringify(records)).not.toMatch(/maya|555/);
  expect(settings).toEqual([{ day: "2026-06-15", source: "google_ads", campaignId: "7", name: "Brand", status: "running", budget: 5000, currency: "USD" }, { day: "2026-06-15", source: "google_ads", campaignId: "8", name: "Scheduling", status: "paused", budget: null, currency: null }]);
  expect([skipped, next]).toEqual([[], null]);
  expect(asked(sent).find((one) => one.body.query.includes("IN ('staff"))!.body.query).toContain("IN ('staff scheduling', 'clinic\\'s rota')");
  for (const record of records) expect(DAY_METRICS).toContain(record.metric);
  expect(asked(sent)[0]).toMatchObject({ method: "POST" });
  expect(asked(sent)[0]!.url.href).toBe("https://googleads.googleapis.com/v26/customers/1234567890/googleAds:search");
});

test("money without cents, every part of a long answer, and a month at a time", async () => {
  const sent = onGoogle(({ body }) => {
    const query: string = body.query;
    if (query.includes("FROM customer")) return json({ results: [account({ currencyCode: "JPY" })] });
    if (query.includes("FROM campaign WHERE segments")) return body.pageToken ? json({ results: [campaign("2026-04-02", "B", 300, 1)] }) : json({ results: [campaign("2026-04-01", "A", 1200, 3)], nextPageToken: "two" });
    return json({});
  });
  const first = await (await open()).read("days.page", { position: null, from: "2026-04-01", to: "2026-06-14" });
  expect([of(first.records, "ad_spend"), first.next, first.settings]).toEqual([[["2026-04-01", "A", 1200], ["2026-04-02", "B", 300]], "2026-05-01", undefined]);
  expect(first.records[0]).toMatchObject({ isFinal: true, dimensions: { currency: "JPY" } });
  await (await open()).read("days.page", { position: "2026-05-31", from: "2026-04-01", to: "2026-06-14" });
  expect(asked(sent).filter((one) => one.body.query.includes("BETWEEN '2026-05-31' AND '2026-06-14'"))).toHaveLength(2);
  await expect((await open({})).read("days.page", range)).rejects.toMatchObject({ code: "tool_choice_missing" });
});

test("lists the accounts that let the key in, without managers and closed ones", async () => {
  onGoogle(({ url, method }) => {
    if (url.pathname.endsWith("listAccessibleCustomers")) { expect(method).toBe("GET"); return json({ resourceNames: ["customers/1234567890", "customers/2", "customers/3"] }); }
    if (url.pathname.includes("/2/")) return json({ results: [account({ id: "2", manager: true })] });
    if (url.pathname.includes("/3/")) return json({ error: { code: 403, details: [{ errors: [{ errorCode: { authorizationError: "CUSTOMER_NOT_ENABLED" } }] }] } }, 403);
    return json({ results: [account()] });
  });
  expect(await (await open({})).read("choices", {})).toEqual([choice]);
});

test("each refusal says what to do, and an address in no account yet is no broken key", async () => {
  const google = (status: number, errorCode: object, message = "") => () => json({ error: { code: status, message, details: [{ errors: [{ errorCode, message }] }] } }, status);
  onGoogle(google(401, { authenticationError: "NOT_ADS_USER" }));
  expect(await (await open({})).read("choices", {})).toEqual([]);
  await (await open({})).connect();
  for (const [status, errorCode, message, code] of [
    [403, { authorizationError: "CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION" }, "", "google_ads_not_approved"], [403, { authorizationError: "USER_PERMISSION_DENIED" }, "", "google_no_access_ads"],
    [403, {}, "Google Ads API has not been used in project 1 before or it is disabled.", "google_api_off_ads"], [401, {}, "", "google_key_revoked"],
  ] as const) {
    vi.restoreAllMocks();
    onGoogle(google(status, errorCode, message));
    expect(await (await open()).status(), code).toEqual({ state: "broken", code });
  }
  vi.restoreAllMocks();
  onGoogle(google(429, { quotaError: "RESOURCE_EXHAUSTED" }, "Number of operations for explorer access"));
  await expect((await open()).read("days.page", range)).rejects.toMatchObject({ code: "tool_daily_limit" });
});
