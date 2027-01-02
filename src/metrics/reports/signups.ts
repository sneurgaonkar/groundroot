// The Signups report, for a company whose product people can start by
// themselves: who signed up, how far they got, who is stuck and who came back.
// Whoever doesn't count is left out everywhere, and named by the reason.
import { sql, type SQL } from "drizzle-orm";
import { addDays, formatDay, localDay } from "../../core/dates.ts";
import { LEFT_OUT, type LeftOut } from "../../signups/rules.ts";
import { readRules, type SignupRules } from "../../signups/shape.ts";
import { compared, expected, TREND_WEEKS } from "../board.ts";
import { spansOf, type Cursor } from "../deals.ts";
import { spanOf, today, weeksUpTo } from "../periods.ts";
import { coverage, isLate, pickSources, tooFew } from "../sources.ts";
import { standoutsOf } from "../standouts.ts";
import { USUAL_WEEKS } from "../usual.ts";
import type { MetricsContext, Period } from "../types.ts";
import { mainOf, notesOf, numberOf, oldest, trendOf, windows, type Opens, type Report, type ReportCard, type ReportTable } from "./shape.ts";
import { wordsOf } from "./words.ts";

export const SIGNUP_NUMBERS = ["signups", "signups_set_up", "signups_used"] as const;
export type SignupNumber = (typeof SIGNUP_NUMBERS)[number];
/** The rows behind the tables. */
export const SIGNUP_SHOWS = [...SIGNUP_NUMBERS, "signups_reached", "signups_stuck"] as const;
export type SignupShow = (typeof SIGNUP_SHOWS)[number];

/** Someone who signed up in the last week may still be at it. */
const STUCK_AFTER_DAYS = 7;
const NOBODY = "signed_up", BACK = "back", USE = "use";

const USED = sql`s.steps_json ->> 'use'`;
/** The moment that puts someone into a number. Set-up is done with the last step, whichever that was. */
const momentOf = (show: SignupNumber, steps: number): SQL => (show === "signups" ? sql`s.signed_up_at` : show === "signups_used" ? USED
  : steps === 0 ? sql`null` : steps === 1 ? sql`s.steps_json ->> 's1'` : sql`max(${sql.join(Array.from({ length: steps }, (_, i) => sql`s.steps_json ->> ${`s${i + 1}`}`), sql`, `)})`);

/** How far each person got: every step by itself, because people skip some. */
const REACHED = (steps: number) => [NOBODY, ...Array.from({ length: steps }, (_, i) => `s${i + 1}`), USE, BACK];
const reachedIs = (step: string): SQL => (step === NOBODY ? sql`1` : step === BACK ? sql`${USED} is not null and s.last_seen_at >= ${USED} + 86400000` : sql`s.steps_json ->> ${step} is not null`);
/** The furthest of the setup steps in their order. */
const furthest = (steps: number): SQL => (steps === 0 ? sql`'signed_up'` : sql`case ${sql.join(Array.from({ length: steps }, (_, i) => sql`when s.steps_json ->> ${`s${steps - i}`} is not null then ${`s${steps - i}`}`), sql` `)} else ${NOBODY} end`);

const rulesOf = ({ workspace }: MetricsContext): SignupRules => readRules(workspace.signupRulesJson);
const nameOf = (rules: SignupRules, step: string): string => (step === NOBODY ? "Signed up" : step === USE ? "First real use" : step === BACK ? "Came back later" : rules.steps[Number(step.slice(1)) - 1]?.name ?? `Step ${step.slice(1)}`);
/** Someone with only a file has no rules yet, and still has steps. */
async function stepsIn({ db, workspace }: MetricsContext, source: string): Promise<number> {
  const named = rulesOf({ workspace } as MetricsContext).steps.length;
  if (named > 0) return named;
  return (await db.get<{ n: number }>(sql`select coalesce(max(cast(substr(j.key, 2) as integer)), 0) as n from signups s, json_each(s.steps_json) j where s.source_id = ${source} and j.key glob 's[1-6]'`))?.n ?? 0;
}

export async function signups(ctx: MetricsContext): Promise<Report> {
  const { db, workspace: { timeZone, currency } } = ctx;
  const { period, before } = windows(ctx);
  const rules = rulesOf(ctx);
  const [{ sources, without }, words] = await Promise.all([pickSources(ctx, ["signups", "leads"]), wordsOf(ctx, SIGNUP_NUMBERS)]);
  const source = sources.signups;
  const id = source?.id ?? "";
  const [steps, first] = await Promise.all([stepsIn(ctx, id), db.get<{ at: number | null }>(sql`select min(signed_up_at) as at from signups where source_id = ${id}`)]);
  // A file has a column for real use. In PostHog it is an event, and not every product has one yet.
  const uses = source?.kind !== "posthog" || rules.use !== null;
  const usual = weeksUpTo(addDays(period.from, -7), USUAL_WEEKS), weeks = weeksUpTo(addDays(period.to, -6), TREND_WEEKS);
  const periods = [period, before, ...usual, ...weeks], spans = periods.map((one) => spanOf(one, timeZone));
  const counts = await db.all<{ show: SignupNumber; i: number; people: number }>(sql`
    with ${spansOf("spans", spans)}, moments as (${sql.join(SIGNUP_NUMBERS.map((show) => sql`select ${show} as show, ${momentOf(show, steps)} as at from signups s where s.source_id = ${id} and s.left_out is null`), sql` union all `)})
    select m.show, p.i, count(*) as people from spans p cross join moments m on m.at >= p.f and m.at < p.t group by 1, 2`);
  const covers = periods.map((one, i) => {
    const cover = coverage(ctx, "signups", source, one, spans[i]!, without.signups);
    if (!source && without.signups && rules.signup === null) return { ...cover, notes: [`${without.signups.label} is connected, and no event counts as a signup yet. An owner can pick one under Connections.`] };
    return first?.at && spans[i]!.to <= first.at ? { ...cover, known: false } : { ...cover, complete: cover.complete && !!first?.at && first.at <= spans[i]!.from };
  });
  const count = (show: SignupNumber, i: number) => (covers[i]!.known && !(show === "signups_set_up" && steps === 0) ? counts.find((row) => row.show === show && row.i === i)?.people ?? 0 : null);

  const cards = words.filter(({ id: show }) => (show !== "signups_set_up" || steps > 0) && (show !== "signups_used" || uses)).map((definition): ReportCard => {
    const show = definition.id as SignupNumber;
    const card = {
      definition, period, currency: null, value: count(show, 0), parts: [], against: [], asOf: source?.lastOkAt ? new Date(source.lastOkAt).toISOString() : null, late: !!source && isLate(source, ctx.now), sample: source?.route === "sample",
      complete: covers[0]!.complete, notes: covers[0]!.notes,
      trend: weeks.map((week, n) => { const i = 2 + USUAL_WEEKS + n; return { weekStart: week.from, value: count(show, i), complete: covers[i]!.complete, definitionVersion: definition.version }; }),
    };
    const comparison = compared(card, true, usual.map((_, n) => count(show, 2 + n)), tooFew(sources, ["signups"]), false);
    return { ...card, comparison, expected: expected({ ...card, comparison }, false) };
  });
  const standouts = standoutsOf(cards, SIGNUP_NUMBERS);
  const known = covers[0]!.known;
  const [drop, stuck, left, crm] = known ? await Promise.all([dropTable(ctx, id, rules, steps, period, uses), uses ? stuckTable(ctx, id, rules, steps, period) : null, leftOutTable(ctx, id, source!.kind, source!.label, period), crmTable(ctx, id, period, sources.leads?.route === source!.route || (sources.leads?.route !== "sample" && source!.route !== "sample") ? sources.leads : undefined)]) : [null, null, null, null];
  return {
    report: "signups", period, before, currency, main: mainOf(cards[0]!, standouts, period),
    numbers: cards.map((card) => numberOf(card, covers[1]!.complete ? count(card.definition.id as SignupNumber, 1) : null)),
    trend: cards[0]!.trend.some((point) => point.value !== null) ? trendOf(cards[0]!, "People who signed up in each week.") : null,
    standouts, tables: [drop, stuck, left?.table, crm?.table].filter((one) => !!one), asOf: oldest(cards.slice(0, 1)),
    notes: [...new Set([...notesOf(cards), ...(left?.notes ?? []), ...(crm?.notes ?? []), ...(source && !uses ? ["No event counts as real use yet, so this page stops at the setup steps. An owner can pick one under Connections."] : []), ...(known && source!.kind === "posthog" ? ["Charts that you saved in PostHog aren't read. A chart there with other events, filters or days can show another number."] : [])])],
  };
}

const opens = (show: SignupShow, part: string | null, days: Period): Opens => ({ show, part, ...days });

/** Of everyone who signed up in these days, how many did each thing so far. */
async function dropTable({ db, workspace: { timeZone } }: MetricsContext, id: string, rules: SignupRules, steps: number, period: Period, uses: boolean): Promise<ReportTable | null> {
  const span = spanOf(period, timeZone), all = REACHED(steps).filter((step) => uses || (step !== USE && step !== BACK));
  const row = await db.get<Record<string, number>>(sql`select ${sql.join(all.map((step) => sql`count(case when ${reachedIs(step)} then 1 end) as ${sql.identifier(step)}`), sql`, `)} from signups s where s.source_id = ${id} and s.left_out is null and s.signed_up_at >= ${span.from} and s.signed_up_at < ${span.to}`);
  const total = row?.[NOBODY] ?? 0;
  if (total === 0) return null;
  return {
    id: "steps", title: "How far they got", rowTitle: "Step", bars: true,
    note: "Everyone who signed up in these 28 days, and what they have done so far. The newest ones may still. People can skip a step, so a later one can be higher.",
    columns: [{ title: "People", unit: "count" }, { title: "Of all of them", unit: "rate" }],
    rows: all.map((step) => ({ label: nameOf(rules, step), values: [row![step]!, row![step]! / total], opens: [row![step]! > 0 ? opens("signups_reached", step, period) : null, null] })),
  };
}

const stuckDays = (period: Period, now: string): Period => { const last = addDays(now, -STUCK_AFTER_DAYS); return { from: addDays(period.from, -28), to: last < period.to ? last : period.to }; };
async function stuckTable(ctx: MetricsContext, id: string, rules: SignupRules, steps: number, period: Period): Promise<ReportTable | null> {
  const days = stuckDays(period, today(ctx)), span = spanOf(days, ctx.workspace.timeZone);
  const rows = await ctx.db.all<{ step: string; people: number; days: number }>(sql`select ${furthest(steps)} as step, count(*) as people, cast(avg(${ctx.now.getTime()} - s.signed_up_at) / 86400000 as integer) as days
    from signups s where s.source_id = ${id} and s.left_out is null and ${USED} is null and s.signed_up_at >= ${span.from} and s.signed_up_at < ${span.to} group by 1`);
  if (rows.length === 0) return null;
  return {
    id: "stuck", title: "Who is stuck", rowTitle: "The last thing they did", bars: true,
    note: `People who signed up from ${formatDay(days.from)} to ${formatDay(days.to)}, at least ${STUCK_AFTER_DAYS} days ago, and haven't really used the product yet.`,
    columns: [{ title: "People", unit: "count" }, { title: "Average time since they signed up", unit: "days" }],
    rows: REACHED(steps).flatMap((step) => rows.filter((row) => row.step === step).map((row) => ({ label: nameOf(rules, step), values: [row.people, row.days], opens: [opens("signups_stuck", step, days), null] }))),
  };
}

/** Adds up to what the tool itself shows, so that nobody has to wonder which number is right. */
async function leftOutTable({ db, workspace: { timeZone } }: MetricsContext, id: string, kind: string, label: string, period: Period): Promise<{ table: ReportTable; notes: string[] }> {
  const span = spanOf(period, timeZone);
  const [rows, tool] = await Promise.all([
    db.all<{ why: LeftOut | null; people: number }>(sql`select left_out as why, count(*) as people from signups where source_id = ${id} and signed_up_at >= ${span.from} and signed_up_at < ${span.to} group by 1`),
    db.get<{ value: number }>(sql`select value from daily_metrics where source_id = ${id} and metric = 'signups_28_days' and day = ${period.to}`),
  ]);
  const of = (why: LeftOut | null) => rows.find((row) => row.why === why)?.people ?? 0;
  const reasons = Object.keys(LEFT_OUT) as LeftOut[];
  const all = rows.reduce((sum, row) => sum + row.people, 0);
  const line = (name: string, value: number, total?: true) => ({ label: name, values: [value], opens: [null], ...(total && { total }) });
  const gap = tool ? tool.value - all : 0;
  const others = rows.filter((row) => row.why !== null && !reasons.includes(row.why)).reduce((sum, row) => sum + row.people, 0);
  return {
    table: {
      id: "left_out", title: tool ? `From ${label}'s number to this one` : "Who is left out", rowTitle: "Signups in these 28 days", bars: false,
      note: "An owner sets who doesn't count, under Connections.", columns: [{ title: "People", unit: "count" }],
      rows: [
        line(tool ? `${label} counts` : "In the file", tool?.value ?? all, true),
        ...reasons.map((why) => line(LEFT_OUT[why], of(why) === 0 ? 0 : -of(why))), ...(others > 0 ? [line("Another reason", -others)] : []),
        ...(gap === 0 ? [] : [line(gap > 0 ? "Signed up before too, asked to be forgotten, or changed there since" : `Not in ${label}'s count any more, such as people merged there since`, -gap)]),
        line("Counted here", of(null), true),
      ],
    },
    notes: kind === "posthog" && !tool ? [`${label}'s own count for these days comes in with the next sync.`] : [],
  };
}

/** The other source of this page. If it is missing or late, only this part says so. */
async function crmTable(ctx: MetricsContext, id: string, period: Period, crm: Awaited<ReturnType<typeof pickSources>>["sources"]["leads"]): Promise<{ table: ReportTable | null; notes: string[] }> {
  if (!crm) return { table: null, notes: ["No CRM has brought contacts yet, so this can't say which signups sales already knows."] };
  const span = spanOf(period, ctx.workspace.timeZone);
  const row = await ctx.db.get<{ known: number; deal: number; unknown: number }>(sql`select count(s.lead_id) as known, count(case when s.lead_id is null then 1 end) as unknown,
    count(case when s.lead_id is not null and exists (select 1 from deals d where d.company_id = s.company_id and d.source_id = ${crm.id} and d.deleted_at is null) then 1 end) as deal
    from signups s where s.source_id = ${id} and s.left_out is null and s.signed_up_at >= ${span.from} and s.signed_up_at < ${span.to}`);
  if (!row || row.known + row.unknown === 0) return { table: null, notes: [] };
  const late = isLate(crm, ctx.now);
  return {
    table: {
      id: "crm", title: "In your CRM", rowTitle: "Signups in these 28 days", bars: true, columns: [{ title: "People", unit: "count" }],
      note: `Found by email in ${crm.label}, as a one-way fingerprint.${late ? ` ${crm.label} is late: ${crm.lastOkAt ? `it last sent data on ${formatDay(localDay(new Date(crm.lastOkAt), ctx.workspace.timeZone))}` : "it is still loading"}. So this part can be too low. The rest of the page is not affected.` : ""}`,
      rows: [["A contact there", row.known], ["Their company has a deal", row.deal], ["Not there, or without an email", row.unknown]].map(([label, value]) => ({ label: label as string, values: [value as number], opens: [null] })),
    },
    notes: [],
  };
}

export type SignupRow = { id: string; company: string | null; at: number; step: string; total: number };
/** The people behind one number, newest first. They have no name here, so the company stands for them, if we know it. */
export async function signupRows(ctx: MetricsContext, show: SignupShow, period: Period, { part, after, size }: { part?: string; after: Cursor | null; size: number }): Promise<{ rows: SignupRow[]; name: (step: string) => string }> {
  const { signups: source } = (await pickSources(ctx, ["signups"])).sources;
  const rules = rulesOf(ctx), name = (step: string) => nameOf(rules, step);
  if (!source) return { rows: [], name };
  const steps = await stepsIn(ctx, source.id), span = spanOf(period, ctx.workspace.timeZone);
  const at = show === "signups_set_up" || show === "signups_used" ? momentOf(show, steps) : sql`s.signed_up_at`;
  const only = show === "signups_stuck" ? sql`and ${USED} is null and ${furthest(steps)} = ${part ?? ""}` : show === "signups_reached" ? (REACHED(steps).includes(part ?? "") ? sql`and ${reachedIs(part!)}` : sql`and 0`) : sql``;
  const rows = await ctx.db.all<SignupRow>(sql`with chosen as (select s.id, s.company_id, ${at} as at, case when ${USED} is not null then 'use' else ${furthest(steps)} end as step from signups s where s.source_id = ${source.id} and s.left_out is null ${only})
    select c.id, o.name as company, c.at, c.step, (select count(*) from chosen where at >= ${span.from} and at < ${span.to}) as total from chosen c left join companies o on o.id = c.company_id
    where c.at >= ${span.from} and c.at < ${span.to} ${after ? sql`and (c.at < ${after.value} or (c.at = ${after.value} and c.id > ${after.id}))` : sql``} order by c.at desc, c.id limit ${size}`);
  return { rows, name };
}
