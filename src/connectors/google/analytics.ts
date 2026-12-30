// Google Analytics: visits and key actions by day, split by channel, landing
// page and device, and how many different people came.
import { z } from "zod";
import { addDays, daysBetween, localDay } from "../../core/dates.ts";
import { AppError } from "../../core/errors.ts";
import { AI_CHANNEL, assistantOf, isAssistantChannel, OTHER_ASSISTANT, SOURCE_PATTERN } from "../assistants.ts";
import { channelOf } from "../channels.ts";
import { reader } from "../reader.ts";
import { collect, expectShape } from "../records.ts";
import { REST } from "../tools.ts";
import { dayRecord, type Choice, type Connector, type ConnectionSettings, type DayRecord, type Page, type Reads } from "../types.ts";
import type { AskGoogle } from "./call.ts";

const DATA = "https://analyticsdata.googleapis.com/v1beta";
const ADMIN = "https://analyticsadmin.googleapis.com/v1beta";

// Seven questions cover 90 days, so a first sync of 26 weeks asks 21, far below
// the 200,000 tokens a property may use in a day:
// https://developers.google.com/analytics/devguides/reporting/data/v1/quotas
const DAYS_PER_PAGE = 90;
const MAX_ROWS = 10_000;
/** A website can have thousands of pages. The ones most people start on are saved one by one, and the rest as one row a day. */
export const PAGES_KEPT = 25;
/** The pages are picked by the visits of this many days, so that the list hardly changes from night to night. */
const PICKED_BY_DAYS = 28;
/** What a longer address says is of no use here. */
const LONGEST_PATH = 200;
/** Google keeps adding to a day for up to two days after it. */
const OPEN_DAYS = 2;

const report = z.object({
  rows: z.array(z.unknown()).optional(), rowCount: z.number().optional(),
  metadata: z.object({ timeZone: z.string().optional() }).nullish(),
});
const cell = z.object({ value: z.string() });
const dated = z.object({ value: z.string().regex(/^\d{8}$/) });
const row = z.object({ dimensionValues: z.tuple([dated, cell]), metricValues: z.tuple([cell, cell]) });
const peopleRow = z.object({ dimensionValues: z.tuple([dated]), metricValues: z.tuple([cell, cell]) });
const tripleRow = z.object({ dimensionValues: z.tuple([dated, cell, cell]), metricValues: z.tuple([cell, cell]) });
const pageRow = z.object({ dimensionValues: z.tuple([cell]) });
const summaries = z.object({
  accountSummaries: z.array(z.object({
    displayName: z.string().optional(),
    propertySummaries: z.array(z.object({ property: z.string().regex(/^properties\/\d+$/), displayName: z.string().optional() })).optional(),
  })).optional(),
  nextPageToken: z.string().optional(),
});

export function analyticsReads(ask: AskGoogle, settings: ConnectionSettings): Connector["read"] {
  return reader({ "days.page": (params) => readDays(ask, settings, params), choices: () => readProperties(ask), count: async () => null });
}

/**
 * The list of properties and the numbers come from two services, and the owner
 * turns on each of them. This asks the second one something that needs no
 * property, so that a missing one shows now and not in tonight's sync.
 */
export async function checkReports(ask: AskGoogle): Promise<void> {
  try {
    await ask(`${DATA}/properties/0/metadata`);
  } catch (error) {
    // The account may not be let in anywhere yet. That comes up when a property is picked.
    if (!(error instanceof AppError && error.code === "google_no_access_analytics")) throw error;
  }
}

/** A page is a run of days, and a position is the day it starts on, so it still works days later. */
async function readDays(ask: AskGoogle, settings: ConnectionSettings, { from, to, position, assistantsFrom }: Reads["days.page"]["params"]): Promise<Page<DayRecord>> {
  if (!settings.choice) throw new AppError("tool_choice_missing");
  const start = position && position > from ? position : from;
  if (start > to) return { records: [], skipped: [], next: null };
  const pageEnd = addDays(start, DAYS_PER_PAGE - 1);
  const end = pageEnd < to ? pageEnd : to;
  const property = settings.choice.id;
  const run = async (question: object, from = start) => expectShape(report, await ask(`${DATA}/${property}:runReport`, { dateRanges: [{ startDate: from, endDate: end }], ...question }));
  // A cut answer would give totals that are too low.
  const whole = async (question: object, from?: string) => {
    const answer = await run({ ...question, limit: MAX_ROWS }, from);
    if ((answer.rowCount ?? 0) > (answer.rows ?? []).length) throw new AppError("tool_bad_answer");
    return answer;
  };
  const metrics = [{ name: "sessions" }, { name: "keyEvents" }];
  const by = (name: string) => ({ dimensions: [{ name: "date" }, { name }], metrics });
  const fromAssistants = (name: string) => ({ dimensions: [{ name: "date" }, { name: "sessionDefaultChannelGroup" }, { name }], metrics, dimensionFilter: { orGroup: { expressions: [
    { filter: { fieldName: "sessionSource", stringFilter: { matchType: "FULL_REGEXP", value: SOURCE_PATTERN } } },
    { filter: { fieldName: "sessionDefaultChannelGroup", stringFilter: { matchType: "BEGINS_WITH", value: "AI Assistant" } } },
  ] } } });

  const channels = await whole(by("sessionDefaultChannelGroup"));
  const today = localDay(new Date(), knownZone(channels.metadata?.timeZone));
  const totals = new Map<string, DayRecord>();
  const add = (day: string, metric: string, dimensions: Record<string, string>, value: number) => {
    const key = JSON.stringify([day, metric, dimensions]);
    const sum = totals.get(key) ?? { day, source: "google_analytics", metric, dimensions, value: 0, isFinal: daysBetween(day, today) > OPEN_DAYS };
    totals.set(key, { ...sum, value: sum.value + value });
  };
  const skipped: Page<DayRecord>["skipped"] = [];
  const rowsOf = <T>(answer: z.output<typeof report>, schema: z.ZodType<T>): T[] => {
    const read = collect(answer.rows ?? [], schema, (item) => (typeof item === "object" ? item : null), () => null);
    skipped.push(...read.skipped);
    return read.records;
  };

  // Two of Google's channels can be one of ours, so their numbers are added up.
  const byChannel = rowsOf(channels, row);
  for (const { dimensionValues: [date, group], metricValues: [sessions, keyEvents] } of byChannel) {
    const channel = channelOf(group.value) ?? "Other";
    add(dayOf(date.value), "sessions", { channel }, Number(sessions.value));
    add(dayOf(date.value), "key_events", { channel }, Number(keyEvents.value));
  }

  // From this day on, visits from AI assistants have a channel of their own. They are taken out of the one Google has them in, so the total stays the same.
  const splitFrom = assistantsFrom === undefined ? null : assistantsFrom > start ? assistantsFrom : start;
  const splits = splitFrom !== null && splitFrom <= end && byChannel.length > 0;
  if (splits) {
    for (const { day, metric } of [...totals.values()]) if (metric === "sessions" && day >= splitFrom) add(day, "ai_sessions", { assistant: OTHER_ASSISTANT }, 0); // it says that this day was split, also without such a visit
    for (const { dimensionValues: [date, group, source], metricValues } of rowsOf(await whole(fromAssistants("sessionSource"), splitFrom), tripleRow)) {
      const assistant = assistantOf(source.value) ?? (isAssistantChannel(group.value) ? OTHER_ASSISTANT : null);
      if (assistant === null || isAd(group.value)) continue;
      for (const [i, metric] of (["sessions", "key_events"] as const).entries()) {
        const day = dayOf(date.value), was = totals.get(JSON.stringify([day, metric, { channel: channelOf(group.value) ?? "Other" }]));
        // Google estimates large counts. What isn't in the channel can't be taken out of it.
        const count = Math.min(Number(metricValues[i]!.value), was?.value ?? 0);
        if (!(count > 0)) continue;
        add(day, metric, was!.dimensions, -count);
        add(day, metric, { channel: AI_CHANNEL }, count);
        add(day, metric === "sessions" ? "ai_sessions" : "ai_key_events", { assistant }, count);
      }
    }
  }

  /** What a day has beyond the parts named here goes into one row. That covers what Google keeps back or puts under "(other)" too, so the parts always add up to the day. */
  const addParts = (rows: z.output<typeof row>[], name: string, metrics: [metric: string, of: string][], label: (value: string) => string | null) => {
    metrics.forEach(([metric, of], index) => {
      const left = new Map<string, number>();
      for (const one of totals.values()) if (one.metric === of) left.set(one.day, (left.get(one.day) ?? 0) + one.value);
      for (const { dimensionValues: [date, value], metricValues } of rows) {
        const [day, part, count] = [dayOf(date.value), label(value.value), Number(metricValues[index]!.value)];
        if (part === null || count === 0) continue;
        add(day, metric, { [name]: part }, count);
        left.set(day, (left.get(day) ?? 0) - count);
      }
      // Google estimates large counts, so the parts can come out a little above the day.
      for (const [day, rest] of left) if (rest > 0) add(day, metric, { [name]: REST }, rest);
    });
  };

  if (byChannel.length > 0) {
    addParts(rowsOf(await whole(by("deviceCategory")), row), "device", [["device_sessions", "sessions"]], (name) => DEVICES[name] ?? null);

    const top = rowsOf(await run({
      dimensions: [{ name: "landingPage" }], metrics: [{ name: "sessions" }], orderBys: [{ metric: { metricName: "sessions" }, desc: true }], limit: PAGES_KEPT * 2,
    }, addDays(end, 1 - PICKED_BY_DAYS)), pageRow).map((one) => one.dimensionValues[0].value);
    const pages = top.filter(isPage).slice(0, PAGES_KEPT);
    const perPage = pages.length > 0
      ? rowsOf(await whole({ ...by("landingPage"), dimensionFilter: { filter: { fieldName: "landingPage", inListFilter: { values: pages, caseSensitive: true } } } }), row) : [];
    addParts(perPage, "page", [["page_sessions", "sessions"], ["page_key_events", "key_events"]], (page) => (pages.includes(page) ? page : null));

    if (splits) {
      // The busiest rows first. If there are too many, the rest of a day counts as one, and nothing is lost.
      const landed = rowsOf(await run({ ...fromAssistants("landingPage"), orderBys: [{ metric: { metricName: "sessions" }, desc: true }], limit: MAX_ROWS }, splitFrom), tripleRow).filter((one) => !isAd(one.dimensionValues[1].value) && isPage(one.dimensionValues[2].value));
      const visits = new Map<string, number>();
      for (const { dimensionValues: [, , page], metricValues: [sessions] } of landed) visits.set(page.value, (visits.get(page.value) ?? 0) + Number(sessions.value));
      const kept = new Set([...visits].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, PAGES_KEPT).map(([page]) => page));
      addParts(landed.map(({ dimensionValues: [date, , page], metricValues }) => ({ dimensionValues: [date, page], metricValues })), "page", [["ai_page_sessions", "ai_sessions"], ["ai_page_key_events", "ai_key_events"]], (page) => (kept.has(page) ? page : null));
    }

    // Someone who comes on Monday and on Tuesday is one visitor, so days can't be added up.
    // Google counts the 7 and the 28 days that end on each day, and those counts are saved as they are.
    const people = await whole({ dimensions: [{ name: "date" }], metrics: [{ name: "active7DayUsers" }, { name: "active28DayUsers" }] });
    for (const { dimensionValues: [date], metricValues: [week, month] } of rowsOf(people, peopleRow)) {
      add(dayOf(date.value), "visitors_7_days", {}, Number(week.value));
      add(dayOf(date.value), "visitors_28_days", {}, Number(month.value));
    }
  }
  const checked = collect([...totals.values()], dayRecord, (item) => item as DayRecord, (item) => (item as DayRecord).day);
  return { records: checked.records, skipped: [...skipped, ...checked.skipped], next: end < to ? addDays(end, 1) : null };
}

const dayOf = (date: string) => date.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
/** An ad on an assistant's website is an ad. Its visits stay next to what it cost. */
const isAd = (group: string) => ["LinkedIn", "Google Ads", "Other ads"].includes(channelOf(group) ?? "");
const DEVICES: Record<string, string> = { desktop: "Computer", mobile: "Phone", tablet: "Tablet" };
/** "(not set)", "(other)" and an empty name are no pages. An address with an at sign may name a person, so it isn't kept. */
const isPage = (path: string) => path.startsWith("/") && path.length <= LONGEST_PATH && !/@|%40/i.test(path);

function knownZone(zone: string | undefined): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone ?? "UTC" }).resolvedOptions().timeZone;
  } catch {
    return "UTC"; // A zone this runtime doesn't know. At worst a day counts as open for a few hours more or less.
  }
}

async function readProperties(ask: AskGoogle): Promise<Choice[]> {
  const found: Choice[] = [];
  let pageToken: string | undefined;
  do {
    const page = expectShape(summaries, await ask(`${ADMIN}/accountSummaries?${new URLSearchParams({ pageSize: "200", ...(pageToken && { pageToken }) })}`));
    for (const account of page.accountSummaries ?? []) {
      for (const property of account.propertySummaries ?? []) {
        const name = property.displayName || property.property;
        found.push({ id: property.property, label: account.displayName ? `${name} (${account.displayName})` : name });
      }
    }
    if (page.nextPageToken && page.nextPageToken === pageToken) throw new AppError("tool_bad_answer");
    pageToken = page.nextPageToken;
  } while (pageToken);
  return found;
}
