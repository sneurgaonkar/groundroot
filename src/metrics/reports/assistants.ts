// The AI assistants report: which assistant sent visits, where they started and
// whether they did what the company wants. Their visits have a channel of their
// own only from a certain week on, and nothing here pretends to know more.
import { sql } from "drizzle-orm";
import { AI_CHANNEL } from "../../connectors/assistants.ts";
import { REST } from "../../connectors/tools.ts";
import { addDays, formatDay, weekStart } from "../../core/dates.ts";
import { compared, expected, readBoard, TREND_WEEKS } from "../board.ts";
import { daySums } from "../days.ts";
import { weeksUpTo } from "../periods.ts";
import { prepare } from "../read.ts";
import { standoutsOf } from "../standouts.ts";
import { USUAL_WEEKS } from "../usual.ts";
import type { MetricsContext, MetricValue, Period } from "../types.ts";
import { mainOf, notesOf, numberOf, oldest, trendOf, windows, type Opens, type Report, type ReportCard, type ReportTable } from "./shape.ts";
import { OWN } from "./words.ts";

const IDS = ["sessions", "key_events"] as const;
const OURS = ["ai_sessions", "ai_key_events"] as const;
export const PAGES_SHOWN = 10;

/** The first day on which these visits stand on their own. */
const splitSince = async ({ db }: MetricsContext, sourceId: string): Promise<string | null> =>
  (await db.get<{ day: string | null }>(sql`select min(day) as day from daily_metrics where metric = 'ai_sessions' and source_id = ${sourceId}`))?.day ?? null;

export async function assistants(ctx: MetricsContext): Promise<Report> {
  const { period, before } = windows(ctx);
  const source = (await prepare(ctx, IDS)).sources.visits;
  const trendWeeks = weeksUpTo(addDays(period.to, -6), TREND_WEEKS), usualWeeks = weeksUpTo(addDays(period.from, -7), USUAL_WEEKS);
  const periods: Period[] = [period, before, ...trendWeeks, ...usualWeeks];
  const read = (metrics: readonly string[], over: readonly Period[]) => (source ? daySums(ctx, metrics.map((metric) => ({ metric, sourceId: source.id })), over, null) : []);
  const [board, since, sums, pageSums] = await Promise.all([readBoard(ctx, IDS, period), source ? splitSince(ctx, source.id) : null, read(OURS, periods), read(["ai_page_sessions", "ai_page_key_events"], [period, before])]);
  const visits = board.cards as [ReportCard & MetricValue, ReportCard & MetricValue];
  const [all, allActions] = visits;

  /** null for days that aren't all split: a part of them would look like fewer visits. */
  const covered = ({ from }: Period) => since !== null && from >= since;
  const total = (metric: string, i: number) => sums.filter((row) => row.metric === metric && row.i === i).reduce((sum, row) => sum + row.value, 0);
  const known = all.value !== null && since !== null && since <= period.to;
  // Its first day is the start of a week, or the first day there is anything from this website.
  const first = since === null ? null : weekStart(since, ctx.workspace.weekStartsOn);
  const note = first === null || covered(before) ? [] : [`Visits from AI assistants are counted on their own from the week of ${formatDay(first)}. Earlier ones are still in the channel that Google Analytics gave them, mostly Referral, and aren't in this report.`];
  const missing = source?.route === "csv" ? "An uploaded file has visits by channel only. Connect Google Analytics directly to see which assistant sent visits and where they started."
    : "Visits from AI assistants are counted on their own from the first whole week after this update. The first numbers come in with a sync in that week.";

  const cards = OURS.map((id, n): ReportCard => {
    const weeks = (list: readonly Period[], at: number) => list.map((week, i) => (covered(week) ? total(id, at + i) : null));
    const trend = weeks(trendWeeks, 2);
    const card: ReportCard = {
      ...visits[n]!, definition: { id, ...OWN[id] }, value: known ? total(id, 0) : null, parts: [], against: [],
      complete: all.complete && covered(period), notes: all.value === null ? all.notes : known ? [...all.notes, ...note] : [missing],
      comparison: { state: "unknown", usual: null, say: "" }, expected: null,
      trend: trendWeeks.map(({ from }, i) => ({ weekStart: from, value: trend[i]!, complete: trend[i] !== null && (all.trend.find((week) => week.weekStart === from)?.complete ?? false), definitionVersion: OWN[id].version })),
    };
    card.comparison = known && !covered(period) ? { state: "too_early", usual: null, say: "Too early to compare: these four weeks aren't all counted yet." } : compared(card, true, weeks(usualWeeks, 2 + trendWeeks.length), null);
    card.expected = expected(card);
    return card;
  });

  const standouts = standoutsOf(cards, ["ai_key_events", "ai_sessions"]);
  const opens = (show: string, part: string | null): Opens => ({ show, part, ...period });
  const parts = (rows: typeof sums, metric: string, i: number) => new Map(rows.filter((row) => row.metric === metric && row.i === i && row.value > 0).map((row) => [row.label, row.value]));
  const split = (id: string, title: string, about: string, rowTitle: string, rows: typeof sums, metric: string, actionMetric: string, most: number, rest: string): ReportTable => {
    const [now, then, actions] = [parts(rows, metric, 0), parts(rows, metric, 1), parts(rows, actionMetric, 0)];
    const shown = [...now].filter(([label]) => label !== REST).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, most).map(([label]) => label);
    const others = (map: Map<string, number>) => [...map].reduce((sum, [label, value]) => sum + (shown.includes(label) ? 0 : value), 0);
    return {
      id, title, note: about, rowTitle, bars: true, columns: [{ title: "Visits", unit: "count" }, { title: "28 days before", unit: "count" }, { title: "Key actions", unit: "count" }],
      rows: [
        ...shown.map((label) => ({ label, values: [now.get(label)!, covered(before) ? then.get(label) ?? null : null, actions.get(label) ?? 0], opens: [opens(metric, label), null, actions.has(label) ? opens(actionMetric, label) : null] })),
        ...(others(now) + others(then) + others(actions) > 0 ? [{ label: rest, values: [others(now), covered(before) ? others(then) : null, others(actions)], opens: [null, null, null] }] : []),
      ],
    };
  };
  const [visitCard, actionCard] = cards as [ReportCard, ReportCard];
  const tables: ReportTable[] = [];
  if (known && visitCard.value! > 0) {
    tables.push(split("assistants", "Which assistant", "The website a visit came from. Visits from an assistant's phone app often don't say, and are under Direct.", "Assistant", sums, "ai_sessions", "ai_key_events", 20, "Other assistants"));
    tables.push(split("pages", "Where they start", "The page a visit from an assistant started on.", "Page", pageSums, "ai_page_sessions", "ai_page_key_events", PAGES_SHOWN, "All other pages"));
    if (covered(period) && allActions.value !== null) {
      const row = (label: string, count: number, actions: number, part: string | null) => ({
        label, values: [count, actions, count > 0 ? Math.round((actions / count) * 1_000) / 10 : null], opens: [part && opens("sessions", part), part && actions > 0 ? opens("key_events", part) : null, null].map((one) => one || null),
      });
      tables.push({
        id: "convert", title: "Do they convert?", note: "Next to the visits that came any other way. With few visits, a single key action changes the last column a lot.", rowTitle: "Visits from", bars: false,
        columns: [{ title: "Visits", unit: "count" }, { title: "Key actions", unit: "count" }, { title: "Key actions for each 100 visits", unit: "count" }],
        rows: [row(AI_CHANNEL, visitCard.value!, actionCard.value!, AI_CHANNEL), row("Everything else", all.value! - visitCard.value!, allActions.value - actionCard.value!, null)],
      });
    }
  }
  return {
    report: "assistants", period, before, currency: ctx.workspace.currency, main: mainOf(visitCard, standouts, period),
    numbers: cards.map((card, n) => numberOf(card, known && covered(before) ? total(OURS[n]!, 1) : null)),
    trend: visitCard.trend.some((point) => point.value !== null) ? trendOf(visitCard, "Visits from AI assistants in each week.") : null,
    standouts, tables, notes: notesOf(cards), asOf: oldest([all]),
  };
}
