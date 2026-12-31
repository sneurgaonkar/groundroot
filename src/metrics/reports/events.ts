// The Product events report: how often each event of a product tool happened,
// next to the four weeks before. It is made of daily totals only, so nothing
// here knows, or could say, who did something.
import { REST } from "../../connectors/tools.ts";
import { addDays, daysBetween } from "../../core/dates.ts";
import { readRules } from "../../signups/shape.ts";
import { compared, expected, TREND_WEEKS } from "../board.ts";
import { daySums } from "../days.ts";
import { spanOf, weeksUpTo } from "../periods.ts";
import { coverage, isLate, pickSources, type Picked } from "../sources.ts";
import { standoutsOf } from "../standouts.ts";
import { USUAL_WEEKS } from "../usual.ts";
import type { MetricsContext } from "../types.ts";
import { mainOf, notesOf, numberOf, oldest, trendOf, windows, type Report, type ReportCard, type ReportTable } from "./shape.ts";
import { wordsOf } from "./words.ts";

export const EVENTS_SHOWN = 50;
const OFF = "Daily totals of events are off. An owner can turn them on at PostHog under Connections.";

const wanted = ({ workspace }: MetricsContext): boolean => readRules(workspace.signupRulesJson).dailyTotals;
/** None once an owner turned it off, even while the next sync still has to take the totals away. */
export const eventSource = async (ctx: MetricsContext): Promise<Picked | undefined> => (wanted(ctx) ? (await pickSources(ctx, ["events"])).sources.events : undefined);

export async function events(ctx: MetricsContext): Promise<Report> {
  const { timeZone, currency } = ctx.workspace;
  const { period, before } = windows(ctx);
  const [{ sources, without }, [definition]] = await Promise.all([pickSources(ctx, ["events"]), wordsOf(ctx, ["event_count"])]);
  const on = wanted(ctx), source = on ? sources.events : undefined;
  const usual = weeksUpTo(addDays(period.from, -7), USUAL_WEEKS), weeks = weeksUpTo(addDays(period.to, -6), TREND_WEEKS);
  const periods = [period, before, ...usual, ...weeks];
  const sums = source ? await daySums(ctx, ["event_count", "event_people"].map((metric) => ({ metric, sourceId: source.id })), periods, null) : [];
  const off = !on && (sources.events ?? without.events) !== undefined;
  const covers = periods.map((one) => { const cover = coverage(ctx, "events", source, one, spanOf(one, timeZone), without.events); return off ? { ...cover, notes: [OFF] } : cover; });
  const of = (metric: string, i: number) => new Map(sums.filter((row) => row.metric === metric && row.i === i).map((row) => [row.label, row.value]));
  const total = (i: number): number | null => (covers[i]!.known ? [...of("event_count", i).values()].reduce((sum, value) => sum + value, 0) : null);

  const card: ReportCard = {
    definition: definition!, period, currency: null, value: total(0), parts: [], against: [], asOf: source?.lastOkAt ? new Date(source.lastOkAt).toISOString() : null, late: !!source && isLate(source, ctx.now), sample: source?.route === "sample",
    complete: covers[0]!.complete, notes: covers[0]!.notes, comparison: { state: "unknown", usual: null, say: "" }, expected: null,
    trend: weeks.map((week, n) => ({ weekStart: week.from, value: total(2 + USUAL_WEEKS + n), complete: covers[2 + USUAL_WEEKS + n]!.complete, definitionVersion: definition!.version })),
  };
  card.comparison = compared(card, true, usual.map((_, n) => (covers[2 + n]!.complete ? total(2 + n) : null)), null);
  card.expected = expected(card, false);
  const standouts = standoutsOf([card], ["event_count"]);

  const tables: ReportTable[] = [];
  if (source && covers[0]!.known) {
    const [now, then, people] = [of("event_count", 0), of("event_count", 1), of("event_people", 0)];
    const whole = covers[1]!.complete;
    // People of single days can't be added up, so this is an average over the days there are.
    const first = source.firstDay !== null && source.firstDay > period.from ? source.firstDay : period.from, last = source.lastDay !== null && source.lastDay < period.to && source.stopped ? source.lastDay : period.to;
    const days = Math.max(1, daysBetween(first, last) + 1);
    // One that stopped is worth seeing too, so what only happened before is in the list.
    const names = [...new Set([...now.keys(), ...(whole ? then.keys() : [])])].filter((name) => name !== REST)
      .sort((a, b) => (now.get(b) ?? 0) - (now.get(a) ?? 0) || (then.get(b) ?? 0) - (then.get(a) ?? 0) || (a < b ? -1 : 1));
    const shown = names.slice(0, EVENTS_SHOWN), others = [...names.slice(EVENTS_SHOWN), REST];
    const add = (map: Map<string, number>) => others.reduce((sum, name) => sum + (map.get(name) ?? 0), 0);
    const more = add(now) + (whole ? add(then) : 0) > 0;
    tables.push({
      id: "events", title: "Every event", rowTitle: "Event", bars: true,
      note: "Names are as your product sends them. PostHog's own start with a dollar sign: $pageview is a page that was opened. The last column is the average over these days, because someone who comes on two days would count twice in a sum.",
      columns: [{ title: "Times", unit: "count" }, { title: "28 days before", unit: "count" }, { title: "People on an average day", unit: "place" }],
      rows: [
        ...shown.map((name) => ({ label: name, values: [now.get(name) ?? 0, whole ? then.get(name) ?? 0 : null, (people.get(name) ?? 0) / days], opens: [now.has(name) ? { show: "event_count", part: name, ...period } : null, whole && then.has(name) ? { show: "event_count", part: name, ...before } : null, null] })),
        // One person can be behind several of them, so there is no number of people.
        ...(more ? [{ label: REST, values: [add(now), whole ? add(then) : null, null], opens: [null, null, null] }] : []),
      ],
    });
  }
  return {
    report: "events", period, before, currency, main: mainOf(card, standouts, period),
    numbers: [numberOf(card, covers[1]!.complete ? total(1) : null)],
    trend: card.trend.some((point) => point.value !== null) ? trendOf(card, "All events together in each week.") : null,
    standouts, tables, asOf: oldest([card]),
    notes: [...notesOf([card]), ...(source ? ["Only totals are kept, so nobody can see here who did something. Your own team and testers are in them."] : [])],
  };
}
