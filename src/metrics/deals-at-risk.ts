// The open deals that need a look, each with its reasons. Every reason is a
// plain yes with the record that says so. There is no score and no forecast.
// It is worked out anew each time, so a reason is gone once its record is.
import { sql, type SQL } from "drizzle-orm";
import { localDay } from "../core/dates.ts";
import { deals, SAMPLE_PREFIX } from "../db/schema.ts";
import type { Knowledge } from "./contact.ts";
import { readDealPeople } from "./deal-people.ts";
import { knowsMeetings, readMeetingsAhead } from "./followups.ts";
import { isPastClose, LAST_CHANGE, LIVE, staleBefore } from "./open-deals.ts";
import type { MetricsContext } from "./types.ts";

/** A close date that moved once is normal. */
export const MOVED_OFTEN = 2;
/** Fewer won deals than this say nothing about how long a stage takes. */
const ENOUGH_WON = 5;
/** Longer than so many of the won deals were, as a share. */
const MOST_WON = 0.75;
const DAY_MS = 24 * 60 * 60_000;

/** `row`: the record behind it, as it is called on the company's page. */
export type RiskReason =
  | { kind: "late"; day: string; row: string }
  | { kind: "no_meeting"; row: string }
  | { kind: "one_contact"; row: string }
  | { kind: "moved"; times: number; day: string; row: string }
  | { kind: "slow"; days: number; longerThan: number; won: number; row: string }
  | { kind: "stale"; day: string; row: string };
export type OpenDeal = { id: string; name: string; stage: string; company: { id: string; name: string } | null; ownerId: string | null; amount: number | null; currency: string; closeDate: string | null; created: number; reasons: RiskReason[] };
export type DealsAtRisk = { sample: boolean; knowledge: Knowledge; /** Can we know of every one of these deals whether a meeting is booked? */ meetings: boolean; deals: OpenDeal[] };

const isOf = (id: string, sample: boolean): SQL => sql.raw(`${id} ${sample ? "" : "not "}glob '${SAMPLE_PREFIX}*'`);
type Row = { id: string; name: string; stage: string; stageId: string | null; source: string; pipeline: string | null; companyId: string | null; company: string | null; domain: string | null; ownerId: string | null; amount: number | null; currency: string; closeDate: string | null; created: number; last: number; moves: number; movedAt: number | null; moveId: string | null; stageEvent: string | null; stageThen: string | null; since: number };

/** `owners`: only deals of these people in the CRM. null for everyone's. It may still be on its way, so that the rest doesn't wait for it. */
export async function readDealsAtRisk(ctx: MetricsContext, asked: Promise<{ sample: boolean; owners: readonly string[] | null }>): Promise<DealsAtRisk> {
  const { db, workspace: { timeZone }, now } = ctx;
  const [{ sample, owners }, known] = await Promise.all([asked, knowsMeetings(ctx)]);
  const theirs = owners === null ? sql`1` : sql`d.owner_id in (select value from json_each(${JSON.stringify(owners)}))`;
  const moved = sql.raw("from deal_events e where e.deal_id = d.id and e.field = 'close_date' and e.old_value is not null and e.new_value > e.old_value");
  const [won, rows] = await Promise.all([readWonStays(ctx, sample), db.all<Row>(sql`select d.id, d.name, d.stage, d.stage_id as stageId, d.source_id as source, d.pipeline_id as pipeline, c.id as companyId, c.name as company, c.domain, d.owner_id as ownerId, d.amount, d.currency, d.close_date as closeDate, d.created_on as created,
      ${LAST_CHANGE} as last, (select count(*) ${moved}) as moves, (select max(e.happened_at) ${moved}) as movedAt, (select e.id ${moved} order by e.happened_at desc, e.id desc limit 1) as moveId,
      g.id as stageEvent, g.new_value as stageThen, coalesce(g.happened_at, d.created_on) as since
    from ${deals} d join ${LIVE} s on s.id = d.source_id left join companies c on c.id = d.company_id
      left join deal_events g on g.id = (select e.id from deal_events e where e.deal_id = d.id and e.field = 'stage' order by e.happened_at desc, e.id desc limit 1)
    where d.is_open and d.deleted_at is null and ${isOf("d.id", sample)} and ${theirs} order by coalesce(d.amount, 0) desc, d.id`)]);
  const [people, hasMeeting] = await Promise.all([readDealPeople(ctx, rows.map(({ id }) => id)), readMeetingsAhead(ctx, known.knowledge)]);
  const contacts = new Map<string, number>();
  for (const { deal } of people) contacts.set(deal, (contacts.get(deal) ?? 0) + 1);
  const today = localDay(now, timeZone), dayOf = (at: number) => localDay(new Date(at), timeZone);
  const canSee = ({ source }: Row) => known.calendar || (known.knowledge.told.includes("meeting") && known.knowledge.sourceIds.includes(source));

  return {
    sample, knowledge: known.knowledge, meetings: rows.every(canSee),
    deals: rows.map((row) => {
      const own = `deal-${row.id}`, reasons: RiskReason[] = [];
      if (isPastClose(row.closeDate, today)) reasons.push({ kind: "late", day: row.closeDate, row: own });
      if (canSee(row) && !hasMeeting({ deal: row.id, company: row.companyId, domain: row.domain })) reasons.push({ kind: "no_meeting", row: own });
      // None at all means that the CRM links nobody, which isn't the same as one.
      if (contacts.get(row.id) === 1) reasons.push({ kind: "one_contact", row: `involved-${row.id}` });
      if (row.moves >= MOVED_OFTEN) reasons.push({ kind: "moved", times: row.moves, day: dayOf(row.movedAt!), row: `entry-${row.moveId}` });
      const stays = won.of(row, row.stageThen ?? row.stage), days = Math.floor((now.getTime() - row.since) / DAY_MS), longerThan = stays.filter((stay) => stay < days).length;
      if (stays.length >= ENOUGH_WON && longerThan >= stays.length * MOST_WON) reasons.push({ kind: "slow", days, longerThan, won: stays.length, row: row.stageEvent ? `entry-${row.stageEvent}` : own });
      if (row.last <= staleBefore(now)) reasons.push({ kind: "stale", day: dayOf(row.last), row: own });
      return { id: row.id, name: row.name, stage: row.stage, company: row.companyId ? { id: row.companyId, name: row.company! } : null, ownerId: row.ownerId, amount: row.amount, currency: row.currency, closeDate: row.closeDate, created: row.created, reasons };
    }),
  };
}

/** How many whole days each won deal stayed in each stage it went through. If it came back to one, its longest stay counts. */
async function readWonStays({ db }: MetricsContext, sample: boolean) {
  const [groups, named] = await Promise.all([
    db.all<{ source: string; pipeline: string | null; stage: string; days: string }>(sql`with won as materialized (select id, source_id, pipeline_id, created_on from deals where is_won and not is_open and deleted_at is null and ${isOf("id", sample)}),
      moves as materialized (select e.deal_id, e.old_value, e.new_value, e.happened_at as at, lead(e.happened_at) over w as next, row_number() over w as n
        from won join deal_events e on e.deal_id = won.id where e.field = 'stage' window w as (partition by e.deal_id order by e.happened_at, e.id)),
      stays as (select deal_id, new_value as stage, next - at as ms from moves where next is not null
        union all select m.deal_id, m.old_value, m.at - won.created_on from moves m join won on won.id = m.deal_id where m.n = 1),
      longest as (select deal_id, stage, max(ms) as ms from stays where stage is not null and ms >= 0 group by deal_id, stage)
      select won.source_id as source, won.pipeline_id as pipeline, l.stage, json_group_array(l.ms / 86400000) as days from longest l join won on won.id = l.deal_id group by 1, 2, 3`),
    db.all<{ source: string; pipeline: string; name: string; external: string }>(sql`select source_id as source, pipeline_id as pipeline, name, external_id as external from stages order by position`),
  ]);
  type Place = { source: string; pipeline: string | null };
  // Two pipelines can have a stage of the same name, and some CRMs write a stage by its number.
  const keyOf = ({ source, pipeline }: Place, stage: string) => JSON.stringify([source, pipeline, named.find((one) => one.source === source && one.pipeline === pipeline && (one.name === stage || one.external === stage))?.name ?? stage]);
  const all = new Map<string, number[]>();
  for (const { days, stage, ...place } of groups) all.set(keyOf(place, stage), [...all.get(keyOf(place, stage)) ?? [], ...(JSON.parse(days) as number[])]);
  return { of: ({ source, pipeline }: Place, stage: string): number[] => all.get(keyOf({ source, pipeline }, stage)) ?? [] };
}
