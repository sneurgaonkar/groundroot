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
import { sql, type SQL } from "drizzle-orm";
import type { Span } from "./periods.ts";
import type { MetricsContext } from "./types.ts";

type Read = Pick<MetricsContext, "db" | "workspace">;

// The state of a deal. A higher one wins when two happen at the same moment.
const BORN = 0, OPEN = 1, LOST = 2, WON = 3, DELETED = 4;
const raw = (value: number) => sql.raw(String(value));
/** A value glued behind its time, so that max() finds the newest one. Times are padded to compare as text. */
const stamp = (time: string) => `printf('%015d', ${time})`;

/** Common table expressions up to `steps`: one row per deal and moment. */
function ledger({ workspace }: Read, sourceId: string): SQL {
  const state = sql.raw(`case when is_open then ${OPEN} when is_won then ${WON} else ${LOST} end`);
  return sql`
  -- A tool's stages can be plain ids, so what a stage means is read from the deals that are in it now.
  stages as materialized (
    select stage, case when avg(is_open) >= 0.5 then ${raw(OPEN)} when sum(is_won) * 2 >= sum(not is_open) then ${raw(WON)} else ${raw(LOST)} end as state
    from deals where source_id = ${sourceId} group by stage),
  mine as materialized (
    select id, created_on, closed_at, deleted_at, stage, amount, coalesce(source, '') as channel, ${state} as state,
      (select origin from deal_events e where e.deal_id = deals.id order by happened_at limit 1) as origin
    from deals where source_id = ${sourceId} and currency = ${workspace.currency}),
  changes as (
    -- An upload only sees that something changed since the last one. The tool's own close date is closer to the truth.
    select d.id, max(d.created_on, case
        when e.origin <> 'upload' or d.state = ${raw(OPEN)} or d.closed_at is null then e.happened_at
        when e.field = 'stage' and e.new_value = d.stage then d.closed_at
        else min(e.happened_at, d.closed_at) end) as at,
      case when e.field <> 'stage' then ${raw(BORN)} when e.new_value = d.stage then d.state else coalesce(s.state, case
        when lower(e.new_value) glob 'closed*won*' then ${raw(WON)} when lower(e.new_value) glob 'closed*' then ${raw(LOST)} else ${raw(OPEN)} end) end as state,
      case when e.field = 'amount' then ${sql.raw(stamp("e.happened_at"))} || coalesce(e.new_value, '0') end as amount,
      case when e.field = 'close_date' then e.old_value end as close_before, case when e.field = 'close_date' then e.new_value end as close_after
    from mine d cross join deal_events e on e.deal_id = d.id left join stages s on e.field = 'stage' and s.stage = e.new_value
    where e.field in ('stage', 'amount', 'close_date')
    union all select id, created_on, ${raw(BORN)}, case when origin is null then ${sql.raw(stamp("created_on"))} || amount end, null, null from mine
    union all select id, max(created_on, coalesce(closed_at, created_on)), state, null, null, null from mine where origin is null and state <> ${raw(OPEN)}
    union all select id, max(created_on, deleted_at), ${raw(DELETED)}, null, null, null from mine where deleted_at is not null),
  moments as (select id, at, max(state) as state, max(amount) as amount, min(close_before) as close_before, max(close_after) as close_after from changes group by id, at),
  filled as (
    select id, at, close_before, close_after,
      -- Nothing brings a deleted deal back. If the tool restores it, the sync clears deleted_at.
      case when max(state) over w = ${raw(DELETED)} then ${raw(DELETED)} else cast(substr(max(case when state > 0 then ${sql.raw(stamp("at"))} || state end) over w, 16) as integer) end as s1,
      cast(substr(max(${sql.raw(stamp("at"))} || amount) over w, 31) as integer) as a1
    from moments window w as (partition by id order by at)),
  -- s0 and a0 are the state and amount before. No s0: the deal starts here. No amount: nobody has set one yet.
  steps as materialized (
    select id, at, close_before, close_after, coalesce(s1, 1) as s1, a1, lag(coalesce(s1, 1)) over w as s0, lag(a1) over w as a0
    from filled window w as (partition by id order by at))`;
}

/** One row per span and deal with its part of everything. Needs `steps`, `mine` and `spans`. */
const flows = (): SQL => {
  const first = "(a0 is null and a1 is not null)";
  const now = "coalesce(a1, 0)";
  const ends = `(s1 in (${LOST}, ${WON}) and (s0 is null or s0 <> s1 or ${first}))`;
  // From won to lost, or the other way, is a correction: back in, then out again.
  const back = `(s0 in (${LOST}, ${WON}) and s1 not in (s0, ${DELETED}) and not ${first})`;
  const gone = `(s1 = ${DELETED} and (coalesce(s0, ${OPEN}) = ${OPEN} or ${first}))`;
  const sum = (when: string, value = now) => sql.raw(`sum(case when ${when} then ${value} else 0 end)`);
  const newest = (when: string, value: string) => sql.raw(`max(case when ${when} then ${stamp("at")} || ${value} end)`);
  const pushed = `(s1 = ${OPEN} and close_before is not null and close_after is not null)`;
  return sql`
  touched as (
    select s.i, x.id, max(at) as at, max(s0 is null) as born, ${sum(first)} as new,
      ${sum(`s0 = ${OPEN} and a1 > a0`, "a1 - a0")} as up, ${sum(`s0 = ${OPEN} and a1 < a0`, "a0 - a1")} as down,
      ${sum(ends)} as ended, ${sum(back)} as back, ${sum(gone)} as gone, max(${sql.raw(back)} and s1 = ${raw(OPEN)}) as reopened,
      ${newest("1", "s1")} as last, ${newest(ends, now)} as end,
      max(case when ${sql.raw(first)} then at end) as new_at,
      min(case when ${sql.raw(pushed)} then ${sql.raw(stamp("at"))} || close_before end) as close_from,
      ${newest(pushed, "close_after")} as close_to, ${newest(pushed, now)} as close_value
    from spans s cross join steps x on x.at >= s.f and x.at < s.t
    where coalesce(x.s0, 0) <> ${raw(DELETED)} group by s.i, x.id),
  settled as (
    select *, cast(substr(last, 16) as integer) as state, case when substr(last, 16) in (${sql.raw(`'${LOST}', '${WON}'`)}) then cast(substr(end, 16) as integer) end as end_value,
      cast(substr(end, 1, 15) as integer) as end_at
    from touched),
  flows as (
    select i, id, at, born, new, new_at, reopened, state, end_at, end_value, state = ${raw(DELETED)} as deleted, gone, back,
      up + max(0, back - ended - gone + coalesce(end_value, 0)) as raised, down + max(0, ended + gone - back - coalesce(end_value, 0)) as lowered,
      case when substr(close_to, 16, 7) > substr(close_from, 16, 7) and state <> ${raw(DELETED)} then 1 else 0 end as pushed,
      substr(close_from, 16) as close_from, substr(close_to, 16) as close_to, cast(substr(close_to, 1, 15) as integer) as pushed_at, cast(substr(close_value, 16) as integer) as pushed_value
    from settled where not (born and state = ${raw(DELETED)}))`;
};

const spansOf = (spans: readonly Span[]): SQL =>
  sql`spans as materialized (select value ->> 0 as i, value ->> 1 as f, value ->> 2 as t from json_each(${JSON.stringify(spans.map(({ from, to }, i) => [i, from, to]))}))`;

export type DealFlow = {
  channel: string; created: number; new: number; raised: number; lowered: number;
  wonDeals: number; won: number; lostDeals: number; lost: number; pushedDeals: number; pushed: number;
  reopenedDeals: number; deletedDeals: number;
};
export type DealStock = { channel: string; value: number; deals: number; withoutAmount: number };
export type DealTotals = {
  /** What happened in each span, by channel. */
  flows: DealFlow[][];
  /** What was open at each moment, by channel. */
  open: DealStock[][];
  firstAt: number | null; otherCurrency: number; withoutHistory: number;
};

/** All sums about deals in one pass over the ledger. `moments` are the ends, not included. */
export async function dealTotals(ctx: Read, sourceId: string, spans: readonly Span[], moments: readonly number[]): Promise<DealTotals> {
  const marks = [...new Set(moments)].sort((a, b) => a - b);
  const rows = await ctx.db.all<{ kind: string; i: number; channel: string } & Record<`n${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12}`, number>>(sql`
  with ${ledger(ctx, sourceId)}, ${spansOf(spans)}, ${flows()},
  marks as materialized (select value as t from json_each(${JSON.stringify(marks)}))
  select 'flow' as kind, i, channel, sum(born) as n1, sum(new) as n2, sum(raised) as n3, sum(lowered) as n4,
    sum(f.state = ${raw(WON)} and end_value is not null) as n5, sum(case when f.state = ${raw(WON)} then coalesce(end_value, 0) else 0 end) as n6,
    sum(f.state = ${raw(LOST)} and end_value is not null) as n7, sum(case when f.state = ${raw(LOST)} then coalesce(end_value, 0) else 0 end) as n8,
    sum(pushed) as n9, sum(case when pushed then pushed_value else 0 end) as n10, sum(reopened and f.state = ${raw(OPEN)}) as n11, sum(deleted and gone > 0) as n12
  from flows f join mine d on d.id = f.id group by i, channel
  union all
  select 'open', (select count(*) from marks where t <= x.at), channel,
    sum((s1 = 1) * coalesce(a1, 0) - (s0 is 1) * coalesce(a0, 0)), sum((s1 = 1) - (s0 is 1)), sum((s1 = 1 and a1 is null) - (s0 is 1 and a0 is null)), 0, 0, 0, 0, 0, 0, 0, 0, 0
  from steps x join mine d on d.id = x.id group by 2, 3
  union all
  select 'about', 0, '', (select min(created_on) from mine), (select count(*) from deals where source_id = ${sourceId} and currency <> ${ctx.workspace.currency} and deleted_at is null),
    (select count(*) from mine where origin is null or origin = 'upload'), 0, 0, 0, 0, 0, 0, 0, 0, 0`);

  const totals: DealTotals = { flows: spans.map(() => []), open: [], firstAt: null, otherCurrency: 0, withoutHistory: 0 };
  const steps = new Map<number, DealStock[]>();
  for (const row of rows) {
    const { channel, n1, n2, n3 } = row;
    if (row.kind === "flow") totals.flows[row.i]!.push({ channel, created: n1, new: n2, raised: n3, lowered: row.n4, wonDeals: row.n5, won: row.n6, lostDeals: row.n7, lost: row.n8, pushedDeals: row.n9, pushed: row.n10, reopenedDeals: row.n11, deletedDeals: row.n12 });
    else if (row.kind === "open") steps.set(row.i, [...(steps.get(row.i) ?? []), { channel, value: n1, deals: n2, withoutAmount: n3 }]);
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
    : sql`${flows()}, found as (select f.id, ${pick[part][1]} as at, ${pick[part][0]} as value, f.state, f.reopened, f.deleted, f.close_from, f.close_to from flows f join mine d on d.id = f.id where ${pick[part][2]})`;
  const { channel, after, size } = page;
  return ctx.db.all<DealRow>(sql`
  with ${ledger(ctx, sourceId)}, ${spansOf([span])}, ${found},
  chosen as (select f.* from found f join mine d on d.id = f.id ${channel === undefined ? sql`` : sql`where d.channel = ${channel}`})
  select c.id, r.name as title, o.name as company, c.at, c.value, c.state, c.reopened, c.deleted, c.close_from as closeFrom, c.close_to as closeTo, (select count(*) from chosen) as total
  from chosen c join deals r on r.id = c.id left join companies o on o.id = r.company_id
  ${after ? sql`where c.value < ${after.value} or (c.value = ${after.value} and c.id > ${after.id})` : sql``}
  order by c.value desc, c.id limit ${size}`);
}
export const DEAL_STATE = { OPEN, LOST, WON, DELETED } as const;
