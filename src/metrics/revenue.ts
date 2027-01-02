// Recurring revenue, and what of it is new, grown, shrunk and lost. Each of the
// five is worked out here and nowhere else. A customer is a company, or a
// customer of the billing tool whose company we don't know. Amounts of two
// currencies never meet: everything is counted for one currency at a time.
//
// The rows are read as sums, because one customer's month can have several: see
// src/sync/revenue.ts.
import { sql, type SQL } from "drizzle-orm";
import { addDays, instantOf } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import type { Cursor } from "./deals.ts";
import type { MetricsContext, Period } from "./types.ts";

type Read = Pick<MetricsContext, "db">;

export const REVENUE_PARTS = ["new", "grown", "shrunk", "lost"] as const;
export type RevenuePart = (typeof REVENUE_PARTS)[number];
/** start + new + grown - shrunk - lost = end, for each month and currency. Every part is zero or more, in minor units. */
export type RevenueMonth = { month: string; currency: string; start: number; end: number; billed: number; paid: number; /** Customers, by what happened to what they pay. */ customers: Record<RevenuePart | "end", number> } & Record<RevenuePart, number>;

export const monthOf = (day: string): string => day.slice(0, 7);
export const nextMonth = (month: string, count = 1): string => { const at = Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 + count; return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`; };
export const daysOf = (month: string): Period => ({ from: `${month}-01`, to: addDays(`${nextMonth(month)}-01`, -1) });
/** Of a period that is one whole month. */
export function monthIn({ from, to }: Period): string {
  const month = monthOf(from), whole = daysOf(month);
  if (from !== whole.from || to !== whole.to) throw new AppError("bad_input");
  return month;
}

const CUSTOMER = sql`coalesce(r.company_id, 'ref:' || r.customer_ref)`;
/** What each customer paid again and again at the end of a month, beside the month before. */
const moves = (sourceId: string, first: string, last: string, only: SQL = sql``): SQL => sql`
  held as (select ${CUSTOMER} as who, r.month, r.currency, sum(r.recurring) as v from revenue_months r where r.source_id = ${sourceId} and r.month between ${nextMonth(first, -1)} and ${last} ${only} group by 1, 2, 3 having v <> 0),
  moved as (select who, month, currency, sum(now) as now, sum(was) as was from (
    select who, month, currency, v as now, 0 as was from held union all select who, strftime('%Y-%m', month || '-01', '+1 month'), currency, 0, v from held) where month between ${first} and ${last} group by 1, 2, 3)`;
/** Which part a customer's month belongs to, and by how much. Someone who comes back after a month of nothing is new again. */
const PART = sql`case when was = 0 then 'new' when now = 0 then 'lost' when now > was then 'grown' when now < was then 'shrunk' end`;

/** Every month that has something, for each currency. */
export async function revenueMonths({ db }: Read, sourceId: string, first: string, last: string): Promise<RevenueMonth[]> {
  type Row = { month: string; currency: string; start: number; end: number; billed: number; paid: number } & Record<RevenuePart | "nNew" | "nGrown" | "nShrunk" | "nLost" | "nEnd", number>;
  const [rows, sums] = await Promise.all([
    db.all<Omit<Row, "billed" | "paid">>(sql`with ${moves(sourceId, first, last)}, sorted as (select *, ${PART} as part from moved)
      select month, currency, sum(was) as start, sum(now) as end, sum(iif(part = 'new', now, 0)) as new, sum(iif(part = 'grown', now - was, 0)) as grown, sum(iif(part = 'shrunk', was - now, 0)) as shrunk, sum(iif(part = 'lost', was, 0)) as lost,
        count(*) filter (where part = 'new') as nNew, count(*) filter (where part = 'grown') as nGrown, count(*) filter (where part = 'shrunk') as nShrunk, count(*) filter (where part = 'lost') as nLost, count(*) filter (where now <> 0) as nEnd
      from sorted group by 1, 2 order by 1, 2`),
    db.all<{ month: string; currency: string; billed: number; paid: number }>(sql`select r.month, r.currency, sum(r.billed) as billed, sum(r.paid) as paid from revenue_months r where r.source_id = ${sourceId} and r.month between ${first} and ${last} group by 1, 2 having billed <> 0 or paid <> 0`),
  ]);
  const key = (one: { month: string; currency: string }) => `${one.month} ${one.currency}`;
  const invoiced = new Map(sums.map((one) => [key(one), one])), known = new Set(rows.map(key));
  const empty = ({ month, currency }: { month: string; currency: string }) => ({ month, currency, start: 0, end: 0, new: 0, grown: 0, shrunk: 0, lost: 0, nNew: 0, nGrown: 0, nShrunk: 0, nLost: 0, nEnd: 0 });
  return [...rows, ...sums.filter((one) => !known.has(key(one))).map(empty)].sort((a, b) => (key(a) < key(b) ? -1 : 1)).map(({ nNew, nGrown, nShrunk, nLost, nEnd, ...one }) => ({
    ...one, billed: invoiced.get(key(one))?.billed ?? 0, paid: invoiced.get(key(one))?.paid ?? 0, customers: { new: nNew, grown: nGrown, shrunk: nShrunk, lost: nLost, end: nEnd },
  }));
}

export type RevenueRow = { id: string; company: string | null; ref: string | null; was: number; now: number; value: number; total: number };
type Page = { after: Cursor | null; size: number };
const NAMED = sql`left join companies c on c.id = w.who`;
const paged = (after: Cursor | null) => (after ? sql`where (-value, id) > (${-after.value}, ${after.id})` : sql``);

/** The customers behind one number of one month. Together they add up to it. */
export function revenueRows({ db }: Read, sourceId: string, part: RevenuePart | "recurring", month: string, currency: string, { after, size }: Page): Promise<RevenueRow[]> {
  const value = { recurring: sql`now`, new: sql`now`, grown: sql`now - was`, shrunk: sql`was - now`, lost: sql`was` }[part];
  return db.all<RevenueRow>(sql`with ${moves(sourceId, month, month, sql`and r.currency = ${currency}`)}, sorted as (select *, ${PART} as part from moved),
    found as (select w.who as id, c.name as company, iif(c.id is null, substr(w.who, 5), null) as ref, was, now, ${value} as value, count(*) over () as total from sorted w ${NAMED} where ${part === "recurring" ? sql`now <> 0` : sql`part = ${part}`})
    select * from found ${paged(after)} order by value desc, id limit ${size}`);
}
/** The customers who were sent an invoice in a month, or whose money came in for one. */
export const billedRows = ({ db }: Read, sourceId: string, what: "billed" | "paid", month: string, currency: string, { after, size }: Page): Promise<RevenueRow[]> => db.all<RevenueRow>(sql`
  with w as (select ${CUSTOMER} as who, sum(${sql.raw(`r.${what}`)}) as value from revenue_months r where r.source_id = ${sourceId} and r.month = ${month} and r.currency = ${currency} group by 1 having value <> 0),
  found as (select w.who as id, c.name as company, iif(c.id is null, substr(w.who, 5), null) as ref, 0 as was, 0 as now, value, count(*) over () as total from w ${NAMED})
  select * from found ${paged(after)} order by value desc, id limit ${size}`);

// --- What was won, beside what was billed ---

/** A new customer's first invoice can take this long. */
export const BILL_WITHIN_DAYS = 30;
/** Only a difference of more than this share is one. */
export const CLOSE_ENOUGH = 0.1;
/** Deals won in so many months are looked at, and what was billed in the year from each customer's first one. */
const WON_MONTHS = 24, YEAR = 12;
/** In the order in which the page shows them. The first five open a question. */
export const GAPS = ["nothing", "other_currency", "less", "more", "no_deal", "no_company", "agree", "running", "before"] as const;
export type Gap = (typeof GAPS)[number];
export type GapSum = { gap: Gap; customers: number; value: number };
export type GapRow = { id: string; company: string | null; ref: string | null; gap: Gap; won: number; billed: number; /** When the first deal was won, or a day in the month of the last invoice. */ at: number; value: number; total: number };

export type WonAsk = { deals: string; revenue: string; currency: string; /** The last day of the last month that counts. */ to: string; zone: string };
/**
 * One row for each customer. Only deals and invoices in one currency are put side by side. A company that was billed
 * before its first won deal was a customer already, so its invoices are for more than that deal and nothing can be said.
 * The month before the deal still counts for it, because an invoice can go out before the CRM hears of it.
 */
function gaps({ deals, revenue, currency, to, zone }: WonAsk): SQL {
  const last = monthOf(to), first = nextMonth(last, 1 - WON_MONTHS), starts = (month: string) => instantOf(`${month}-01`, "00:00", zone).getTime();
  // When each month begins in the workspace's zone. The database knows only UTC.
  const months = Array.from({ length: WON_MONTHS + 1 }, (_, i) => nextMonth(first, i)).map((month) => [month, starts(month)]), end = starts(nextMonth(last));
  return sql`months as materialized (select value ->> 0 as month, value ->> 1 as at from json_each(${JSON.stringify(months)})),
    mine as materialized (select d.company_id as who, d.closed_at as at, d.amount from deals d where d.source_id = ${deals} and d.is_won = 1 and d.deleted_at is null and d.company_id is not null and d.currency = ${currency} and d.amount > 0 and d.closed_at < ${end}),
    firsts as (select who, min(at) as at from mine group by who having min(at) >= ${starts(first)}),
    wins as (select who, at, (select m.month from months m where m.at <= firsts.at order by m.at desc limit 1) as month from firsts),
    year as materialized (select who, at, strftime('%Y-%m', month || '-01', '-1 month') as since, strftime('%Y-%m', month || '-01', ${`+${YEAR - 1} months`}) as until, coalesce((select m.at from months m where m.month = strftime('%Y-%m', wins.month || '-01', ${`+${YEAR} months`})), ${end}) as ends from wins),
    bills as materialized (select r.company_id as company, r.customer_ref as ref, r.month, r.currency, sum(r.billed) as v from revenue_months r where r.source_id = ${revenue} and r.month <= ${last} group by 1, 2, 3, 4 having v <> 0),
    compared as (select y.who, y.at, y.until, (select sum(m.amount) from mine m where m.who = y.who and m.at < y.ends) as won,
      coalesce(sum(b.v) filter (where b.currency = ${currency} and b.month between y.since and y.until), 0) as billed, count(b.v) filter (where b.currency <> ${currency} and b.month >= y.since) as others, count(b.v) filter (where b.month < y.since) as earlier
      from year y left join bills b on b.company = y.who group by y.who),
    gaps as (select who, null as ref, at, won, billed, case when billed = 0 and others > 0 then 'other_currency' when billed = 0 and at < ${end - BILL_WITHIN_DAYS * 86_400_000} then 'nothing' when billed = 0 then 'running' when earlier > 0 then 'before'
        when billed > won * ${1 + CLOSE_ENOUGH} then 'more' when until > ${last} then 'running' when billed < won * ${1 - CLOSE_ENOUGH} then 'less' else 'agree' end as gap from compared
      union all select coalesce(b.company, 'ref:' || b.ref), iif(b.company is null, b.ref, null), unixepoch(max(b.month) || '-15') * 1000, 0, sum(b.v), iif(b.company is null, 'no_company', 'no_deal') from bills b
        where b.currency = ${currency} and b.month > ${nextMonth(last, -YEAR)} and not exists (select 1 from deals d where d.source_id = ${deals} and d.company_id = b.company and d.is_won = 1 and d.deleted_at is null) group by 1, 2 having sum(b.v) > 0)`;
}
/** What a row of the table is worth: what was won and not billed, what was billed beyond it, or else what was billed. */
const WORTH = sql`case gap when 'nothing' then won when 'other_currency' then won when 'less' then won - billed when 'more' then billed - won else billed end`;

export const wonAndBilled = ({ db }: Read, ask: WonAsk): Promise<GapSum[]> => db.all<GapSum>(sql`with ${gaps(ask)} select gap, count(*) as customers, sum(${WORTH}) as value from gaps group by gap`);
export const gapRows = ({ db }: Read, ask: WonAsk, gap: Gap, { after, size }: Page): Promise<GapRow[]> => db.all<GapRow>(sql`
  with ${gaps(ask)}, found as (select g.who as id, c.name as company, g.ref, g.gap, g.won, g.billed, g.at, ${WORTH} as value, count(*) over () as total from gaps g left join companies c on c.id = g.who where g.gap = ${gap})
  select * from found ${paged(after)} order by value desc, id limit ${size}`);
