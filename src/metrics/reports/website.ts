// The Website report: who came, from where, on what, and what they did.
import { sql } from "drizzle-orm";
import { addDays } from "../../core/dates.ts";
import { REST } from "../../connectors/tools.ts";
import { compared, expected, readBoard, TREND_WEEKS } from "../board.ts";
import { daySums } from "../days.ts";
import { weeksUpTo } from "../periods.ts";
import { prepare, readAll } from "../read.ts";
import { standoutsOf } from "../standouts.ts";
import { USUAL_WEEKS } from "../usual.ts";
import type { MetricsContext, MetricValue, Period } from "../types.ts";
import { mainOf, notesOf, numberOf, oldest, trendOf, whole, windows, type Opens, type Report, type ReportCard, type ReportTable } from "./shape.ts";
import { OWN } from "./words.ts";

const IDS = ["sessions", "key_events"] as const;
const ORDER = ["key_events", "visitors", "sessions"];
/** More pages than this is a list to search, not one to read. */
export const PAGES_SHOWN = 10;

export async function website(ctx: MetricsContext): Promise<Report> {
  const { period, before } = windows(ctx);
  const setup = await prepare(ctx, IDS);
  const source = setup.sources.visits;
  const [board, earlier, people, parts] = await Promise.all([
    readBoard(ctx, IDS, period), readAll(ctx, setup, IDS, [before]), source ? visitors(ctx, source.id, period) : null,
    source ? daySums(ctx, ["page_sessions", "page_key_events", "device_sessions"].map((metric) => ({ metric, sourceId: source.id })), [period, before], null) : [],
  ]);
  const [sessions, actions] = board.cards as [ReportCard & MetricValue, ReportCard & MetricValue];
  const upload = source?.route === "csv";
  const missing = people?.now === null && sessions.value !== null
    ? [upload ? "An uploaded file has visits by channel only. Connect Google Analytics directly to see visitors, pages and devices." : "Visitors, pages and devices come in with the next sync."] : [];
  const visitorCard: ReportCard = {
    ...sessions, definition: { id: "visitors", ...OWN.visitors }, value: sessions.value === null ? null : people?.now ?? null, parts: [], against: [],
    complete: sessions.complete && people?.final !== false, notes: missing.length > 0 ? missing : sessions.value === null ? sessions.notes : [],
    comparison: { state: "unknown", usual: null, say: "" }, trend: people?.weeks ?? [], expected: null,
  };
  visitorCard.comparison = compared(visitorCard, true, people?.usual ?? [], null, true);
  visitorCard.expected = expected(visitorCard, true);

  const cards = [visitorCard, ...[sessions, actions].map((card) => ({ ...card, expected: expected(card) }))];
  const first = visitorCard.value === null && sessions.value !== null ? cards[1]! : visitorCard;
  const standouts = standoutsOf(cards, ORDER);
  const opens = (show: string, part: string | null): Opens => ({ show, part, ...period });

  const channels = [sessions, earlier.get("sessions")![0]!, actions].map((card) => new Map(card.parts.map((part) => [part.label, part.value])));
  const labels = [...new Set(channels.slice(0, 2).flatMap((one) => [...one.keys()]))].sort((a, b) => (channels[0]!.get(b) ?? 0) - (channels[0]!.get(a) ?? 0));
  const known = whole(earlier.get("sessions")![0]) !== null;
  const tables: ReportTable[] = sessions.value === null ? [] : [{
    id: "channels", title: "Channels", note: "Where visits came from.", rowTitle: "Channel", bars: true,
    columns: [{ title: "Visits", unit: "count" }, { title: "28 days before", unit: "count" }, { title: "Key actions", unit: "count" }],
    rows: labels.map((label) => ({
      label, values: [channels[0]!.get(label) ?? 0, known ? channels[1]!.get(label) ?? 0 : null, channels[2]!.get(label) ?? 0],
      opens: [opens("sessions", label), null, channels[2]!.has(label) ? opens("key_events", label) : null],
    })),
  }];

  const sums = (metric: string, i: number) => new Map(parts.filter((row) => row.metric === metric && row.i === i).map((row) => [row.label, row.value]));
  const [pages, pagesBefore, pageActions, devices, devicesBefore] = [sums("page_sessions", 0), sums("page_sessions", 1), sums("page_key_events", 0), sums("device_sessions", 0), sums("device_sessions", 1)];
  if (pages.size > 0) {
    const ranked = [...pages].filter(([label]) => label !== REST).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([label]) => label);
    const shown = ranked.slice(0, PAGES_SHOWN);
    const others = (all: Map<string, number>) => [...all].reduce((sum, [label, value]) => sum + (shown.includes(label) ? 0 : value), 0);
    tables.push({
      id: "pages", title: "Landing pages", note: "The page a visit started on.", rowTitle: "Page", bars: true,
      columns: [{ title: "Visits", unit: "count" }, { title: "28 days before", unit: "count" }, { title: "Key actions", unit: "count" }],
      rows: [
        // Without a row of its own before, a page was among "all other pages". That is not the same as no visits.
        ...shown.map((label) => ({ label, values: [pages.get(label)!, known ? pagesBefore.get(label) ?? null : null, pageActions.get(label) ?? 0], opens: [opens("page_sessions", label), null, pageActions.has(label) ? opens("page_key_events", label) : null] })),
        { label: "All other pages", values: [others(pages), known && pagesBefore.size > 0 ? others(pagesBefore) : null, others(pageActions)], opens: [null, null, null] },
      ],
    });
  }
  if (devices.size > 0) {
    tables.push({
      id: "devices", title: "Devices", note: null, rowTitle: "Device", bars: true, columns: [{ title: "Visits", unit: "count" }, { title: "28 days before", unit: "count" }],
      rows: [...devices].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, values: [value, known && devicesBefore.size > 0 ? devicesBefore.get(label) ?? 0 : null], opens: [opens("device_sessions", label), null] })),
    });
  }

  const byWeek = people?.now === null || !people ? trendOf(cards[1]!, "Visits in each week.")
    : { ...trendOf(visitorCard, "Visitors in each week. Someone who comes in two weeks counts in both, so the weeks don't add up to the 28 days."), usual: null };
  return {
    report: "website", period, before, currency: ctx.workspace.currency, main: mainOf(first, standouts, period),
    numbers: [numberOf(visitorCard, people?.before ?? null), numberOf(cards[1]!, whole(earlier.get("sessions")![0])), numberOf(cards[2]!, whole(earlier.get("key_events")![0]))],
    trend: byWeek.points.some((point) => point.value !== null) ? byWeek : null, standouts, tables, notes: notesOf(cards), asOf: oldest([sessions]),
  };
}

type People = { now: number | null; before: number | null; final: boolean; usual: (number | null)[]; weeks: ReportCard["trend"] };
/** Google's counts are for the 7 or 28 days that end on a day, so each is looked up on its last day and never added to another. */
async function visitors({ db }: MetricsContext, sourceId: string, period: Period): Promise<People> {
  const lastWeek = addDays(period.to, -6);
  const weeks = weeksUpTo(lastWeek, TREND_WEEKS);
  // The eight 28-day counts up to the end of the week before the period starts. None shares a day with this one.
  const ends = weeksUpTo(addDays(period.from, -7), USUAL_WEEKS).map((week) => week.to);
  const days = JSON.stringify([...new Set([period.to, ...weeks.map((week) => week.to), ...ends])]);
  const rows = await db.all<{ metric: string; day: string; value: number; final: number }>(sql`
    select m.value as metric, d.day, d.value, d.is_final as final from json_each('["visitors_7_days","visitors_28_days"]') m cross join json_each(${days}) w
    cross join daily_metrics d on d.metric = m.value and d.day = w.value where d.source_id = ${sourceId}`);
  const on = (metric: string, day: string) => rows.find((row) => row.metric === metric && row.day === day);
  const month = (day: string) => on("visitors_28_days", day)?.value ?? null;
  return {
    now: month(period.to), before: month(addDays(period.from, -1)), final: on("visitors_28_days", period.to)?.final === 1, usual: ends.map(month),
    weeks: weeks.map(({ from, to }) => { const found = on("visitors_7_days", to); return { weekStart: from, value: found?.value ?? null, complete: found?.final === 1, definitionVersion: OWN.visitors.version }; }),
  };
}
