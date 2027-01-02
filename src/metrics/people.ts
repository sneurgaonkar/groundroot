// New people from the CRM. Someone who sends a form three times, or who is in
// there twice, is one person: the first contact with that email address counts,
// and the later ones don't. A contact without an address is a person of its own.
import { sql, type SQL } from "drizzle-orm";
import type { Row } from "./days.ts";
import { spansOf, type Cursor } from "./deals.ts";
import { leadsFrom } from "./left-out.ts";
import type { Span } from "./periods.ts";
import type { MetricsContext } from "./types.ts";

type From = { sourceId: string; /** Does an import count as a new contact? The workspace decides. */ imports: boolean; /** Only contacts with one of these, as the CRM writes them. */ campaigns?: readonly string[] };
/** Someone who was known before the first day that counts is still not new. The plus sign keeps it off the index on the source, which would read every contact. */
export const firstContacts = ({ sourceId, imports, campaigns }: From, { from, to }: Span): SQL => sql`
  new_people as materialized (
    select l.id, l.company_id, l.created_on as at, p.id as person, p.email_hash, coalesce(l.source, '') as channel, coalesce(l.campaign, '') as campaign
    from leads l left join people p on p.source_id = l.source_id and p.external_id = l.external_id
    where +l.source_id = ${sourceId} and l.created_on >= ${from} and l.created_on < ${to} and l.created_on >= ${leadsFrom(sourceId)} ${imports ? sql`` : sql`and not l.created_by_import`} ${campaigns ? sql`and l.campaign in (select value from json_each(${JSON.stringify(campaigns)}))` : sql``}
      and (p.email_hash is null or not exists (
        select 1 from people o join leads e on e.source_id = o.source_id and e.external_id = o.external_id
        where o.email_hash = p.email_hash and +o.source_id = l.source_id ${imports ? sql`` : sql`and not e.created_by_import`} and (e.created_on < l.created_on or (e.created_on = l.created_on and e.id < l.id)))))`;

export type PeopleSum = { i: number; channel: string; campaign: string; people: number };
/** How many new people each span has, by what the CRM says brought them. */
export async function newPeople({ db }: Pick<MetricsContext, "db">, source: From, spans: readonly Span[]): Promise<PeopleSum[]> {
  if (spans.length === 0) return [];
  const all = { from: Math.min(...spans.map((one) => one.from)), to: Math.max(...spans.map((one) => one.to)) };
  return db.all<PeopleSum>(sql`with ${firstContacts(source, all)}, ${spansOf("spans", spans)}
    select s.i, n.channel, n.campaign, count(*) as people from spans s cross join new_people n on n.at >= s.f and n.at < s.t group by 1, 2, 3`);
}

/** The same people one by one, newest first, by company and never by name. null lets every channel or campaign through. */
export const peopleRows = ({ db }: Pick<MetricsContext, "db">, source: From, span: Span, page: { channels: readonly string[] | null; campaigns: readonly string[] | null; after: Cursor | null; size: number }): Promise<Row[]> => {
  const { channels, campaigns, after, size } = page;
  const among = (column: SQL, list: readonly string[] | null) => (list === null ? sql`` : sql`and ${column} in (select value from json_each(${JSON.stringify(list)}))`);
  return db.all<Row>(sql`with ${firstContacts(source, span)}, chosen as (select * from new_people n where 1 ${among(sql`n.channel`, channels)} ${among(sql`n.campaign`, campaigns)})
    select n.id, coalesce(c.name, 'No company given') as title, nullif(n.campaign, '') as detail, n.at, 1 as value, (select count(*) from chosen) as total
    from chosen n left join companies c on c.id = n.company_id
    ${after ? sql`where n.at < ${after.value} or (n.at = ${after.value} and n.id > ${after.id})` : sql``} order by n.at desc, n.id limit ${size}`);
};
