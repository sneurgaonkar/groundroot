// An event from the invitation to the deal, counted from the lists that
// someone loaded. Someone came only if a list says so.
import { eq, sql, type SQL } from "drizzle-orm";
import { addDays, instantOf } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import { campaigns, outputs, SAMPLE_PREFIX } from "../db/schema.ts";
import { today } from "./periods.ts";
import type { MetricsContext } from "./types.ts";

export type EventCounts = { invited: number; signedUp: number; came: number; talked: number };
export type EventSums = EventCounts & { /** Of those who came. */ met: number; deals: number; /** In the workspace's currency. */ amount: number; other: number; won: number };
export type EventPerson = {
  id: string; company: string | null; invited: number; companyId: string | null; owner: string | null; customer: number; openDeal: string | null;
  signedUp: number; came: number; talked: number; /** When someone was last in contact since the event, in milliseconds. */ since: number | null;
};
type Campaign = typeof campaigns.$inferSelect;
/** The event is on the last day of its campaign. Before that, people are invited and sign up. */
export const eventDay = ({ startsOn, endsOn }: Pick<Campaign, "startsOn" | "endsOn">): string | null => endsOn ?? startsOn;

const live = (now: Date, campaignId: string): SQL => sql`campaign_id = ${campaignId} and expires_at > ${now.getTime()}`;
const ours = (campaignId: string) => (column: string) => sql.raw(`(${column} glob '${SAMPLE_PREFIX}*') = ${campaignId.startsWith(SAMPLE_PREFIX) ? 1 : 0}`);

/** Everyone on the list, with the newest record of them in the CRM. Someone who became a contact since counts too. */
const listed = (campaignId: string, now: Date): SQL => sql`
  listed as materialized (select e.id, e.email_hash, e.invited, e.signed_up, e.came, e.talked, p.id as person_id, coalesce(p.company_id, e.company_id) as company_id
    from (select * from event_people where ${live(now, campaignId)}) e left join people p on p.id = (select max(x.id) from people x where x.email_hash = e.email_hash and ${ours(campaignId)("x.id")}))`;
/** A meeting or a call with them or with someone else from their company, after the event. Not one that is only planned. */
const talks = (from: number, now: Date): SQL => sql`
  talks as materialized (
    select l.id, m.starts_at as at from listed l join meetings m on m.company_id = l.company_id
    union all select l.id, m.starts_at from meetings m join json_each(m.guests_hash_json) g join listed l on l.email_hash = g.value where m.starts_at >= ${from}
    union all select l.id, c.started_at from listed l join calls c on c.company_id = l.company_id
    union all select l.id, a.happened_at from listed l join activities a on a.company_id = l.company_id where a.kind in ('meeting', 'call')
    union all select l.id, a.happened_at from listed l join activities a on a.person_id = l.person_id where a.kind in ('meeting', 'call')),
  after as materialized (select id, max(at) as at from talks where at >= ${from} and at <= ${now.getTime()} group by id)`;

/** The start of the day after the event, or null without a day in the plan. */
function startOf({ workspace }: MetricsContext, campaign: Campaign): number | null {
  const day = eventDay(campaign);
  return day === null ? null : instantOf(addDays(day, 1), "00:00", workspace.timeZone).getTime();
}
const NEVER = Number.MAX_SAFE_INTEGER;

export async function readEventSums(ctx: MetricsContext, campaign: Campaign): Promise<EventSums | null> {
  const { db, now, workspace: { currency } } = ctx, { id } = campaign, from = startOf(ctx, campaign) ?? NEVER;
  const row = await db.get<EventSums & { people: number }>(sql`with ${listed(id, now)}, ${talks(from, now)},
    brought as materialized (select distinct d.id, d.amount, d.currency, d.is_won and not d.is_open as won from listed l join deals d on d.company_id = l.company_id where l.came and d.created_on >= ${from} and d.deleted_at is null and ${ours(id)("d.id")})
    select count(*) as people, coalesce(sum(invited), 0) as invited, coalesce(sum(signed_up), 0) as signedUp, coalesce(sum(came), 0) as came, coalesce(sum(talked), 0) as talked,
      coalesce(sum(came and l.id in (select id from after)), 0) as met, (select count(*) from brought) as deals, (select coalesce(sum(won), 0) from brought) as won,
      (select coalesce(sum(iif(currency = ${currency}, amount, 0)), 0) from brought) as amount, (select coalesce(sum(currency <> ${currency}), 0) from brought) as other from listed l`);
  if (!row || row.people === 0) return null;
  const { people: _people, ...sums } = row;
  return sums;
}

/** The numbers of an event stay in its report when the people are gone. */
export const keptId = (campaignId: string) => `${campaignId}_event`;
export type KeptSums = { sums: EventSums; /** The last day on which they were counted. */ on: string };
export async function readEventReport(ctx: MetricsContext, campaign: Campaign): Promise<{ sums: EventSums; on: string | null } | null> {
  const [sums, [kept]] = await Promise.all([readEventSums(ctx, campaign), ctx.db.select({ body: outputs.bodyJson }).from(outputs).where(eq(outputs.id, keptId(campaign.id))).limit(1)]);
  return sums ? { sums, on: null } : kept ? (kept.body as unknown as KeptSums) : null;
}

/** One line for each person on the list. Who they are stays encrypted here. */
export async function readEventPeople(ctx: MetricsContext, id: string): Promise<{ campaign: Campaign; rows: EventPerson[]; until: number | null; isOver: boolean }> {
  const { db, now } = ctx;
  const [campaign] = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
  if (!campaign) throw new AppError("not_found");
  const from = startOf(ctx, campaign) ?? NEVER, mine = ours(id);
  const [rows, kept] = await Promise.all([
    db.all<EventPerson>(sql`with ${listed(id, now)}, ${talks(from, now)},
      wrote as materialized (select l.id, max(a.happened_at) as at from listed l join activities a on a.person_id = l.person_id where a.kind = 'email' and a.direction is not 'in' and a.happened_at >= ${from} and a.happened_at <= ${now.getTime()} group by l.id),
      firms as materialized (select distinct company_id from listed where company_id is not null),
      state as materialized (select d.company_id, max(d.is_won and not d.is_open) as won, max(iif(d.is_open, d.created_on, null)) as newest from firms f join deals d on d.company_id = f.company_id where d.deleted_at is null and ${mine("d.id")} group by d.company_id),
      paying as materialized (select distinct s.company_id from firms f join subscriptions s on s.company_id = f.company_id where s.status in ('active', 'late', 'paused') and ${mine("s.id")})
      select l.id, c.name as company, c.id as companyId, l.invited, l.signed_up as signedUp, l.came, l.talked, coalesce(s.won, 0) or y.company_id is not null as customer,
        (select d.name from deals d where d.company_id = l.company_id and d.is_open and d.deleted_at is null and d.created_on = s.newest and ${mine("d.id")} order by d.id limit 1) as openDeal,
        coalesce((select o.name from deals d join owners o on o.id = d.owner_id where d.company_id = l.company_id and d.deleted_at is null and ${mine("d.id")} order by d.is_open desc, d.created_on desc, d.id limit 1), (select o.name from owners o where o.id = c.owner_id)) as owner,
        nullif(max(coalesce(a.at, 0), coalesce(w.at, 0)), 0) as since
      from listed l left join companies c on c.id = l.company_id left join state s on s.company_id = l.company_id left join paying y on y.company_id = l.company_id left join after a on a.id = l.id left join wrote w on w.id = l.id order by l.id`),
    db.get<{ until: number | null }>(sql`select max(expires_at) as until from event_people where ${live(now, id)}`),
  ]);
  const day = eventDay(campaign);
  return { campaign, rows, until: kept?.until ?? null, isOver: day !== null && day < today(ctx) };
}
