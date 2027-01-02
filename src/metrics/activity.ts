// Accounts that suddenly get active. Everything our tools know a company did
// in seven days, next to the eight weeks before. The rule is a simple one that
// can be said in a sentence, and it stays quiet when the numbers are small.
import { leadCounts } from "./left-out.ts";
import { sql } from "drizzle-orm";
import { addDays, daysBetween, localDay } from "../core/dates.ts";
import { SAMPLE_PREFIX } from "../db/schema.ts";
import { spanOf, today } from "./periods.ts";
import { ACTIVITY_KINDS, type ActivityKind, type MetricsContext, type Period } from "./types.ts";
import { USUAL_WEEKS } from "./usual.ts";

/** At least five things in the seven days, at least three times the usual week, and more than any of the eight weeks before. */
export const ACTIVE_RULE = { least: 5, times: 3 } as const;
/** When nothing has come in for longer than this, "suddenly" would be old news. */
const STALE_DAYS = 14;
const MOST_ACCOUNTS = 20;
const MOST_ROWS = 12;

const NAMES: Record<ActivityKind, [one: string, many: string]> = { lead: ["lead", "leads"], call: ["call", "calls"], meeting: ["meeting", "meetings"], deal: ["deal update", "deal updates"] };

export type ActiveAccount = {
  id: string; name: string;
  count: number;
  /** The average of the eight weeks before. */
  usual: number;
  /** "6 leads and 1 call in 7 days. Usually 1 a week." */
  why: string;
  /** What stands behind the count, newest first. */
  rows: { kind: ActivityKind; on: string; title: string }[];
};
export type Activity = {
  /** The seven days that are looked at. null when there is nothing to look at. */
  period: Period | null;
  accounts: ActiveAccount[];
  /** Plain sentences on what is missing and why. */
  notes: string[];
};

/** One row for each thing a company did. Contacts that somebody imported did nothing, and a deal counts once a day however often it was touched. */
const events = (sample: boolean) => {
  const mine = sql.raw(`GLOB '${SAMPLE_PREFIX}*'`);
  const which = sample ? sql`` : sql` not`;
  return sql`
    select company_id as company, 'lead' as kind, created_on as at, id as ref from leads where company_id is not null and not created_by_import and ${sql.raw(leadCounts())} and company_id${which} ${mine}
    union all select company_id, 'call', started_at, id from calls where company_id is not null and company_id${which} ${mine}
    union all select company_id, 'meeting', starts_at, id from meetings where company_id is not null and company_id${which} ${mine}
    union all select d.company_id, 'deal', min(e.happened_at), d.id from deal_events e join deals d on d.id = e.deal_id
      where d.company_id is not null and d.deleted_at is null and e.field in ('created', 'stage') and d.company_id${which} ${mine} group by d.id, e.happened_at / 86400000`;
};

export async function readActivity(ctx: MetricsContext): Promise<Activity> {
  const { db, now, workspace: { timeZone } } = ctx;
  const nothing = (note: string): Activity => ({ period: null, accounts: [], notes: [note] });
  // Real companies and the sample's never stand in one list.
  const [real] = await db.all<{ n: number }>(sql`select exists(select 1 from companies where id not glob ${`${SAMPLE_PREFIX}*`}) as n`);
  const sample = !real!.n;
  const known = await db.all<{ kind: ActivityKind; first: number; last: number }>(sql`select kind, min(at) as first, max(at) as last from (${events(sample)}) where at <= ${now.getTime()} group by kind`);
  if (known.length === 0) return nothing("Nothing here belongs to a company yet. Connect your CRM, calls or calendar under Connections.");

  // Tools bring the last day in late, and weekends are quiet, so the seven days end where the newest row is.
  const last = localDay(new Date(Math.max(...known.map((one) => one.last))), timeZone);
  if (!sample && daysBetween(last, today(ctx)) > STALE_DAYS) return nothing("Nothing new has come in for more than two weeks, so there is nothing sudden to show. Check your tools under Connections.");
  const period = { from: addDays(last, -6), to: last };
  const weeks = Array.from({ length: USUAL_WEEKS + 1 }, (_, i) => { const { from, to } = spanOf({ from: addDays(period.from, -7 * i), to: addDays(period.to, -7 * i) }, timeZone); return [i, from, Math.min(to, now.getTime() + 1)]; });
  const start = weeks.at(-1)![1]!;

  // A tool that was connected last week makes everyone look busy.
  const young = known.filter((one) => one.first >= start + 7 * 86_400_000);
  const kinds = known.filter((one) => !young.includes(one)).map((one) => one.kind);
  const list = (names: readonly string[]) => new Intl.ListFormat("en-US").format(names);
  const notes = young.length === 0 ? [] : [kinds.length === 0
    ? "It takes nine weeks of history to know what is usual for a company. We'll start once there is that much."
    : `${list(young.map((one) => NAMES[one.kind][1])).replace(/^./, (letter) => letter.toUpperCase())} are left out until there are nine weeks of them.`];
  if (kinds.length === 0) return { period: null, accounts: [], notes };

  const counted = await db.all<{ company: string; name: string; week: number; n: number }>(sql`
    with event as (select * from (${events(sample)}) where at >= ${start} and kind in (select value from json_each(${JSON.stringify(kinds)}))),
      busy as (select company from event where at >= ${weeks[0]![1]!} and at < ${weeks[0]![2]!} group by company having count(*) >= ${ACTIVE_RULE.least})
    select e.company, c.name, w.value ->> 0 as week, count(*) as n
    from event e join busy b on b.company = e.company join companies c on c.id = e.company join json_each(${JSON.stringify(weeks)}) w on e.at >= w.value ->> 1 and e.at < w.value ->> 2
    group by e.company, week`);
  const companies = new Map<string, { name: string; counts: number[] }>();
  for (const { company, name, week, n } of counted) {
    const one = companies.get(company) ?? { name, counts: Array.from({ length: USUAL_WEEKS + 1 }, () => 0) };
    one.counts[week] = n;
    companies.set(company, one);
  }
  const active = [...companies].flatMap(([id, { name, counts: [count, ...before] }]) => {
    const usual = before.reduce((sum, one) => sum + one, 0) / USUAL_WEEKS;
    return count! >= ACTIVE_RULE.least && count! >= usual * ACTIVE_RULE.times && count! > Math.max(...before) ? [{ id, name, count: count!, usual }] : [];
  }).sort((a, b) => b.count - a.count || a.usual - b.usual || (a.name < b.name ? -1 : 1)).slice(0, MOST_ACCOUNTS);

  const behind = active.length === 0 ? [] : await db.all<{ company: string; kind: ActivityKind; at: number; deal: string | null; source: string | null }>(sql`
    select e.company, e.kind, e.at, d.name as deal, l.source from (${events(sample)}) e left join deals d on e.kind = 'deal' and d.id = e.ref left join leads l on e.kind = 'lead' and l.id = e.ref
    where e.at >= ${weeks[0]![1]!} and e.at < ${weeks[0]![2]!} and e.kind in (select value from json_each(${JSON.stringify(kinds)})) and e.company in (select value from json_each(${JSON.stringify(active.map(({ id }) => id))}))
    order by e.at desc, e.ref`);
  return {
    period, notes,
    accounts: active.map((one) => {
      const own = behind.filter((row) => row.company === one.id);
      const parts = ACTIVITY_KINDS.flatMap((kind) => { const n = own.filter((row) => row.kind === kind).length; return n > 0 ? [`${n} ${NAMES[kind][n === 1 ? 0 : 1]}`] : []; });
      return {
        ...one, why: `${list(parts)} in 7 days. ${usually(one.usual)}`,
        rows: own.slice(0, MOST_ROWS).map((row) => ({ kind: row.kind, on: localDay(new Date(row.at), timeZone), title: row.kind === "deal" ? row.deal! : row.kind === "lead" ? `Lead${row.source ? ` from ${row.source}` : ""}` : row.kind === "call" ? "Call" : "Meeting" })),
      };
    }),
  };
}

function usually(usual: number): string {
  if (usual === 0) return "Nothing in the eight weeks before.";
  if (usual < 0.75) return "Usually less than one a week.";
  return `Usually about ${Math.round(usual)} a week.`;
}
