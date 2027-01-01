import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DAY_METRICS } from "../tools.ts";
import { openConnector, tidyKey } from "../index.ts";
import { context, googleFile, json, onGoogle, source, type Sent } from "../test-helpers.ts";
import type { ConnectionSettings, DayRecord, ToolKind } from "../types.ts";

beforeEach(() => void vi.useFakeTimers({ now: new Date("2026-06-15T12:00:00Z"), toFake: ["Date"] }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const open = async (kind: ToolKind, settings: ConnectionSettings) => openConnector(context, await source(kind, "direct", { key: tidyKey(kind, await googleFile()), ...settings }));
const find = (records: DayRecord[], day: string, metric: string, dimensions: Record<string, string>) =>
  records.find((record) => record.day === day && record.metric === metric && JSON.stringify(record.dimensions) === JSON.stringify(dimensions));

/** A live view of what was asked, without the sign-ins. */
const reports = (sent: Sent[]) => new Proxy([] as Sent[], { get: (_, key) => { const list = sent.filter((one) => one.url.host !== "oauth2.googleapis.com"); const value = Reflect.get(list, key); return typeof value === "function" ? value.bind(list) : value; } });

describe("Google Analytics", () => {
  const settings = { choice: { id: "properties/123", label: "Website" } };
  const row = (date: string, channel: string, sessions: string, keyEvents: string) => ({ dimensionValues: [{ value: date }, { value: channel }], metricValues: [{ value: sessions }, { value: keyEvents }] });

  /** Answers by what is asked for: the split's name, "top" for the list of pages, or "people". */
  const answers = (by: Record<string, object[]>) => ({ body }: Sent) => {
    const names = (body?.dimensions ?? []).map((one: { name: string }) => one.name);
    const rows = by[names.length === 2 ? names[1] : names[0] === "landingPage" ? "top" : "people"] ?? [];
    return json({ rowCount: rows.length, metadata: { timeZone: "America/New_York" }, rows });
  };
  const days = { position: null, from: "2026-06-10", to: "2026-06-14" };

  test("adds Google's channels up into ours and leaves the last days open", async () => {
    onGoogle(answers({ sessionDefaultChannelGroup: [
      row("20260612", "Paid Search", "10", "1"), row("20260612", "Paid Shopping", "5", "2"), row("20260613", "Direct", "7", "0"), row("20260614", "Unassigned", "3", "0"), row("20260613", "Direct", "many", "0"),
    ] }));
    const page = await (await open("google_analytics", settings)).read("days.page", days);
    expect(find(page.records, "2026-06-12", "sessions", { channel: "Google Ads" })).toMatchObject({ value: 15, isFinal: true, source: "google_analytics" });
    expect(find(page.records, "2026-06-12", "key_events", { channel: "Google Ads" })).toMatchObject({ value: 3 });
    expect(find(page.records, "2026-06-13", "key_events", { channel: "Direct" })).toMatchObject({ value: 0, isFinal: false });
    expect(find(page.records, "2026-06-14", "sessions", { channel: "Other" })).toMatchObject({ value: 3, isFinal: false });
    // A number that can't be read spoils its own total, and is never counted as zero.
    expect(find(page.records, "2026-06-13", "sessions", { channel: "Direct" })).toBeUndefined();
    expect(page).toMatchObject({ skipped: [{ ref: "2026-06-13" }], next: null });
    for (const record of page.records) expect(DAY_METRICS).toContain(record.metric);
  });

  test("visits from AI assistants get a channel of their own from the given day on, by where they came from", async () => {
    const triple = (date: string, channel: string, third: string, sessions: string, keyEvents: string) => ({ dimensionValues: [{ value: date }, { value: channel }, { value: third }], metricValues: [{ value: sessions }, { value: keyEvents }] });
    const asked: any[] = [];
    onGoogle((sent) => {
      const names = (sent.body?.dimensions ?? []).map((one: { name: string }) => one.name);
      if (names.length < 3) return answers({ sessionDefaultChannelGroup: [
        row("20260611", "Referral", "50", "2"), row("20260612", "Referral", "40", "4"), row("20260612", "AI Assistant", "9", "0"), row("20260612", "Unassigned", "6", "1"), row("20260612", "Paid Other", "5", "1"), row("20260613", "Direct", "3", "0"),
      ] })(sent);
      asked.push(sent.body);
      const rows = names[2] === "sessionSource"
        ? [triple("20260612", "Referral", "www.Perplexity.ai", "12", "1"), triple("20260612", "AI Assistant", "chatgpt.com", "7", "0"), triple("20260612", "AI Assistant", "newcomer.example", "2", "0"), triple("20260612", "Unassigned", "chatgpt.com", "6", "1"), triple("20260612", "Paid Other", "chatgpt.com", "5", "1"), triple("20260612", "Referral", "chatgpt.com.evil.example", "9", "0")]
        : [triple("20260612", "Referral", "/pricing", "12", "1"), triple("20260612", "AI Assistant", "/", "9", "0"), triple("20260612", "Unassigned", "(not set)", "6", "1"), triple("20260612", "Paid Other", "/ad", "5", "1")];
      return json({ rowCount: rows.length, rows });
    });
    const { records } = await (await open("google_analytics", settings)).read("days.page", { ...days, assistantsFrom: "2026-06-12" });
    const of = (metric: string, day: string) => Object.fromEntries(records.filter((one) => one.metric === metric && one.day === day).map((one) => [Object.values(one.dimensions)[0], one.value]));
    expect(of("sessions", "2026-06-11")).toEqual({ Referral: 50 }); // the day before stays as it was
    expect(of("sessions", "2026-06-12")).toEqual({ Referral: 28, Other: 0, "Other ads": 5, "AI assistants": 27 });
    expect(of("key_events", "2026-06-12")).toMatchObject({ Referral: 3, Other: 0, "Other ads": 1, "AI assistants": 2 });
    expect(of("ai_sessions", "2026-06-12")).toEqual({ Perplexity: 12, ChatGPT: 13, "All others": 2 });
    expect(of("ai_page_sessions", "2026-06-12")).toEqual({ "/pricing": 12, "/": 9, "All others": 6 });
    expect(of("ai_page_key_events", "2026-06-12")).toEqual({ "/pricing": 1, "All others": 1 });
    // A day without such a visit says so, and the day before the first one says nothing.
    expect([of("ai_sessions", "2026-06-13"), of("ai_sessions", "2026-06-11")]).toEqual([{ "All others": 0 }, {}]);
    expect(asked.map((one) => one.dateRanges)).toEqual([[{ startDate: "2026-06-12", endDate: "2026-06-14" }], [{ startDate: "2026-06-12", endDate: "2026-06-14" }]]);
    const pattern = new RegExp(asked[0].dimensionFilter.orGroup.expressions[0].filter.stringFilter.value, "i");
    expect(["chatgpt.com", "www.perplexity.ai", "claude.ai"].every((one) => pattern.test(one)) && !["chatgpt.com.evil.example", "google", "copilotx"].some((one) => pattern.test(one))).toBe(true);
  });

  test("pages and devices add up to the day, with one row for the rest", async () => {
    const top = ["/", "/pricing", "(not set)", "(other)", "", "/thanks/maya@quillmere.example", `/${"a".repeat(300)}`].map((value) => ({ dimensionValues: [{ value }], metricValues: [{ value: "9" }] }));
    const sent = reports(onGoogle(answers({
      sessionDefaultChannelGroup: [row("20260612", "Direct", "60", "3"), row("20260612", "Organic Search", "40", "1")],
      deviceCategory: [row("20260612", "desktop", "70", "2"), row("20260612", "mobile", "20", "1"), row("20260612", "smart tv", "4", "0")],
      top, landingPage: [row("20260612", "/", "50", "2"), row("20260612", "/pricing", "30", "0")],
      people: [{ dimensionValues: [{ value: "20260612" }], metricValues: [{ value: "410" }, { value: "1300" }] }],
    })));
    const { records } = await (await open("google_analytics", settings)).read("days.page", days);
    const of = (metric: string) => records.filter((one) => one.metric === metric).map((one) => [Object.values(one.dimensions)[0], one.value]);
    // 10 of the 100 visits came on something else, or were kept back by Google.
    expect(of("device_sessions")).toEqual([["Computer", 70], ["Phone", 20], ["All others", 10]]);
    expect(of("page_sessions")).toEqual([["/", 50], ["/pricing", 30], ["All others", 20]]);
    expect(of("page_key_events")).toEqual([["/", 2], ["All others", 2]]);
    // Different people can't be added up, so Google's own counts of 7 and 28 days are kept as they are.
    expect([of("visitors_7_days"), of("visitors_28_days")]).toEqual([[[undefined, 410]], [[undefined, 1300]]]);
    expect(sent.length).toBe(5);
    expect(sent[2]!.body.dateRanges).toEqual([{ startDate: "2026-05-18", endDate: "2026-06-14" }]);
    expect(sent[3]!.body.dimensionFilter.filter).toEqual({ fieldName: "landingPage", inListFilter: { values: ["/", "/pricing"], caseSensitive: true } });
    expect(sent[4]!.body).toMatchObject({ dimensions: [{ name: "date" }], metrics: [{ name: "active7DayUsers" }, { name: "active28DayUsers" }] });
  });

  test("parts that Google estimates above the day leave no negative rest", async () => {
    onGoogle(answers({ sessionDefaultChannelGroup: [row("20260612", "Direct", "100", "0")], deviceCategory: [row("20260612", "desktop", "101", "0")] }));
    const { records } = await (await open("google_analytics", settings)).read("days.page", days);
    expect(records.filter((one) => one.metric === "device_sessions").map((one) => one.value)).toEqual([101]);
  });

  test("asks for 13 months in five questions, and carries on from any of them", async () => {
    const sent = reports(onGoogle(() => json({})));
    const range = { from: "2025-05-15", to: "2026-06-14" };
    let position: string | null = null;
    do position = (await (await open("google_analytics", settings)).read("days.page", { position, ...range })).next;
    while (position);
    const asked = sent.map((request) => request.body.dateRanges[0]);
    expect(asked).toHaveLength(5);
    expect([sent[0]!.method, sent[0]!.url.href, sent[0]!.headers.get("authorization")]).toEqual(["POST", "https://analyticsdata.googleapis.com/v1beta/properties/123:runReport", "Bearer made-up-token"]);
    expect([asked[0].startDate, asked[0].endDate, asked[1].startDate, asked[4].endDate]).toEqual(["2025-05-15", "2025-08-12", "2025-08-13", "2026-06-14"]);
    // A place saved long ago, before the days that are wanted now.
    expect(await (await open("google_analytics", settings)).read("days.page", { position: "2020-01-01", from: "2026-06-10", to: "2026-06-12" })).toMatchObject({ next: null });
    expect(sent.at(-1)!.body.dateRanges).toEqual([{ startDate: "2026-06-10", endDate: "2026-06-12" }]);
  });

  test("refuses a cut answer, and says when nothing is picked", async () => {
    onGoogle(() => json({ rowCount: 10_500, rows: [row("20260612", "Direct", "1", "0")] }));
    const days = { position: null, from: "2026-06-10", to: "2026-06-12" };
    await expect((await open("google_analytics", settings)).read("days.page", days)).rejects.toMatchObject({ code: "tool_bad_answer" });
    await expect((await open("google_analytics", {})).read("days.page", days)).rejects.toMatchObject({ code: "tool_choice_missing" });
  });

  test("lists every property, over all pages", async () => {
    onGoogle((sent) => {
      expect(sent.url.href).toMatch(/^https:\/\/analyticsadmin\.googleapis\.com\/v1beta\/accountSummaries\?pageSize=200/);
      return json(sent.url.searchParams.get("pageToken")
        ? { accountSummaries: [{ displayName: "Harbor Lane", propertySummaries: [{ property: "properties/2", displayName: "Shop" }] }, { displayName: "Empty" }] }
        : { accountSummaries: [{ displayName: "Harbor Lane", propertySummaries: [{ property: "properties/1", displayName: "Website" }] }], nextPageToken: "two" });
    });
    expect(await (await open("google_analytics", {})).read("choices", {})).toEqual([{ id: "properties/1", label: "Website (Harbor Lane)" }, { id: "properties/2", label: "Shop (Harbor Lane)" }]);
  });
});

describe("Google Search Console", () => {
  const choice = { id: "sc-domain:harborlane.example", label: "harborlane.example" };
  const days = { position: null, from: "2026-06-01", to: "2026-06-14" };
  const answer = (rows: [string, number, number][], metadata = {}) => json({ rows: rows.map(([day, clicks, impressions]) => ({ keys: [day], clicks, impressions })), metadata });

  test("splits by the owner's words, and gives the rest to the other searches", async () => {
    const sent = reports(onGoogle(({ body }) => (body.dimensionFilterGroups ? answer([["2026-06-05", 12, 40]]) : answer([["2026-06-05", 30, 400], ["2026-06-06", 5, 50], ["2026-06-10", 1, 2], ["2026-06-13", 1, 2]], { first_incomplete_date: "2026-06-09" }))));
    const page = await (await open("search_console", { choice, brandWords: ["Harbor Lane", " harborlane.example ", ""] })).read("days.page", days);
    const value = (day: string, metric: string, brand: string) => find(page.records, day, metric, { brand });
    expect(["yes", "no"].map((brand) => value("2026-06-05", "search_clicks", brand)?.value)).toEqual([12, 18]);
    expect(["yes", "no"].map((brand) => value("2026-06-05", "search_impressions", brand)?.value)).toEqual([40, 360]);
    expect(["yes", "no"].map((brand) => value("2026-06-06", "search_clicks", brand)?.value)).toEqual([0, 5]);
    // June 10 is past the usual three days, but Google says that it isn't done yet.
    expect(["2026-06-06", "2026-06-10", "2026-06-13"].map((day) => value(day, "search_clicks", "no")?.isFinal)).toEqual([true, false, false]);
    expect(sent).toHaveLength(2);
    expect(sent[0]!.url.href).toBe("https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aharborlane.example/searchAnalytics/query");
    expect(sent[0]!.body).toEqual({ startDate: "2026-06-01", endDate: "2026-06-14", dimensions: ["date"], dataState: "all", rowLimit: 1000 });
    expect(sent[1]!.body.dimensionFilterGroups[0].filters[0].expression).toBe("(?i)(Harbor Lane|harborlane\\.example)");
  });

  test("without words it doesn't guess", async () => {
    const sent = reports(onGoogle(() => answer([["2026-06-05", 30, 400]])));
    const page = await (await open("search_console", { choice })).read("days.page", days);
    expect(page.records.map((record) => [record.metric, record.dimensions, record.value])).toEqual([["search_clicks", { brand: "unknown" }, 30], ["search_impressions", { brand: "unknown" }, 400]]);
    expect(sent).toHaveLength(1);
  });

  test("a week comes in three questions, whole, and without what may name a person", async () => {
    const asked = reports(onGoogle(({ body }) => {
      const rows: Record<string, unknown[]> = {
        page: [["https://harborlane.example/guides/a", 9, 200, 4], ["https://harborlane.example/guides/a?utm=x#top", 1, 100, 10], ["https://harborlane.example/u/maya@quillmere.example", 5, 50, 2]],
        query: [["harbor lane", 6, 60, 1], ["shift plan 2026 2027", 2, 90, 12.4], ["call 202-555-0142", 3, 9, 1], ["maya@quillmere.example", 3, 9, 1]],
        "page,query": [["https://harborlane.example/guides/a", "shift plan 2026 2027", 2, 90, 12.4]],
      };
      return json({ rows: rows[body.dimensions.join()]!.map((row) => { const one = row as (string | number)[]; return { keys: one.slice(0, -3), clicks: one.at(-3), impressions: one.at(-2), position: one.at(-1) }; }) });
    }));
    const connector = await open("search_console", { choice, brandWords: ["Harbor"] });
    const first = await connector.read("searches.page", { position: null, from: "2026-06-01", to: "2026-06-14" });
    expect(first.records.map(({ page, query, clicks, impressions, position, isBrand }) => [page, query, clicks, impressions, position, isBrand])).toEqual([
      ["https://harborlane.example/guides/a", "", 10, 300, 6, false], ["", "harbor lane", 6, 60, 1, true], ["", "shift plan 2026 2027", 2, 90, 12.4, false], ["https://harborlane.example/guides/a", "shift plan 2026 2027", 2, 90, 12.4, false],
    ]);
    expect(first).toMatchObject({ next: "2026-06-08", skipped: [] });
    expect(asked).toHaveLength(3);
    expect(asked[2]!.body).toEqual({ startDate: "2026-06-01", endDate: "2026-06-07", dimensions: ["page", "query"], dataState: "all", rowLimit: 10_000 });
    const second = await connector.read("searches.page", { position: first.next, from: "2026-06-01", to: "2026-06-14" });
    expect(second.next).toBeNull();
    // June 7 is long over, and June 14 can still change.
    expect([first.records[0]!.isFinal, second.records[0]!.isFinal]).toEqual([true, false]);
  });

  test("looks up one page in Google's index, and never one of another website", async () => {
    const found = (more: object) => ({ inspectionResult: { indexStatusResult: { verdict: "NEUTRAL", robotsTxtState: "ALLOWED", indexingState: "INDEXING_ALLOWED", pageFetchState: "SUCCESSFUL", ...more } } });
    let next: object = {};
    const sent = onGoogle(() => json(next));
    const connector = await open("search_console", { choice });
    const read = async (answer: object, page = "https://harborlane.example/for/dentists") => { next = answer; return (await connector.read("index.page", { page }))?.state ?? null; };
    expect(await read(found({ verdict: "PASS", coverageState: "Submitted and indexed" }))).toBe("indexed");
    expect(sent.at(-1)).toMatchObject({ method: "POST", body: { inspectionUrl: "https://harborlane.example/for/dentists", siteUrl: choice.id, languageCode: "en-US" } });
    expect(`${sent.at(-1)!.url.host}${sent.at(-1)!.path}`).toBe("searchconsole.googleapis.com/v1/urlInspection/index:inspect");
    const kinds: [object, string][] = [
      [{ coverageState: "Crawled - currently not indexed" }, "seen"], [{ coverageState: "Discovered - currently not indexed", pageFetchState: "PAGE_FETCH_STATE_UNSPECIFIED" }, "waiting"], [{ coverageState: "URL is unknown to Google" }, "unknown"],
      [{ indexingState: "BLOCKED_BY_META_TAG" }, "blocked"], [{ robotsTxtState: "DISALLOWED" }, "blocked"], [{ pageFetchState: "NOT_FOUND" }, "blocked"], [{ coverageState: "Alternate page with proper canonical tag" }, "left_out"],
      // A sentence alone never puts a page in the index.
      [{ coverageState: "Indexed, in new words" }, "unclear"], [{ verdict: "VERDICT_UNSPECIFIED" }, "unclear"],
    ];
    for (const [answer, state] of kinds) expect(await read(found(answer)), JSON.stringify(answer)).toBe(state);
    const before = sent.length;
    expect([await read({}, "https://other.example/a"), await read({}, "https://notharborlane.example/a")]).toEqual([null, null]);
    expect(sent).toHaveLength(before);
    await expect(read({ error: "x" })).rejects.toMatchObject({ code: "tool_bad_answer" });
    onGoogle(() => json({ error: { code: 429, message: "Quota exceeded for quota metric 'Inspection requests' and limit 'per day'" } }, 429));
    await expect((await open("search_console", { choice })).read("index.page", { page: "https://harborlane.example/a" })).rejects.toMatchObject({ code: "tool_daily_limit" });
  });

  test("lists only websites that can be read", async () => {
    onGoogle(() => json({ siteEntry: [{ siteUrl: choice.id, permissionLevel: "siteOwner" }, { siteUrl: "https://shop.harborlane.example/", permissionLevel: "siteFullUser" }, { siteUrl: "https://other.example/", permissionLevel: "siteUnverifiedUser" }] }));
    expect(await (await open("search_console", {})).read("choices", {})).toEqual([{ id: choice.id, label: "harborlane.example (whole domain)" }, { id: "https://shop.harborlane.example/", label: "https://shop.harborlane.example/" }]);
  });
});

describe("connecting and checking", () => {
  const off = (reason: string) => json({ error: { code: 403, status: "PERMISSION_DENIED", message: "Google Analytics Data API has not been used in project 1 before or it is disabled.", details: [{ reason }] } }, 403);
  const denied = () => json({ error: { code: 403, message: "User does not have sufficient permissions for this property." } }, 403);

  test("Analytics needs both of its services turned on, and says so before anything is saved", async () => {
    const connector = await open("google_analytics", {});
    const sent = onGoogle(() => json({}));
    await connector.connect();
    expect(sent.map((one) => `${one.method} ${one.url.host}${one.path}`)).toEqual(["POST oauth2.googleapis.com/token", "GET analyticsadmin.googleapis.com/v1beta/accountSummaries", "GET analyticsdata.googleapis.com/v1beta/properties/0/metadata"]);
    for (const host of ["analyticsadmin", "analyticsdata"]) {
      onGoogle(({ url }) => (url.host.startsWith(host) ? off("SERVICE_DISABLED") : json({})));
      await expect((await open("google_analytics", {})).connect(), host).rejects.toMatchObject({ code: "google_api_off_analytics" });
    }
    // Not being let in yet is no reason to refuse a key: the next step shows how.
    onGoogle(({ url }) => (url.host.startsWith("analyticsdata") ? denied() : json({})));
    await (await open("google_analytics", {})).connect();
  });

  test("Search Console names its own service and its own place to be let in", async () => {
    onGoogle(() => json({ error: { errors: [{ reason: "accessNotConfigured" }], code: 403 } }, 403));
    await expect((await open("search_console", {})).connect()).rejects.toMatchObject({ code: "google_api_off_search" });
    onGoogle(() => json({ error: { errors: [{ reason: "forbidden" }], code: 403 } }, 403));
    expect(await (await open("search_console", { choice: { id: "https://harborlane.example/", label: "x" } })).status()).toEqual({ state: "broken", code: "google_no_access_search" });
  });

  test("the state follows the picked website, not only the key", async () => {
    const choice = { id: "properties/123", label: "Website" };
    const sent = onGoogle(() => json({}));
    expect(await (await open("google_analytics", { choice })).status()).toEqual({ state: "connected" });
    expect(sent.at(-1)!.body.dateRanges).toEqual([{ startDate: "2026-06-12", endDate: "2026-06-12" }]);
    onGoogle(denied);
    expect(await (await open("google_analytics", { choice })).status()).toEqual({ state: "broken", code: "google_no_access_analytics" });
    // A used-up limit is about today, not about the connection.
    onGoogle(() => json({ error: { message: "Exhausted property tokens per day." } }, 429));
    expect(await (await open("google_analytics", { choice })).status()).toEqual({ state: "connected" });
  });

  test("one connector signs in once, and again only after 50 minutes or a failure", async () => {
    const connector = await open("search_console", {});
    const sent = onGoogle(() => json({}));
    const signIns = () => sent.filter((one) => one.url.host === "oauth2.googleapis.com").length;
    await connector.read("choices", {});
    await connector.read("choices", {});
    expect(signIns()).toBe(1);
    vi.setSystemTime(Date.now() + 51 * 60_000);
    await connector.read("choices", {});
    expect(signIns()).toBe(2);
  });

  test.each<[string, () => Response, string, string]>([
    ["a website that is gone", () => json({}, 404), "AppError", "tool_choice_gone"],
    ["a question it doesn't accept", () => json({}, 400), "AppError", "tool_refused"],
    ["a token it doesn't accept", () => json({}, 401), "AppError", "google_key_revoked"],
    ["too many at once", () => json({}, 429, { "retry-after": "7" }), "TryAgain", "tool_slow_down"],
    ["a day's limit", () => json({ error: { message: "Exhausted property tokens per day." } }, 429), "AppError", "tool_daily_limit"],
    ["a quota that calls itself 403", () => json({ error: { errors: [{ reason: "quotaExceeded" }] } }, 403), "TryAgain", "tool_slow_down"],
    ["a bad moment", () => json({}, 503), "TryAgain", "tool_unavailable"],
    ["an unreadable answer", () => new Response("<html>"), "AppError", "tool_bad_answer"],
    ["another address", () => new Response(null, { status: 302, headers: { location: "https://elsewhere.example" } }), "AppError", "tool_refused"],
  ])("%s has its own code", async (_name, answer, name, code) => {
    onGoogle(answer);
    await expect((await open("search_console", {})).read("choices", {})).rejects.toMatchObject({ name, code });
  });
});
