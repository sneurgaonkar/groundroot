// What a cold email campaign brought: counted from the results that the sending
// tool gave, and from there on from meetings and deals. Each person counts once
// for each email, whatever the file repeats.
import { sql } from "drizzle-orm";
import { instantOf } from "../core/dates.ts";
import { campaigns, SAMPLE_PREFIX } from "../db/schema.ts";
import { today } from "./periods.ts";
import type { MetricsContext } from "./types.ts";

type Version = { delivered: number; replied: number };
export type Outreach = {
  emails: { step: number; delivered: number; bounced: number; replied: number; optedOut: number }[];
  /** People, not emails. `known` are those who replied and are in the CRM. Only they can be followed to a meeting or a deal. */
  people: { delivered: number; replied: number; optedOut: number; known: number; met: number; deals: number; /** In the workspace's currency. */ amount: number };
  currency: string; notes: string[];
  /** The first email only. null without a second version. */
  versions: [a: Version, b: Version] | null;
};

/** Whoever replied or opted out got the email, also if the tool says nothing else. One that bounced never arrived. */
const ARRIVED = sql`(replied or opted or (delivered and not bounced))`;

export async function readOutreach({ db, workspace, now }: MetricsContext, campaignId: string): Promise<Outreach | null> {
  const each = sql`each as (select email_hash, step, max(version) as version, max(event = 'delivered') as delivered, max(event = 'bounced') as bounced, max(event = 'replied') as replied, max(event = 'opted_out') as opted
    from email_results where campaign_id = ${campaignId} group by email_hash, step)`;
  const isSample = campaignId.startsWith(SAMPLE_PREFIX);
  const ours = (column: string) => sql.raw(`(${column} glob '${SAMPLE_PREFIX}*') = ${isSample ? 1 : 0}`);
  // A day in the file is a day in the workspace's zone. Without one, whatever came since the campaign began counts.
  const day = today({ workspace, now } as MetricsContext), ahead = Date.parse(`${day}T00:00:00Z`) - instantOf(day, "00:00", workspace.timeZone).getTime();
  const [steps, sums, later] = await Promise.all([
    db.all<{ step: number; version: "A" | "B"; delivered: number; bounced: number; replied: number; optedOut: number }>(sql`with ${each}
      select step, version, sum(${ARRIVED}) as delivered, sum(bounced and not ${ARRIVED}) as bounced, sum(replied) as replied, sum(opted) as optedOut from each group by step, version order by step`),
    db.get<{ delivered: number; replied: number; optedOut: number }>(sql`with ${each}
      select count(distinct iif(${ARRIVED}, email_hash, null)) as delivered, count(distinct iif(replied, email_hash, null)) as replied, count(distinct iif(opted, email_hash, null)) as optedOut from each`),
    db.get<{ known: number; met: number; deals: number; amount: number; other: number }>(sql`with
      back as materialized (select r.email_hash as hash, min(coalesce(unixepoch(r.happened_on), unixepoch((select starts_on from ${campaigns} where id = ${campaignId})), 0)) * 1000 - ${ahead} as since
        from email_results r where r.campaign_id = ${campaignId} and r.event = 'replied' group by 1),
      who as materialized (select b.hash, b.since, p.id as person_id, p.company_id from back b join people p on p.email_hash = b.hash where ${ours("p.id")}),
      talks as materialized (
        select g.value as hash, m.starts_at as at from meetings m join json_each(m.guests_hash_json) g where g.value in (select hash from who)
        union all select w.hash, a.happened_at from activities a join who w on w.person_id = a.person_id where a.kind in ('meeting', 'call')),
      brought as materialized (select distinct d.id, d.amount, d.currency from who w join deals d on d.company_id = w.company_id and d.created_on >= w.since where d.deleted_at is null and ${ours("d.id")})
      select (select count(distinct hash) from who) as known, (select count(distinct w.hash) from who w join talks t on t.hash = w.hash and t.at >= w.since) as met,
        (select count(*) from brought) as deals, (select coalesce(sum(iif(currency = ${workspace.currency}, amount, 0)), 0) from brought) as amount, (select coalesce(sum(currency <> ${workspace.currency}), 0) from brought) as other`),
  ]);
  if (steps.length === 0) return null;
  const numbers = [...new Set(steps.map(({ step }) => step))];
  const add = (step: number, what: "delivered" | "bounced" | "replied" | "optedOut") => steps.filter((one) => one.step === step).reduce((sum, one) => sum + one[what], 0);
  const first = (version: "A" | "B"): Version => { const one = steps.find((row) => row.step === 1 && row.version === version); return { delivered: one?.delivered ?? 0, replied: one?.replied ?? 0 }; };
  const people = { ...sums!, known: later!.known, met: later!.met, deals: later!.deals, amount: later!.amount }, missing = people.replied - people.known;
  return {
    emails: numbers.map((step) => ({ step, delivered: add(step, "delivered"), bounced: add(step, "bounced"), replied: add(step, "replied"), optedOut: add(step, "optedOut") })),
    people, currency: workspace.currency, versions: steps.some(({ version }) => version === "B") ? [first("A"), first("B")] : null,
    notes: [
      ...(missing > 0 ? [`${missing === 1 ? "1 person who replied isn't" : `${missing.toLocaleString("en-US")} people who replied aren't`} in your CRM, so we can't see whether a meeting or a deal followed.`] : []),
      ...(later!.other > 0 ? [`${later!.other === 1 ? "1 deal is" : `${later!.other} deals are`} in another currency and not in the sum.`] : []),
    ],
  };
}
