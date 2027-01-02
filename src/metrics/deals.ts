// Everything about deals comes from one ledger: every moment a deal changed,
// with its state and amount before and after. The bridge adds up because each
// part is a sum over the same ledger.
//
// How a deal counts when its history is not simple:
// - Several changes at one moment are one step, so their order can't matter.
// - A deal with no history counts as open, at the amount we know, from the day
//   it was created until its close date.
// - Within one period a deal ends in one state. A deal that was won and then
//   reopened in the same period was not won in it.
// - A deal won or lost earlier and now open again goes back in through "raised".
// - An open deal that was deleted, or merged into another, leaves through
//   "lowered". It wasn't lost to anyone.
// - A deal both created and deleted within the period is left out of it.
// - An amount changed after a deal closed changes nothing.
// - A deal that an owner left out (left-out.ts) isn't in the ledger at all, in no period.
//
// Putting the ledger together takes longer than all the rest, so its steps are
// kept in the database (history.ts). Every read below decides inside its own
// statement: the kept steps if nothing has changed since, else the live ones.
import { sql, type SQL } from "drizzle-orm";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import type { Span } from "./periods.ts";
import type { MetricsContext, SplitKind } from "./types.ts";

type Read = Pick<MetricsContext, "db" | "workspace">;

// The state of a deal. A higher one wins when two happen at the same moment.
const BORN = 0, OPEN = 1, LOST = 2, WON = 3, DELETED = 4;
const raw = (value: number) => sql.raw(String(value));
/** A value glued behind its time, so that max() finds the newest one. Times are padded to compare as text. */
const stamp = (time: string) => `printf('%015d', ${time})`;

/** The columns of `steps`, as they are kept in deal_steps. */
const KEPT = "id, at, close_before, close_after, s0, a0, s1, a1";

/**
 * Whether the kept steps of a source hold. The triggers of migration 0008 take away `is_fresh` with every change to what the
 * ledger reads. The rest is what they can't see: another currency, other rules in a newer version, and deals that got other
 * row numbers because someone copied the database.
 */
export const holds = ({ workspace }: Read, sourceId: string): SQL =>
  sql`select without_history from deal_histories where id = ${sourceId} and is_fresh = 1 and currency = ${workspace.currency} and rules = ${rules()} and last_deal is (select max(rowid) from deals)`;

/** Common table expressions up to `steps`: one row per deal and moment. `channel` holds the company's segment when asked to split by that. */
export const ledger = (ctx: Read, sourceId: string, by?: SplitKind): SQL => sql`kept as materialized (${holds(ctx, sourceId)}), ${counted(ctx, sourceId, sql`not exists (select 1 from kept)`, by)},
  steps as (select ${sql.raw(KEPT)} from made
    union all select ${sql.raw(KEPT)} from deal_steps where +source_id = ${sourceId} and exists (select 1 from kept))`;

/** The same steps up to `made`, counted from the deals and their changes. With `when` false, it reads next to nothing and `made` is empty. */
export function counted({ workspace }: Read, sourceId: string, when: SQL, by?: SplitKind): SQL {
  const state = sql.raw(`case when is_open then ${OPEN} when is_won then ${WON} else ${LOST} end`);
  return sql`
  -- What a stage means comes from the CRM's own list for the deal's pipeline. A deal from a file has no pipeline, and
  -- one that moved can name a stage of another pipeline: then it is read from that name everywhere, deals included.
  known as materialized (
    select pipeline_id as pipeline, name, case when avg(is_open) >= 0.5 then ${raw(OPEN)} when max(is_won) then ${raw(WON)} else ${raw(LOST)} end as state
    from stages where source_id = ${sourceId} and ${when} group by pipeline_id, name),
  meanings as materialized (
    select stage, case when avg(is_open) >= 0.5 then ${raw(OPEN)} when sum(is_won) * 2 >= sum(not is_open) then ${raw(WON)} else ${raw(LOST)} end as state
    from (select stage, is_open, is_won from deals where source_id = ${sourceId} and ${when} union all select name, is_open, is_won from stages where source_id = ${sourceId} and ${when}) group by stage),
  -- Deals go by their row number in here, because a number sorts and joins faster than an id.
  mine as materialized (
    select rowid as id, id as deal, created_on, closed_at, deleted_at, stage, pipeline_id as pipeline, amount, ${by === "segment" ? sql`coalesce((select segment from companies c where c.id = deals.company_id), '')` : sql`coalesce(source, '')`} as channel, ${state} as state
    from deals where source_id = ${sourceId} and currency = ${workspace.currency} and deleted_at is not 0),
  traced as materialized (select *, (select origin from deal_events e where e.deal_id = mine.deal order by happened_at limit 1) as origin from mine where ${when}),
  changes as (
    -- An upload only sees that something changed since the last one. The tool's own close date is closer to the truth.
    select d.id, max(d.created_on, case
        when e.origin <> 'upload' or d.state = ${raw(OPEN)} or d.closed_at is null then e.happened_at
        when e.field = 'stage' and e.new_value = d.stage then d.closed_at
        else min(e.happened_at, d.closed_at) end) as at,
      case when e.field <> 'stage' then ${raw(BORN)} when e.new_value = d.stage then d.state else coalesce(k.state, s.state, case
        when lower(e.new_value) glob 'closed*won*' then ${raw(WON)} when lower(e.new_value) glob 'closed*' then ${raw(LOST)} else ${raw(OPEN)} end) end as state,
      case when e.field = 'amount' then ${sql.raw(stamp("e.happened_at"))} || coalesce(e.new_value, '0') end as amount,
      case when e.field = 'close_date' then e.old_value end as close_before, case when e.field = 'close_date' then e.new_value end as close_after
    from traced d cross join deal_events e on e.deal_id = d.deal left join meanings s on e.field = 'stage' and s.stage = e.new_value
      left join known k on e.field = 'stage' and k.pipeline = d.pipeline and k.name = e.new_value
    where e.field in ('stage', 'amount', 'close_date')
    union all select id, created_on, ${raw(BORN)}, case when origin is null then ${sql.raw(stamp("created_on"))} || amount end, null, null from traced
    union all select id, max(created_on, coalesce(closed_at, created_on)), state, null, null, null from traced where origin is null and state <> ${raw(OPEN)}
    union all select id, max(created_on, deleted_at), ${raw(DELETED)}, null, null, null from traced where deleted_at is not null),
  moments as (select id, at, max(state) as state, max(amount) as amount, min(close_before) as close_before, max(close_after) as close_after from changes group by id, at),
  -- What held just before each moment. "earlier" is empty on the first one.
  before as (
    select *, max(at) over w as earlier, max(state) over w as top, max(case when state > 0 then at * 8 + state end) over w % 8 as was,
      cast(substr(max(case when amount is not null then ${sql.raw(stamp("at"))} || amount end) over w, 31) as integer) as had
    from moments window w as (partition by id order by at rows between unbounded preceding and 1 preceding)),
  -- s0 and a0 are the state and amount before. No s0: the deal starts here. No amount: nobody has set one yet.
  -- Nothing brings a deleted deal back. If the tool restores it, the sync clears deleted_at.
  made as materialized (
    select id, at, close_before, close_after,
      case when earlier is null then null when top = ${raw(DELETED)} then ${raw(DELETED)} else coalesce(was, ${raw(OPEN)}) end as s0, had as a0,
      case when ${raw(DELETED)} in (state, top) then ${raw(DELETED)} when state > 0 then state else coalesce(was, ${raw(OPEN)}) end as s1, coalesce(cast(substr(amount, 16) as integer), had) as a1
    from before)`;
}
/** Deals of which we don't know how they got to where they are. */
export const WITHOUT_HISTORY = sql.raw("select count(*) from traced where origin is null or origin = 'upload'");

let known: string | null = null;
/** A fingerprint of the rules above. It is made from their own text, so nobody has to remember to raise a number. */
export function rules(): string {
  if (known) return known;
  const { sql: text } = new SQLiteSyncDialect().sqlToQuery(sql`${counted({ workspace: { currency: "" } } as Read, "", sql`1`)} ${WITHOUT_HISTORY}`);
  // FNV-1a, 64 bits. It only has to differ when the text does.
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text)) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return (known = hash.toString(16));
}

const first = "(a0 is null and a1 is not null)";
/** The deal was won or lost in this step. */
const ends = `(s1 in (${LOST}, ${WON}) and (s0 is null or s0 <> s1 or ${first}))`;

/**
 * One row per span and deal with its part of everything. Needs `steps`, `mine` and `spans`. Sums don't need the
 * steps that change nothing. Rows do, because they show the day of the last one.
 */
const flows = (use: "sums" | "rows"): SQL => {
  const now = "coalesce(a1, 0)";
  // From won to lost, or the other way, is a correction: back in, then out again.
  const back = `(s0 in (${LOST}, ${WON}) and s1 not in (s0, ${DELETED}) and not ${first})`;
  const gone = `(s1 = ${DELETED} and (coalesce(s0, ${OPEN}) = ${OPEN} or ${first}))`;
  const sum = (when: string, value = now) => sql.raw(`sum(case when ${when} then ${value} else 0 end)`);
  const newest = (when: string, value: string) => sql.raw(`max(case when ${when} then ${stamp("at")} || ${value} end)`);
  const pushed = `(s1 = ${OPEN} and close_before is not null and close_after is not null)`;
  return sql`
  -- Most of a long history is older than every span, so it is left out once and not once for each span.
  recent as materialized (select * from steps where at >= (select min(f) from spans) and at < (select max(t) from spans)
    ${use === "sums" ? sql`and (s0 is not s1 or a0 is not a1 or close_before is not null)` : sql``}),
  touched as (
    select s.i, x.id, max(at) as at, max(s0 is null) as born, ${sum(first)} as new,
      ${sum(`s0 = ${OPEN} and a1 > a0`, "a1 - a0")} as up, ${sum(`s0 = ${OPEN} and a1 < a0`, "a0 - a1")} as down,
      ${sum(ends)} as ended, ${sum(back)} as back, ${sum(gone)} as gone, max(${sql.raw(back)} and s1 = ${raw(OPEN)}) as reopened,
      max(at * 8 + s1) % 8 as state, ${newest(ends, now)} as end,
      max(case when ${sql.raw(first)} then at end) as new_at,
      min(case when ${sql.raw(pushed)} then ${sql.raw(stamp("at"))} || close_before end) as close_from,
      ${newest(pushed, "close_after")} as close_to, ${newest(pushed, now)} as close_value
    from spans s cross join recent x on x.at >= s.f and x.at < s.t
    where coalesce(x.s0, 0) <> ${raw(DELETED)} group by s.i, x.id),
  settled as (
    select *, case when state in (${raw(LOST)}, ${raw(WON)}) then cast(substr(end, 16) as integer) end as end_value,
      cast(substr(end, 1, 15) as integer) as end_at
    from touched),
  flows as (
    select i, id, at, born, new, new_at, reopened, state, end_at, end_value, state = ${raw(DELETED)} as deleted, gone, back,
      up + max(0, back - ended - gone + coalesce(end_value, 0)) as raised, down + max(0, ended + gone - back - coalesce(end_value, 0)) as lowered,
      case when substr(close_to, 16, 7) > substr(close_from, 16, 7) and state <> ${raw(DELETED)} then 1 else 0 end as pushed,
      substr(close_from, 16) as close_from, substr(close_to, 16) as close_to, cast(substr(close_to, 1, 15) as integer) as pushed_at, cast(substr(close_value, 16) as integer) as pushed_value
    from settled where not (born and state = ${raw(DELETED)}))`;
};

/**
 * How many deals each window won and lost, by the same rule as `flows`. The windows of the win rate are
 * long and overlap, so this looks only at steps that can matter: those that end a deal or change its state.
 */
const closings = (): SQL => sql`
  turns as materialized (select id, at, s1, ${sql.raw(ends)} as ended from steps where coalesce(s0, 0) <> ${raw(DELETED)} and (s0 is null or s0 <> s1 or ${sql.raw(ends)})),
  closings as (
    select w.i, max(at * 8 + s1) % 8 as state from windows w cross join turns x on x.at >= w.f and x.at < w.t
    group by w.i, x.id having max(ended))`;

/** As a table of its own, because reading the list again for each row is slow. */
export const spansOf = (name: string, spans: readonly { from: number | string; to: number | string }[]): SQL =>
  sql`${sql.raw(name)} as materialized (select value ->> 0 as i, value ->> 1 as f, value ->> 2 as t from json_each(${JSON.stringify(spans.map(({ from, to }, i) => [i, from, to]))}))`;

export type DealFlow = {
  channel: string; created: number; new: number; raised: number; lowered: number;
  won: number; lost: number; pushedDeals: number; pushed: number;
  reopenedDeals: number; deletedDeals: number;
};
export type DealStock = { channel: string; value: number; deals: number; withoutAmount: number };
export type DealTotals = {
  /** What happened in each span, by channel. */
  flows: DealFlow[][];
  /** What was open at each moment, by channel. */
  open: DealStock[][];
  /** How many deals each window won and lost. */
  closed: { won: number; lost: number }[];
  firstAt: number | null; otherCurrency: number; withoutHistory: number;
};

/** All sums about deals in one pass over the ledger. `moments` are the ends, not included. */
export async function dealTotals(ctx: Read, sourceId: string, spans: readonly Span[], moments: readonly number[], windows: readonly Span[] = [], by?: SplitKind): Promise<DealTotals> {
  const marks = [...new Set(moments)].sort((a, b) => a - b);
  // How many of the moments a step comes after. Written out, because a question to a list for each step is slow.
  const passed = marks.length === 0 ? sql`0` : sql.raw(`case ${marks.map((mark, i) => `when x.at < ${Number(mark)} then ${i}`).join(" ")} else ${marks.length} end`);
  const rows = await ctx.db.all<{ kind: string; i: number; channel: string } & Record<`n${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10}`, number>>(sql`
  with ${ledger(ctx, sourceId, by)}, ${spansOf("spans", spans)}, ${flows("sums")}, ${spansOf("windows", windows)}, ${closings()}
  select 'flow' as kind, i, channel, sum(born) as n1, sum(new) as n2, sum(raised) as n3, sum(lowered) as n4,
    sum(case when f.state = ${raw(WON)} then coalesce(end_value, 0) else 0 end) as n5, sum(case when f.state = ${raw(LOST)} then coalesce(end_value, 0) else 0 end) as n6,
    sum(pushed) as n7, sum(case when pushed then pushed_value else 0 end) as n8, sum(reopened and f.state = ${raw(OPEN)}) as n9, sum(deleted and gone > 0) as n10
  from flows f join mine d on d.id = f.id group by i, channel
  union all
  select 'open', ${passed}, channel,
    sum((s1 = 1) * coalesce(a1, 0) - (s0 is 1) * coalesce(a0, 0)), sum((s1 = 1) - (s0 is 1)), sum((s1 = 1 and a1 is null) - (s0 is 1 and a0 is null)), 0, 0, 0, 0, 0, 0, 0
  from steps x join mine d on d.id = x.id
  -- Any other step leaves what is open as it was.
  where (s1 = 1 or s0 is 1) and (s0 is not s1 or a1 is not a0) group by 2, 3
  union all
  select 'closed', i, '', sum(state = ${raw(WON)}), sum(state = ${raw(LOST)}), 0, 0, 0, 0, 0, 0, 0, 0 from closings group by i
  union all
  select 'about', 0, '', (select min(created_on) from mine), (select count(*) from deals where source_id = ${sourceId} and currency <> ${ctx.workspace.currency} and deleted_at is null),
    coalesce((select without_history from kept), (${WITHOUT_HISTORY})), 0, 0, 0, 0, 0, 0, 0`);

  const totals: DealTotals = { flows: spans.map(() => []), open: [], closed: windows.map(() => ({ won: 0, lost: 0 })), firstAt: null, otherCurrency: 0, withoutHistory: 0 };
  const steps = new Map<number, DealStock[]>();
  for (const row of rows) {
    const { channel, n1, n2, n3 } = row;
    if (row.kind === "flow") totals.flows[row.i]!.push({ channel, created: n1, new: n2, raised: n3, lowered: row.n4, won: row.n5, lost: row.n6, pushedDeals: row.n7, pushed: row.n8, reopenedDeals: row.n9, deletedDeals: row.n10 });
    else if (row.kind === "open") steps.set(row.i, [...(steps.get(row.i) ?? []), { channel, value: n1, deals: n2, withoutAmount: n3 }]);
    else if (row.kind === "closed") totals.closed[row.i] = { won: n1, lost: n2 };
    else Object.assign(totals, { firstAt: n1, otherCurrency: n2, withoutHistory: n3 });
  }
  // Each group holds the changes between two moments, so adding them up in order gives what was open at each.
  const running = new Map<string, DealStock>();
  const at = new Map<number, DealStock[]>();
  marks.forEach((mark, i) => {
    for (const change of steps.get(i) ?? []) {
      const before = running.get(change.channel) ?? { channel: change.channel, value: 0, deals: 0, withoutAmount: 0 };
      running.set(change.channel, { channel: change.channel, value: before.value + change.value, deals: before.deals + change.deals, withoutAmount: before.withoutAmount + change.withoutAmount });
    }
    at.set(mark, [...running.values()].filter((stock) => stock.deals > 0));
  });
  totals.open = moments.map((moment) => at.get(moment)!);
  return totals;
}

export type DealPart = "created" | "new" | "raised" | "lowered" | "won" | "lost" | "closed" | "pushed" | "pushed_count" | "open";
export type DealRow = { id: string; title: string; company: string | null; at: number; value: number; state: number; reopened: number; deleted: number; closeFrom: string | null; closeTo: string | null; total: number };
export type Cursor = { value: number; id: string };

/** The deals behind one number, largest first. */
export async function dealRows(ctx: Read, sourceId: string, part: DealPart, span: Span, page: { channel?: string; after: Cursor | null; size: number }): Promise<DealRow[]> {
  const ended = (state: number) => sql`f.state = ${raw(state)} and f.end_value is not null`;
  const pick: Record<Exclude<DealPart, "open">, [value: SQL, at: SQL, where: SQL]> = {
    created: [sql`1`, sql`d.created_on`, sql`f.born`],
    new: [sql`f.new`, sql`f.new_at`, sql`f.new > 0`],
    raised: [sql`f.raised`, sql`f.at`, sql`f.raised > 0`],
    lowered: [sql`f.lowered`, sql`f.at`, sql`f.lowered > 0`],
    won: [sql`f.end_value`, sql`f.end_at`, ended(WON)],
    lost: [sql`f.end_value`, sql`f.end_at`, ended(LOST)],
    closed: [sql`f.state = ${raw(WON)}`, sql`f.end_at`, sql`f.state in (${raw(LOST)}, ${raw(WON)}) and f.end_value is not null`],
    pushed: [sql`f.pushed_value`, sql`f.pushed_at`, sql`f.pushed`],
    pushed_count: [sql`1`, sql`f.pushed_at`, sql`f.pushed`],
  };
  const found = part === "open"
    // With one max(), SQLite takes the other columns from the row that holds it.
    ? sql`found as (select id, created_on as at, coalesce(a1, 0) as value, 1 as state, 0 as reopened, 0 as deleted, null as close_from, null as close_to
        from (select x.id, max(x.at), x.a1, x.s1, d.created_on from steps x join mine d on d.id = x.id where x.at < ${span.to} group by x.id) where s1 = ${raw(OPEN)})`
    : sql`${flows("rows")}, found as (select f.id, ${pick[part][1]} as at, ${pick[part][0]} as value, f.state, f.reopened, f.deleted, f.close_from, f.close_to from flows f join mine d on d.id = f.id where ${pick[part][2]})`;
  const { channel, after, size } = page;
  return ctx.db.all<DealRow>(sql`
  with ${ledger(ctx, sourceId)}, ${spansOf("spans", [span])}, ${found},
  chosen as (select f.* from found f join mine d on d.id = f.id ${channel === undefined ? sql`` : sql`where d.channel = ${channel}`})
  select r.id, r.name as title, o.name as company, c.at, c.value, c.state, c.reopened, c.deleted, c.close_from as closeFrom, c.close_to as closeTo, (select count(*) from chosen) as total
  from chosen c join deals r on r.rowid = c.id left join companies o on o.id = r.company_id
  ${after ? sql`where c.value < ${after.value} or (c.value = ${after.value} and r.id > ${after.id})` : sql``}
  order by c.value desc, r.id limit ${size}`);
}
/** The deals that were open at a moment, each with its stage then and since when it was in it. Needs the ledger. */
const placed = (sourceId: string, moment: number): SQL => sql`
  open_then as materialized (
    select id, a1 as amount from (select id, max(at), a1, s1 from steps where at < ${moment} group by id) where s1 = ${raw(OPEN)}),
  staged as materialized (
    select o.id, o.amount, d.id as deal, d.pipeline_id, d.stage_id, d.stage as stage_now, coalesce(e.new_value, d.stage) as stage, coalesce(e.happened_at, d.created_on) as since
    from open_then o join deals d on d.rowid = o.id left join deal_events e on e.id = (
      select id from deal_events where deal_id = d.id and field = 'stage' and happened_at < ${moment} order by happened_at desc, id desc limit 1)),
  -- Two pipelines can have stages of the same name, so a name counts only within the deal's own pipeline. A deal that
  -- came from a file, or before we kept pipelines, has none, and then its stage is known by name alone.
  placed as materialized (
    select x.*, coalesce(s.name, x.stage) as stage_name, s.id as known_stage, s.position, p.id as known_pipeline, p.name as pipeline_name, p.position as pipeline_position,
      cast((${moment} - x.since) / 86400000 as integer) as days
    from staged x left join stages s on s.id = case when x.stage = x.stage_now and x.stage_id is not null then x.stage_id
      else (select id from stages where source_id = ${sourceId} and pipeline_id = x.pipeline_id and (name = x.stage or external_id = x.stage) order by position limit 1) end
    left join pipelines p on p.id = coalesce(s.pipeline_id, x.pipeline_id))`;

/** `key` tells a stage apart from one with the same name in another pipeline. */
const stageKey = sql.raw("coalesce(known_stage, coalesce(known_pipeline, '') || ':' || stage_name)");
export type StageStock = { key: string; stage: string; pipeline: string | null; deals: number; value: number; /** The middle one. */ days: number };
/** What was open at a moment, by pipeline and stage, in the CRM's own order. */
export const stageTotals = (ctx: Read, sourceId: string, moment: number): Promise<StageStock[]> => ctx.db.all<StageStock>(sql`
  with ${ledger(ctx, sourceId)}, ${placed(sourceId, moment)},
  ranked as (select *, ${stageKey} as stage_key, row_number() over (partition by ${stageKey} order by days) as n, count(*) over (partition by ${stageKey}) as deals from placed)
  select stage_key as key, stage_name as stage, pipeline_name as pipeline, max(deals) as deals, coalesce(sum(amount), 0) as value, avg(case when n in ((deals + 1) / 2, (deals + 2) / 2) then days end) as days
  from ranked group by stage_key order by pipeline_position is null, max(pipeline_position), pipeline_name, max(position) is null, max(position), stage_name`);

export type StageRow = { id: string; title: string; company: string | null; at: number; value: number; days: number; total: number };
export const stageRows = (ctx: Read, sourceId: string, moment: number, key: string, page: { after: Cursor | null; size: number }): Promise<StageRow[]> => ctx.db.all<StageRow>(sql`
  with ${ledger(ctx, sourceId)}, ${placed(sourceId, moment)},
  chosen as (select deal as id, coalesce(amount, 0) as value, since as at, days from placed where ${stageKey} = ${key})
  select c.id, r.name as title, o.name as company, c.at, c.value, c.days, (select count(*) from chosen) as total
  from chosen c join deals r on r.id = c.id left join companies o on o.id = r.company_id
  ${page.after ? sql`where c.value < ${page.after.value} or (c.value = ${page.after.value} and c.id > ${page.after.id})` : sql``}
  order by c.value desc, c.id limit ${page.size}`);

export const DEAL_STATE = { OPEN, LOST, WON, DELETED } as const;
