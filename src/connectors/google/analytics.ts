// Google Analytics: visits and key actions, by day and channel.
import { z } from "zod";
import { addDays, daysBetween, localDay } from "../../core/dates.ts";
import { AppError } from "../../core/errors.ts";
import { channelOf } from "../channels.ts";
import { reader } from "../reader.ts";
import { collect, expectShape } from "../records.ts";
import { dayRecord, type Choice, type Connector, type ConnectionSettings, type DayRecord, type Page, type Reads } from "../types.ts";
import type { AskGoogle } from "./call.ts";

const DATA = "https://analyticsdata.googleapis.com/v1beta";
const ADMIN = "https://analyticsadmin.googleapis.com/v1beta";

// One question covers 90 days and both numbers. A first sync of 13 months is
// five questions, far below the 200,000 tokens a property may use in a day:
// https://developers.google.com/analytics/devguides/reporting/data/v1/quotas
const DAYS_PER_PAGE = 90;
const MAX_ROWS = 10_000;
/** Google keeps adding to a day for up to two days after it. */
const OPEN_DAYS = 2;

const report = z.object({
  rows: z.array(z.unknown()).optional(), rowCount: z.number().optional(),
  metadata: z.object({ timeZone: z.string().optional() }).nullish(),
});
const row = z.object({
  dimensionValues: z.tuple([z.object({ value: z.string().regex(/^\d{8}$/) }), z.object({ value: z.string() })]),
  metricValues: z.tuple([z.object({ value: z.string() }), z.object({ value: z.string() })]),
});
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
async function readDays(ask: AskGoogle, settings: ConnectionSettings, { from, to, position }: Reads["days.page"]["params"]): Promise<Page<DayRecord>> {
  if (!settings.choice) throw new AppError("tool_choice_missing");
  const start = position && position > from ? position : from;
  if (start > to) return { records: [], skipped: [], next: null };
  const pageEnd = addDays(start, DAYS_PER_PAGE - 1);
  const end = pageEnd < to ? pageEnd : to;
  const answer = expectShape(report, await ask(`${DATA}/${settings.choice.id}:runReport`, {
    dateRanges: [{ startDate: start, endDate: end }],
    dimensions: [{ name: "date" }, { name: "sessionDefaultChannelGroup" }], metrics: [{ name: "sessions" }, { name: "keyEvents" }], limit: MAX_ROWS,
  }));
  const rows = answer.rows ?? [];
  // 90 days with about 20 channels never come close. A cut answer would give totals that are too low.
  if ((answer.rowCount ?? 0) > rows.length) throw new AppError("tool_bad_answer");

  // Two of Google's channels can be one of ours, so their numbers are added up.
  const today = localDay(new Date(), knownZone(answer.metadata?.timeZone));
  const totals = new Map<string, DayRecord>();
  const read = collect(rows, row, (item) => (typeof item === "object" ? item : null), () => null);
  for (const { dimensionValues: [date, group], metricValues } of read.records) {
    const day = date.value.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
    const channel = channelOf(group.value) ?? "Other";
    (["sessions", "key_events"] as const).forEach((metric, index) => {
      const key = `${day}|${metric}|${channel}`;
      const sum = totals.get(key) ?? { day, source: "google_analytics", metric, dimensions: { channel }, value: 0, isFinal: daysBetween(day, today) > OPEN_DAYS };
      totals.set(key, { ...sum, value: sum.value + Number(metricValues[index]!.value) });
    });
  }
  const checked = collect([...totals.values()], dayRecord, (item) => item as DayRecord, (item) => (item as DayRecord).day);
  return { records: checked.records, skipped: [...read.skipped, ...checked.skipped], next: end < to ? addDays(end, 1) : null };
}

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
