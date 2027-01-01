// How long a new lead waits for the first answer, in working hours. An answer
// is the same as on the list of follow-ups: an email from us, a call or a
// meeting with that person, or with their company. Only whole groups of leads
// are counted here. Who answered is never looked at.
import { sql } from "drizzle-orm";
import { addDays, instantOf, localDay } from "../core/dates.ts";
import { FREE_MAIL } from "../core/domains.ts";
import { SAMPLE_PREFIX } from "../db/schema.ts";
import { isNoShow, isNotice, isOff, type Knowledge } from "./contact.ts";
import { knowsAnswers } from "./followups.ts";
import { firstContacts } from "./people.ts";
import type { Span } from "./periods.ts";
import type { MetricsContext } from "./types.ts";
import { workHours } from "./work-hours.ts";

export type Answered = { at: number; /** What the CRM says brought them. "" when it doesn't say. */ channel: string; /** null while nobody answered. */ hours: number | null };
export type AnswerTimes = { knowledge: Knowledge; leads: Answered[]; /** Leads without an email address and a company, which nothing can be matched to. */ unmatched: number };

/** The people of the CRM `sourceId` who were new in the span, as far as the CRM told everything since. `known` can be asked for sooner, which saves a trip. */
export async function readAnswerTimes(ctx: MetricsContext, { sourceId, imports }: { sourceId: string; imports: boolean }, span: Span, known: { knowledge: Knowledge } | Promise<{ knowledge: Knowledge }> = knowsAnswers(ctx)): Promise<AnswerTimes> {
  const { db, workspace: { timeZone } } = ctx;
  const { knowledge } = await known;
  // Contacts of one tool and activity of another would make every lead look forgotten.
  if (knowledge.state === "ok" && !knowledge.sourceIds.includes(sourceId)) return { knowledge: { ...knowledge, state: "none", through: null }, leads: [], unmatched: 0 };
  if (knowledge.state !== "ok" || !knowledge.through) return { knowledge, leads: [], unmatched: 0 };
  const through = knowledge.through.getTime(), to = Math.min(span.to, through + 1);
  if (to <= span.from) return { knowledge, leads: [], unmatched: 0 };
  const days: number[] = [];
  for (let day = localDay(new Date(span.from), timeZone), last = localDay(new Date(to), timeZone); day <= last; day = addDays(day, 1)) days.push(instantOf(day, "00:00", timeZone).getTime());

  const free = JSON.stringify([...FREE_MAIL].flatMap((domain) => [domain, `www.${domain}`]));
  const mine = (id: string) => sql.raw(`${id} ${knowledge.sample ? "" : "not "}glob '${SAMPLE_PREFIX}*'`);
  const guests = sql`from json_each(m.guests_hash_json) g join people p on p.email_hash = g.value where not p.is_internal`;
  const rows = await db.all<{ id: string; at: number; channel: string; known: number; answer: number | null }>(sql`
    with ${firstContacts({ sourceId, imports }, { from: span.from, to })},
      free as materialized (select value as domain from json_each(${free})),
      who as materialized (
        select n.id, n.at, n.channel, coalesce(n.email_hash, n.person) as person, case when coalesce(lower(c.domain), '') in (select domain from free) then null else c.id end as company,
          (select max(value) from json_each(${JSON.stringify(days)}) where value <= n.at) as day
        from new_people n left join people p on p.id = n.person left join companies c on c.id = n.company_id where not coalesce(p.is_internal, 0)),
      ours as materialized (
        select coalesce(a.company_id, d.company_id, p.company_id) as company, case when p.is_internal then null else coalesce(p.email_hash, p.id) end as person, a.happened_at as at
          from activities a left join deals d on d.id = a.deal_id left join people p on p.id = a.person_id
          where a.happened_at >= ${span.from} and a.happened_at <= ${through} and a.source_id in (select value from json_each(${JSON.stringify(knowledge.sourceIds)}))
            and ((a.kind = 'email' and coalesce(a.direction, '') <> 'in' and not ${isNotice(sql`a.subject`)}) or a.kind = 'call' or (a.kind = 'meeting' and (not ${isOff(sql`a.outcome`)} or ${isNoShow(sql`a.outcome`)})))
        union all select m.company_id, null, m.starts_at from meetings m where m.company_id is not null and m.starts_at >= ${span.from} and m.starts_at <= ${through} and ${mine("m.id")}
        union all select (select case when count(distinct o.company_id) = 1 then max(o.company_id) end from json_each(m.guests_hash_json) h join people o on o.email_hash = h.value where not o.is_internal), g.value, m.starts_at
          from meetings m join json_each(m.guests_hash_json) g where m.starts_at >= ${span.from} and m.starts_at <= ${through} and ${mine("m.id")} and exists (select 1 ${guests})
        union all select k.company_id, null, k.started_at from calls k where k.company_id is not null and k.started_at >= ${span.from} and k.started_at <= ${through} and ${mine("k.id")}),
      found as (
        select w.id, min(o.at) as at from who w join ours o on o.person = w.person and o.at >= w.day group by w.id
        union all select w.id, min(o.at) from who w join ours o on o.company = w.company and o.at > w.at group by w.id)
    select w.id, w.at, w.channel, w.person is not null or w.company is not null as known, min(f.at) as answer from who w left join found f on f.id = w.id group by w.id`);
  const clock = workHours(timeZone, span.from, through);
  const matched = rows.filter((row) => row.known);
  return { knowledge, unmatched: rows.length - matched.length, leads: matched.map(({ at, channel, answer }) => ({ at, channel, hours: answer === null ? null : clock.between(at, answer) })) };
}

/** Half of them heard back faster than this. Whoever still waits counts as the longest wait, so it is null until more than half have an answer. */
export function middleWait(leads: readonly Pick<Answered, "hours">[]): number | null {
  if (leads.length === 0) return null;
  const sorted = leads.map((one) => one.hours ?? Infinity).sort((a, b) => a - b), half = sorted.length / 2;
  const middle = sorted.length % 2 ? sorted[Math.floor(half)]! : (sorted[half - 1]! + sorted[half]!) / 2;
  return middle === Infinity ? null : Math.round(middle * 100) / 100;
}
