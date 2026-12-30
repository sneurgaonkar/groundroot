import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DAY_METRICS } from "../tools.ts";
import { openConnector } from "../index.ts";
import { context, json, onPlatform, source, TENANT } from "../test-helpers.ts";
import type { ConnectionSettings, DayRecord, ToolKind } from "../types.ts";

beforeEach(() => void vi.useFakeTimers({ now: new Date("2026-06-15T12:00:00Z"), toFake: ["Date"] }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const open = async (kind: ToolKind, settings: ConnectionSettings) => openConnector(context, await source(kind, "platform", { tenant: TENANT, ...settings }));
const find = (records: DayRecord[], day: string, metric: string, dimensions: Record<string, string>) =>
  records.find((record) => record.day === day && record.metric === metric && JSON.stringify(record.dimensions) === JSON.stringify(dimensions));

describe("Google Analytics", () => {
  const settings = { choice: { id: "properties/123", label: "Website" } };
  const row = (date: string, channel: string, sessions: string, keyEvents: string) => ({ dimensionValues: [{ value: date }, { value: channel }], metricValues: [{ value: sessions }, { value: keyEvents }] });

  test("adds Google's channels up into ours and leaves the last days open", async () => {
    await onPlatform(() => json({ data: { rowCount: 5, metadata: { timeZone: "America/New_York" }, rows: [
      row("20260612", "Paid Search", "10", "1"), row("20260612", "Paid Shopping", "5", "2"), row("20260613", "Direct", "7", "0"), row("20260614", "Unassigned", "3", "0"), row("20260613", "Direct", "many", "0"),
    ] } }));
    const page = await (await open("google_analytics", settings)).read("days.page", { position: null, from: "2026-06-10", to: "2026-06-14" });
    expect(find(page.records, "2026-06-12", "sessions", { channel: "Google Ads" })).toMatchObject({ value: 15, isFinal: true, source: "google_analytics" });
    expect(find(page.records, "2026-06-12", "key_events", { channel: "Google Ads" })).toMatchObject({ value: 3 });
    expect(find(page.records, "2026-06-13", "key_events", { channel: "Direct" })).toMatchObject({ value: 0, isFinal: false });
    expect(find(page.records, "2026-06-14", "sessions", { channel: "Other" })).toMatchObject({ value: 3, isFinal: false });
    // A number that can't be read spoils its own total, and is never counted as zero.
    expect(find(page.records, "2026-06-13", "sessions", { channel: "Direct" })).toBeUndefined();
    expect(page).toMatchObject({ skipped: [{ ref: "2026-06-13" }], next: null });
    for (const record of page.records) expect(DAY_METRICS).toContain(record.metric);
  });

  test("asks for 13 months in five questions, and carries on from any of them", async () => {
    const sent = await onPlatform(() => json({ data: {} }));
    const range = { from: "2025-05-15", to: "2026-06-14" };
    let position: string | null = null;
    do position = (await (await open("google_analytics", settings)).read("days.page", { position, ...range })).next;
    while (position);
    const asked = sent.map((request) => request.body.args.dateRanges[0]);
    expect(asked).toHaveLength(5);
    expect([asked[0].startDate, asked[0].endDate, asked[1].startDate, asked[4].endDate]).toEqual(["2025-05-15", "2025-08-12", "2025-08-13", "2026-06-14"]);
    // A place saved long ago, before the days that are wanted now.
    expect(await (await open("google_analytics", settings)).read("days.page", { position: "2020-01-01", from: "2026-06-10", to: "2026-06-12" })).toMatchObject({ next: null });
    expect(sent.at(-1)!.body.args.dateRanges).toEqual([{ startDate: "2026-06-10", endDate: "2026-06-12" }]);
  });

  test("refuses a cut answer, and says when nothing is picked", async () => {
    await onPlatform(() => json({ data: { rowCount: 10_500, rows: [row("20260612", "Direct", "1", "0")] } }));
    const days = { position: null, from: "2026-06-10", to: "2026-06-12" };
    await expect((await open("google_analytics", settings)).read("days.page", days)).rejects.toMatchObject({ code: "tool_bad_answer" });
    await expect((await open("google_analytics", {})).read("days.page", days)).rejects.toMatchObject({ code: "tool_choice_missing" });
  });

  test("lists every property, over all pages", async () => {
    await onPlatform((operation, args) => {
      expect(operation).toBe("accounts.listSummaries");
      return json({ data: args.pageToken
        ? { accountSummaries: [{ displayName: "Harbor Lane", propertySummaries: [{ property: "properties/2", displayName: "Shop" }] }, { displayName: "Empty" }] }
        : { accountSummaries: [{ displayName: "Harbor Lane", propertySummaries: [{ property: "properties/1", displayName: "Website" }] }], nextPageToken: "two" } });
    });
    expect(await (await open("google_analytics", {})).read("choices", {})).toEqual([{ id: "properties/1", label: "Website (Harbor Lane)" }, { id: "properties/2", label: "Shop (Harbor Lane)" }]);
  });
});

describe("Google Search Console", () => {
  const choice = { id: "sc-domain:harborlane.example", label: "harborlane.example" };
  const days = { position: null, from: "2026-06-01", to: "2026-06-14" };
  const answer = (rows: [string, number, number][], metadata = {}) => json({ data: { rows: rows.map(([day, clicks, impressions]) => ({ keys: [day], clicks, impressions })), metadata } });

  test("splits by the owner's words, and gives the rest to the other searches", async () => {
    const sent = await onPlatform((_operation, args) => (args.dimensionFilterGroups ? answer([["2026-06-05", 12, 40]]) : answer([["2026-06-05", 30, 400], ["2026-06-06", 5, 50], ["2026-06-10", 1, 2], ["2026-06-13", 1, 2]], { firstIncompleteDate: "2026-06-09" })));
    const page = await (await open("search_console", { choice, brandWords: ["Harbor Lane", " harborlane.example ", ""] })).read("days.page", days);
    const value = (day: string, metric: string, brand: string) => find(page.records, day, metric, { brand });
    expect(["yes", "no"].map((brand) => value("2026-06-05", "search_clicks", brand)?.value)).toEqual([12, 18]);
    expect(["yes", "no"].map((brand) => value("2026-06-05", "search_impressions", brand)?.value)).toEqual([40, 360]);
    expect(["yes", "no"].map((brand) => value("2026-06-06", "search_clicks", brand)?.value)).toEqual([0, 5]);
    // June 10 is past the usual three days, but Google says that it isn't done yet.
    expect(["2026-06-06", "2026-06-10", "2026-06-13"].map((day) => value(day, "search_clicks", "no")?.isFinal)).toEqual([true, false, false]);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.body.args.dimensionFilterGroups[0].filters[0].expression).toBe("(?i)(Harbor Lane|harborlane\\.example)");
  });

  test("without words it doesn't guess", async () => {
    const sent = await onPlatform(() => answer([["2026-06-05", 30, 400]]));
    const page = await (await open("search_console", { choice })).read("days.page", days);
    expect(page.records.map((record) => [record.metric, record.dimensions, record.value])).toEqual([["search_clicks", { brand: "unknown" }, 30], ["search_impressions", { brand: "unknown" }, 400]]);
    expect(sent).toHaveLength(1);
  });

  test("lists only websites that can be read", async () => {
    await onPlatform(() => json({ data: { siteEntry: [{ siteUrl: choice.id, permissionLevel: "siteOwner" }, { siteUrl: "https://shop.harborlane.example/", permissionLevel: "siteFullUser" }, { siteUrl: "https://other.example/", permissionLevel: "siteUnverifiedUser" }] } }));
    expect(await (await open("search_console", {})).read("choices", {})).toEqual([{ id: choice.id, label: "harborlane.example (whole domain)" }, { id: "https://shop.harborlane.example/", label: "https://shop.harborlane.example/" }]);
  });
});
