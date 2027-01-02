// The numbers of a list of companies: one line for each, totals that are the
// sum of those lines, and the same by week. Everything on the page is added up
// from the lines, so a total can't say something that its lines don't.
import { sql } from "drizzle-orm";
import { localDay, weekStart } from "../core/dates.ts";
import { isNotice, isOff } from "./contact.ts";
import { spanOf, today, weeksUpTo } from "./periods.ts";
import type { MetricsContext } from "./types.ts";

/** Eleven whole weeks and the one we are in. */
export const LIST_WEEKS = 12;

export type ListCompany = {
  id: string; name: string; domain: string | null; segment: string | null; employees: number | null; region: string | null;
  /** Contacts of this company in the CRM. */
  people: number;
  /** The last email, call or meeting, either way. null if no tool knows of one. */
  lastContact: string | null;
  /** Meetings in the weeks that are shown. */
  meetings: number;
  /** `value` is null if no open deal has one in the workspace's currency. */
  openDeals: number; openValue: number | null;
  isCustomer: boolean;
};
export type ListWeek = { from: string; to: string; /** Companies with an email, a call or a meeting. */ inTouch: number; meetings: number; newDeals: number; /** It isn't over yet. */ running: boolean };
export type ListNumbers = {
  rows: ListCompany[];
  totals: { companies: number; people: number; /** Companies with a contact in these weeks. */ inTouch: number; meetings: number; openDeals: number; openValue: number };
  /** Newest first. */
  weeks: ListWeek[];
  /** Open deals in another currency. They count, and their value doesn't. */
  otherCurrency: number;
};

type Base = Omit<ListCompany, "lastContact" | "meetings" | "isCustomer"> & { others: number; won: number; last: number | null };
type Cell = { company: string; week: number; touched: number; meetings: number; deals: number };

export async function readAccountList(ctx: MetricsContext, listId: string): Promise<ListNumbers> {
  const { db, now, workspace: { currency, timeZone, weekStartsOn } } = ctx;
  const weeks = weeksUpTo(weekStart(today(ctx), weekStartsOn), LIST_WEEKS);
  const spans = JSON.stringify(weeks.map((week, i) => { const { from, to } = spanOf(week, timeZone); return [i, from, to]; }));
  const mine = sql`mine as (select company_id as id from account_list_companies where list_id = ${listId})`;
  // A meeting can stand in the calendar and in the CRM. The same company at the same moment is one meeting.
  const met = sql`met as (select distinct company, at from (
    select m.company_id as company, m.starts_at as at from meetings m join mine on mine.id = m.company_id where m.starts_at <= ${now.getTime()}
    union all select a.company_id, a.happened_at from activities a join mine on mine.id = a.company_id where a.kind = 'meeting' and a.happened_at <= ${now.getTime()} and not ${isOff(sql`a.outcome`)}))`;
  const touch = sql`touch as (select company, at from met
    union all select a.company_id, a.happened_at from activities a join mine on mine.id = a.company_id where a.kind in ('email', 'call') and a.happened_at <= ${now.getTime()} and not ${isOff(sql`a.outcome`)} and not (a.kind = 'email' and ${isNotice(sql`a.subject`)})
    union all select k.company_id, k.started_at from calls k join mine on mine.id = k.company_id where k.started_at <= ${now.getTime()})`;
  const [found, cells] = await Promise.all([
    db.all<Base>(sql`with ${mine}, ${met}, ${touch},
      last as (select company, max(at) as at from touch group by company),
      who as (select p.company_id as company, count(*) as n from people p join mine on mine.id = p.company_id where p.is_internal = 0 group by p.company_id),
      deal as (select d.company_id as company, sum(d.is_open) as open, sum(d.is_open = 0 and d.is_won = 1) as won, sum(d.is_open = 1 and d.currency <> ${currency}) as others, sum(case when d.is_open = 1 and d.currency = ${currency} then d.amount end) as value
        from deals d join mine on mine.id = d.company_id where d.deleted_at is null group by d.company_id)
      select c.id, c.name, c.domain, c.segment, c.employees, c.region, coalesce(who.n, 0) as people, coalesce(deal.open, 0) as openDeals, deal.value as openValue, coalesce(deal.others, 0) as others, coalesce(deal.won, 0) as won, last.at as last
      from mine join companies c on c.id = mine.id left join who on who.company = c.id left join deal on deal.company = c.id left join last on last.company = c.id
      order by deal.open > 0 desc, last.at is null, last.at desc, c.name collate nocase, c.id`),
    db.all<Cell>(sql`with ${mine}, ${met}, ${touch}, happened as (
        select company, at, 1 as touched, 0 as meeting, 0 as deal from touch union all select company, at, 0, 1, 0 from met
        union all select d.company_id, d.created_on, 0, 0, 1 from deals d join mine on mine.id = d.company_id where d.deleted_at is null and d.created_on <= ${now.getTime()})
      select company, w.value ->> 0 as week, max(touched) as touched, sum(meeting) as meetings, sum(deal) as deals
      from happened join json_each(${spans}) w on at >= w.value ->> 1 and at < w.value ->> 2 group by company, week`),
  ]);
  const sum = (values: readonly number[]) => values.reduce((all, one) => all + one, 0);
  const meetings = new Map<string, number>();
  for (const cell of cells) meetings.set(cell.company, (meetings.get(cell.company) ?? 0) + cell.meetings);
  const rows = found.map(({ last, others: _others, won, ...one }): ListCompany => ({
    ...one, lastContact: last === null ? null : localDay(new Date(last), timeZone), isCustomer: won > 0,
    meetings: meetings.get(one.id) ?? 0,
  }));
  return {
    rows,
    totals: {
      companies: rows.length, people: sum(rows.map((row) => row.people)), meetings: sum(rows.map((row) => row.meetings)),
      inTouch: rows.filter((row) => row.lastContact !== null && row.lastContact >= weeks[0]!.from).length,
      openDeals: sum(rows.map((row) => row.openDeals)), openValue: sum(rows.map((row) => row.openValue ?? 0)),
    },
    weeks: weeks.map((week, i) => {
      const own = cells.filter((cell) => cell.week === i);
      return { ...week, inTouch: own.filter((cell) => cell.touched === 1).length, meetings: sum(own.map((cell) => cell.meetings)), newDeals: sum(own.map((cell) => cell.deals)), running: i === LIST_WEEKS - 1 };
    }).reverse(),
    otherCurrency: sum(found.map((one) => one.others)),
  };
}
