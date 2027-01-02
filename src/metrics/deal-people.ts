// Who of the customer is involved in a deal: whoever the CRM links to it,
// whoever someone added here, whoever the CRM has an email, a call or a meeting
// with about it, and guests of the company's calendar meetings. Someone who is
// in the CRM twice is one person, known by their email. The company's page and
// the list of deals at risk both count them here.
import { sql } from "drizzle-orm";
import type { dealPeople } from "../db/schema.ts";
import { isNotice, isOff, isTalk } from "./contact.ts";
import type { MetricsContext } from "./types.ts";

type Role = NonNullable<(typeof dealPeople.$inferSelect)["role"]>;
export type DealPerson = {
  deal: string;
  /** The oldest of their records, and all of them. */
  id: string; ids: string[];
  name: string | null; jobTitle: string | null;
  /** The role as the CRM says it, and the one that someone set here. */
  crmRole: string | null; role: Role | null;
  /** They wrote, or a call or a meeting took place, about this deal or anything else. */
  talked: boolean;
};
type Found = { deal: string; person: string; key: string; name: string | null; title: string | null; crmRole: string | null; role: Role | null; setAt: number; talked: number };

export async function readDealPeople({ db, now }: Pick<MetricsContext, "db" | "now">, dealIds: readonly string[]): Promise<DealPerson[]> {
  if (dealIds.length === 0) return [];
  const at = now.getTime();
  const rows = await db.all<Found>(sql`with mine as materialized (select id, company_id as company from deals where id in (select value from json_each(${JSON.stringify(dealIds)}))),
    guests as materialized (select m.id as deal, p.id as person, min(k.starts_at) <= ${at} as met
      from mine m join meetings k on k.company_id = m.company join json_each(k.guests_hash_json) g join people p on p.email_hash = g.value and p.company_id = m.company group by 1, 2),
    linked as (
      select x.deal_id as deal, x.person_id as person, x.crm_role, x.role, x.updated_at as at, 0 as met from mine m join deal_people x on x.deal_id = m.id
      union all select distinct a.deal_id, a.person_id, null, null, 0, 0 from mine m join activities a on a.deal_id = m.id
        where a.person_id is not null and a.kind in ('email', 'call', 'meeting') and not ${isOff(sql`a.outcome`)} and not (a.kind = 'email' and ${isNotice(sql`a.subject`)})
      union all select deal, person, null, null, 0, met from guests)
    select l.deal, p.id as person, coalesce(p.email_hash, p.id) as key, p.name, p.job_title as title, l.crm_role as crmRole, l.role, l.at as setAt,
      l.met or exists (select 1 from activities a where a.person_id = p.id and a.happened_at <= ${at} and ${isTalk}) as talked
    from linked l join people p on p.id = l.person where not p.is_internal order by length(p.external_id), p.external_id, p.id`);
  const found = new Map<string, DealPerson & { setAt: number }>();
  for (const { deal, person, key, name, title, crmRole, role, setAt, talked } of rows) {
    const one = found.get(`${deal} ${key}`) ?? { deal, id: person, ids: [], name: null, jobTitle: null, crmRole: null, role: null, talked: false, setAt: 0 };
    if (!one.ids.includes(person)) one.ids.push(person);
    one.name ??= name; one.jobTitle ??= title; one.crmRole ??= crmRole;
    one.talked ||= talked === 1;
    if (role && setAt >= one.setAt) Object.assign(one, { role, setAt });
    found.set(`${deal} ${key}`, one);
  }
  return [...found.values()].map(({ setAt: _setAt, ...one }) => one);
}
