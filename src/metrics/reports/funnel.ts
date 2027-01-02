// The Funnel report. A company counts once at each step, on the first day it got
// there, whatever it does later. So the steps can be compared, and no company
// makes one of them look larger by coming back.
import { leadsFrom } from "../left-out.ts";
import { sql, type SQL } from "drizzle-orm";
import { addDays, formatDay, localDay } from "../../core/dates.ts";
import { middleWait, readAnswerTimes, type AnswerTimes } from "../answer-times.ts";
import { compared, expected, TREND_WEEKS } from "../board.ts";
import type { Knowledge } from "../contact.ts";
import { spansOf, type Cursor } from "../deals.ts";
import { loadDefinitions } from "../definitions.ts";
import { spanOf, today, weeksUpTo, type Span } from "../periods.ts";
import { knowsAnswers } from "../followups.ts";
import { NO_CHANNEL } from "../read.ts";
import { coverage, halfSample, isLate, pickSources, tooFew, type Coverage, type Picked } from "../sources.ts";
import { standoutsOf } from "../standouts.ts";
import { USUAL_WEEKS } from "../usual.ts";
import type { MetricsContext, Period } from "../types.ts";
import { HALF, mainOf, notesOf, numberOf, oldest, trendOf, windows, type Opens, type Report, type ReportCard, type ReportTable } from "./shape.ts";
import { OWN, wordsOf } from "./words.ts";

export const STEPS = ["funnel_lead", "funnel_qualified", "funnel_deal", "funnel_won"] as const;
export type Step = (typeof STEPS)[number];
const familyOf = (step: Step) => (step === "funnel_lead" || step === "funnel_qualified" ? "leads" : "deals");

export type FunnelSources = { leads: string | null; deals: string | null; imports: boolean };
export async function funnelSources(ctx: MetricsContext) {
  const [{ sources, without }, { settings }] = await Promise.all([pickSources(ctx, ["leads", "deals"]), loadDefinitions(ctx)]);
  const from: FunnelSources = { leads: sources.leads?.id ?? null, deals: sources.deals?.id ?? null, imports: settings.countImports };
  return { sources, without, from };
}

/** One row for each company and step, with the moment it first got there. */
const firsts = ({ leads, deals, imports }: FunnelSources): SQL => sql`
  firsts as materialized (
    select company_id as company, 'funnel_lead' as step, min(created_on) as at from leads where source_id = ${leads} and created_on >= ${leadsFrom(leads)} and company_id is not null ${imports ? sql`` : sql`and not created_by_import`} group by 1
    union all select company_id, 'funnel_qualified', min(qualified_on) from leads where source_id = ${leads} and created_on >= ${leadsFrom(leads)} and company_id is not null and qualified_on is not null group by 1
    union all select company_id, 'funnel_deal', min(created_on) from deals where source_id = ${deals} and company_id is not null and deleted_at is null group by 1
    union all select company_id, 'funnel_won', min(closed_at) from deals where source_id = ${deals} and company_id is not null and deleted_at is null and is_won and not is_open and closed_at is not null group by 1)`;

/** The companies behind one step, newest first. */
export const companyRows = ({ db }: MetricsContext, from: FunnelSources, step: Step, span: Span, page: { after: Cursor | null; size: number }) => db.all<{ id: string; title: string; at: number; total: number }>(sql`
  with ${firsts(from)}, chosen as (select company as id, at from firsts where step = ${step} and at >= ${span.from} and at < ${span.to})
  select c.id, o.name as title, c.at, (select count(*) from chosen) as total from chosen c join companies o on o.id = c.id
  ${page.after ? sql`where c.at < ${page.after.value} or (c.at = ${page.after.value} and c.id > ${page.after.id})` : sql``}
  order by c.at desc, c.id limit ${page.size}`);

const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
/** The months of the fiscal year that `day` is in, up to that day. */
export function fiscalMonths(day: string, startMonth: number): Period[] {
  const [year, month] = [Number(day.slice(0, 4)), Number(day.slice(5, 7))];
  const first = month >= startMonth ? year : year - 1;
  const start = (n: number) => new Date(Date.UTC(first, startMonth - 1 + n, 1)).toISOString().slice(0, 10);
  return Array.from({ length: 12 }, (_, n) => ({ from: start(n), to: addDays(start(n + 1), -1) })).filter((one) => one.from <= day).map((one) => ({ from: one.from, to: one.to < day ? one.to : day }));
}

export async function funnel(ctx: MetricsContext): Promise<Report> {
  const { db, workspace: { timeZone, fiscalYearStartMonth, currency } } = ctx;
  const { period, before } = windows(ctx);
  const now = today(ctx);
  const usual = weeksUpTo(addDays(period.from, -7), USUAL_WEEKS), weeks = weeksUpTo(addDays(period.to, -6), TREND_WEEKS);
  const thisYear = fiscalMonths(now, fiscalYearStartMonth), firstDay = thisYear[0]!.from;
  const years = [thisYear, fiscalMonths(addDays(firstDay, -1), fiscalYearStartMonth)];
  // In the first month of a fiscal year hardly anyone has had the time to get further, so last year stays in.
  const since = thisYear.length > 1 ? firstDay : years[1]![0]!.from;
  const periods = [period, before, ...usual, ...weeks, ...years.flat()];
  const spans = periods.map((one) => spanOf(one, timeZone));
  const [{ sources, without, from }, words, known] = await Promise.all([funnelSources(ctx), wordsOf(ctx, STEPS), knowsAnswers(ctx)]);
  const [counts, starts, unnamed, answers] = await Promise.all([
    db.all<{ step: Step; i: number; companies: number }>(sql`with ${firsts(from)}, ${spansOf("spans", spans)} select f.step, s.i, count(*) as companies from spans s cross join firsts f on f.at >= s.f and f.at < s.t group by 1, 2`),
    db.get<{ leads: number | null; deals: number | null }>(sql`select (select min(created_on) from leads where source_id = ${from.leads} and created_on >= ${leadsFrom(from.leads)}) as leads, (select min(created_on) from deals where source_id = ${from.deals} and deleted_at is not 0) as deals`),
    db.get<{ leads: number; deals: number }>(sql`select (select count(*) from leads where source_id = ${from.leads} and created_on >= ${leadsFrom(from.leads)} and company_id is null ${from.imports ? sql`` : sql`and not created_by_import`} and created_on >= ${spans[0]!.from} and created_on < ${spans[0]!.to}) as leads,
      (select count(*) from deals where source_id = ${from.deals} and company_id is null and deleted_at is null and created_on >= ${spans[0]!.from} and created_on < ${spans[0]!.to}) as deals`),
    from.leads ? readAnswerTimes(ctx, { sourceId: from.leads, imports: from.imports }, spanOf({ from: weeks[0]!.from, to: period.to }, timeZone), known) : null,
  ]);

  // One half of the steps from a real tool and the other from the sample would put two companies' customers into one funnel.
  const half = halfSample(sources, ["leads", "deals"]);
  const covers = periods.map((one, i) => Object.fromEntries((["leads", "deals"] as const).map((family) => {
    const cover = coverage(ctx, family, sources[family], one, spans[i]!, without[family]);
    const first = starts?.[family] ?? null;
    return [family, half ? { known: false, complete: false, notes: [HALF] } : first !== null && spans[i]!.to <= first ? { ...cover, known: false } : { ...cover, complete: cover.complete && first !== null && first <= spans[i]!.from }];
  })) as Record<"leads" | "deals", Coverage>);
  const count = (step: Step, i: number) => (covers[i]![familyOf(step)].known ? counts.find((row) => row.step === step && row.i === i)?.companies ?? 0 : null);

  const missing: [number, string][] = [[unnamed?.leads ?? 0, "contact"], [unnamed?.deals ?? 0, "deal"]];
  const leftOut = missing.flatMap(([many, what]) => (many > 0 && !half ? [`${many} new ${what}${many === 1 ? "" : "s"} in these 28 days ${many === 1 ? "has" : "have"} no company in the CRM, so ${many === 1 ? "it isn't" : "they aren't"} counted here.`] : []));
  const cards = words.map((definition): ReportCard => {
    const step = definition.id as Step, family = familyOf(step), source: Picked | undefined = sources[family];
    const cover = covers[0]![family];
    const card = {
      definition, period, currency: null, value: count(step, 0), parts: [], against: [], asOf: source?.lastOkAt ? new Date(source.lastOkAt).toISOString() : null, late: !!source && isLate(source, ctx.now), sample: false,
      complete: cover.complete, notes: cover.notes,
      trend: weeks.map((week, n) => { const i = 2 + USUAL_WEEKS + n; return { weekStart: week.from, value: count(step, i), complete: covers[i]![family].complete, definitionVersion: definition.version }; }),
    };
    const comparison = compared(card, true, usual.map((_, n) => count(step, 2 + n)), tooFew(sources, [family]), false);
    return { ...card, comparison, expected: expected({ ...card, comparison }, false) };
  });
  const standouts = standoutsOf(cards, STEPS);

  const opens = (show: Step, days: Period): Opens => ({ show, part: null, ...days });
  const columns = [{ title: OWN.funnel_lead.title, unit: "count" as const }, { title: OWN.funnel_qualified.title, unit: "count" as const }, { title: OWN.funnel_deal.title, unit: "count" as const }, { title: OWN.funnel_won.title, unit: "count" as const }];
  const tables: ReportTable[] = [];
  const cohort = half || !from.leads || from.leads !== from.deals ? null : await reached(ctx, from, spanOf({ from: since, to: now }, timeZone));
  if (cohort && cohort[0]! > 0) {
    const shown = (step: Step) => OWN[step].title;
    tables.push({
      id: "drop", title: "Where companies stop", note: `Companies that became a lead since ${formatDay(since)}, and how many of them have got further so far. Newer ones may still.`, rowTitle: "Step", bars: true,
      columns: [{ title: "Companies", unit: "count" }, { title: "Of all of them", unit: "rate" }, { title: "Of the step before", unit: "rate" }],
      rows: STEPS.map((step, i) => ({ label: shown(step), values: [cohort[i]!, cohort[i]! / cohort[0]!, i === 0 || cohort[i - 1] === 0 ? null : cohort[i]! / cohort[i - 1]!], opens: [i === 0 ? opens(step, { from: since, to: now }) : null, null, null] })),
    });
  }
  if (answers && !half) tables.push(...answerTables(answers, period, weeks, timeZone));
  let at = 2 + USUAL_WEEKS + TREND_WEEKS;
  for (const months of years) {
    const rows = months.map((month, n) => ({ month, values: STEPS.map((step) => count(step, at + n)) })).filter(({ values }) => values.some((value) => value !== null));
    at += months.length;
    if (rows.length === 0) continue;
    const all: Period = { from: rows[0]!.month.from, to: rows.at(-1)!.month.to };
    const totals = STEPS.map((_, i) => rows.reduce((sum, { values }) => sum + (values[i] ?? 0), 0));
    tables.push({
      id: `year_${months[0]!.from.slice(0, 4)}`, title: `By month, fiscal year from ${MONTH.format(new Date(months[0]!.from))}`, note: "Each company counts once, in the month it first got to a step.", rowTitle: "Month", bars: false, columns,
      rows: [
        ...rows.map(({ month, values }) => ({ label: `${MONTH.format(new Date(month.from))}${month.to === now ? " so far" : ""}`, values, opens: values.map((value, i) => (value ? opens(STEPS[i]!, month) : null)) })),
        { label: "All of these months", total: true, values: totals, opens: totals.map((value, i) => (value > 0 ? opens(STEPS[i]!, all) : null)) },
      ],
    });
  }
  const begin = (["leads", "deals"] as const).flatMap((family) => { const first = starts?.[family]; return first && !half && first > spans.at(-1)!.from ? [`The first ${family === "leads" ? "contact" : "deal"} in your CRM is from ${formatDay(localDay(new Date(first), timeZone))}.`] : []; });
  return {
    report: "funnel", period, before, currency, main: mainOf(cards[0]!, standouts, period),
    numbers: cards.map((card) => numberOf(card, covers[1]![familyOf(card.definition.id as Step)].complete ? count(card.definition.id as Step, 1) : null)),
    trend: cards[0]!.trend.some((point) => point.value !== null) ? trendOf(cards[0]!, "Companies that became a lead in each week.") : null,
    standouts, tables: cards.every((card) => card.value === null) ? [] : tables, notes: [...new Set([...notesOf(cards), ...leftOut, ...begin])], asOf: oldest(cards),
  };
}

const KIND_WORDS = { email: "emails", call: "calls", meeting: "meetings" } as const;
/** Why nobody can say how long a lead waited. null if we can. */
const cantKnow = ({ state, missing }: Knowledge): string | null =>
  state === "ok" ? null : state === "reading" ? "Your CRM's activity is still coming in. Until all of it is here, we can't know who got an answer."
    : state === "off" ? `Your CRM doesn't share ${new Intl.ListFormat("en-US").format(missing.map((kind) => KIND_WORDS[kind]))} with Groundroot, so we can't know how fast a new lead hears back. An owner can choose to copy them in Connections, under your CRM.`
    : "We can't know how fast a new lead hears back. Only HubSpot or Salesforce, connected with a key, tells us when your team emailed, called and met people. Other CRMs and uploaded files don't.";

/** By source and by week, for everyone together. Nothing here says who answered. */
function answerTables({ knowledge, leads, unmatched }: AnswerTimes, period: Period, weeks: readonly Period[], timeZone: string): ReportTable[] {
  const columns: ReportTable["columns"] = [{ title: "Middle time to an answer", unit: "hours" }, { title: "New leads", unit: "count" }, { title: "Got an answer", unit: "count" }];
  const shape = { title: "How fast new leads hear back, by source", rowTitle: "Source", bars: false, columns };
  const why = cantKnow(knowledge);
  if (why) return [{ id: "answers_source", ...shape, note: why, rows: [] }];
  const through = knowledge.through!.getTime(), span = spanOf(period, timeZone);
  const valuesOf = (some: AnswerTimes["leads"]) => [middleWait(some), some.length, some.filter((one) => one.hours !== null).length];
  const row = (label: string, some: AnswerTimes["leads"], total?: true) => ({ label, ...(total && { total }), values: valuesOf(some), opens: [null, null, null] });
  const recent = leads.filter((one) => one.at >= span.from && one.at < span.to);
  const channels = [...new Set(recent.map((one) => one.channel))].map((channel) => ({ channel, some: recent.filter((one) => one.channel === channel) })).sort((a, b) => b.some.length - a.some.length || (a.channel < b.channel ? -1 : 1));
  const note = [
    "The first email, call or meeting with them or their company. Only working hours count: Monday to Friday, 9 to 5. Half of the leads heard back faster than the middle time. Whoever still waits counts as the longest wait, so there is a dash where too few have an answer.",
    unmatched > 0 && `Since ${formatDay(weeks[0]!.from)}, ${unmatched} without an email address or a company ${unmatched === 1 ? "is" : "are"} left out, because nothing can be matched to them.`,
    through < span.to && `Your tools last told us everything on ${formatDay(localDay(knowledge.through!, timeZone))}, so later leads aren't here yet.`,
  ].filter(Boolean).join(" ");
  return [
    { id: "answers_source", ...shape, note, rows: recent.length === 0 ? [] : [...channels.map(({ channel, some }) => row(channel || NO_CHANNEL, some)), row("All new leads", recent, true)] },
    {
      id: "answers_week", ...shape, title: "How fast new leads hear back, by week", rowTitle: "Week from", note: "By the week in which they were new. In the last weeks, some may still get an answer.",
      rows: weeks.map((week) => {
        const { from, to } = spanOf(week, timeZone);
        return through < from ? { label: formatDay(week.from), values: [null, null, null], opens: [null, null, null] } : row(formatDay(week.from), leads.filter((one) => one.at >= from && one.at < to));
      }),
    },
  ];
}

/**
 * Of the companies that became a lead in the span, how many reached each step on that day or later. One that already
 * had a deal didn't get it by way of this. A CRM may save a new deal a moment before its contact, so the day decides,
 * and SQL knows no time zones: it counts what came later, and names the few that came less than a day before.
 */
async function reached({ db, workspace: { timeZone } }: MetricsContext, from: FunnelSources, span: Span): Promise<number[]> {
  const born = sql`${firsts(from)}, born as (select company, at from firsts where step = 'funnel_lead' and at >= ${span.from} and at < ${span.to})`;
  const [later, just] = await Promise.all([
    db.all<{ step: Step; companies: number }>(sql`with ${born} select f.step, count(*) as companies from born b join firsts f on f.company = b.company and f.at >= b.at group by 1`),
    db.all<{ step: Step; born: number; at: number }>(sql`with ${born} select f.step, b.at as born, f.at from born b join firsts f on f.company = b.company and f.at < b.at and f.at > b.at - ${LONGEST_DAY}`),
  ]);
  const dayOf = (at: number) => localDay(new Date(at), timeZone);
  return STEPS.map((step) => (later.find((one) => one.step === step)?.companies ?? 0) + just.filter((one) => one.step === step && dayOf(one.at) === dayOf(one.born)).length);
}
/** The day on which the clocks go back. */
const LONGEST_DAY = 25 * 60 * 60_000;
