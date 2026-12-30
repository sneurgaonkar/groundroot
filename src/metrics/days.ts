// Sums and rows of contacts and of daily numbers. The database adds up; only
// totals by channel, campaign or search come back.
import { sql, type SQL } from "drizzle-orm";
import type { Cursor } from "./deals.ts";
import type { Span } from "./periods.ts";
import type { MetricsContext, Period } from "./types.ts";

type Read = Pick<MetricsContext, "db" | "workspace">;

export type LeadDate = "created" | "qualified";
export type LeadSum = { i: number; label: string; counted: number; imported: number };
const dateOf = (date: LeadDate): SQL => sql.raw(date === "created" ? "created_on" : "qualified_on");

/** `cross join` keeps SQLite from reading every contact: it looks up each span in the index. */
export const leadSums = ({ db }: Read, sourceId: string, date: LeadDate, spans: readonly Span[]): Promise<LeadSum[]> =>
  db.all<LeadSum>(sql`
  select s.value ->> 0 as i, coalesce(l.source, '') as label, sum(not l.created_by_import) as counted, sum(l.created_by_import) as imported
  from json_each(${JSON.stringify(spans.map(({ from, to }, i) => [i, from, to]))}) s
  cross join leads l on l.${dateOf(date)} >= s.value ->> 1 and l.${dateOf(date)} < s.value ->> 2
  where l.source_id = ${sourceId} group by 1, 2`);

export const firstLead = async ({ db }: Read, sourceId: string): Promise<number | null> =>
  (await db.get<{ at: number } | undefined>(sql`select created_on as at from leads where source_id = ${sourceId} order by created_on limit 1`))?.at ?? null;

export type Row = { id: string; title: string; detail: string | null; at: number | string; value: number; total: number };

/** Contacts by company, never by name: the page is open to people who may not see personal data. */
export const leadRows = ({ db }: Read, sourceId: string, date: LeadDate, span: Span, page: { label?: string; imports: boolean; after: Cursor | null; size: number }): Promise<Row[]> => {
  const { label, imports, after, size } = page;
  const on = dateOf(date);
  const which = sql`l.source_id = ${sourceId} and l.${on} >= ${span.from} and l.${on} < ${span.to}
    ${imports ? sql`` : sql`and not l.created_by_import`} ${label === undefined ? sql`` : sql`and coalesce(l.source, '') = ${label}`}`;
  return db.all<Row>(sql`
  select l.id, coalesce(c.name, 'No company given') as title, l.campaign as detail, l.${on} as at, 1 as value, (select count(*) from leads l where ${which}) as total
  from leads l left join companies c on c.id = l.company_id
  where ${which} ${after ? sql`and (l.${on} < ${after.value} or (l.${on} = ${after.value} and l.id > ${after.id}))` : sql``}
  order by l.${on} desc, l.id limit ${size}`);
};

export type DaySum = { i: number; metric: string; platform: string; label: string; brand: "yes" | "no" | "unknown" | null; currency: string | null; value: number; unsettled: number };

/** Search rows say "brand", or carry the search itself, which the approved brand words then sort. */
const brandOf = (terms: readonly string[] | null): SQL => sql`case when d.metric <> 'search_clicks' then null
    when d.dimensions_json ->> 'brand' in ('yes', 'no') then d.dimensions_json ->> 'brand'
    when d.dimensions_json ->> 'query' is null or ${terms === null ? 1 : 0} then 'unknown'
    when exists (select 1 from json_each(${JSON.stringify(terms ?? [])}) t where instr(lower(d.dimensions_json ->> 'query'), lower(t.value)) > 0) then 'yes' else 'no' end`;
/** A campaign shows by its name. The ad platform may only know the tag in its links. */
const labelOf = sql`coalesce(case d.metric when 'ad_spend' then coalesce((select name from campaigns where link_tag = d.dimensions_json ->> 'campaign' order by id limit 1), d.dimensions_json ->> 'campaign')
    when 'search_clicks' then d.dimensions_json ->> 'query' else d.dimensions_json ->> 'channel' end, '')`;

/** `wanted` says for each metric which source it is read from. */
export const daySums = ({ db }: Read, wanted: readonly { metric: string; sourceId: string }[], periods: readonly Period[], terms: readonly string[] | null): Promise<DaySum[]> =>
  db.all<DaySum>(sql`
  select i, metric, platform, ${labelOf} as label, brand, currency, sum(value) as value, sum(unsettled) as unsettled from (
    select s.value ->> 0 as i, d.metric, d.source as platform, d.dimensions_json, ${brandOf(terms)} as brand, d.dimensions_json ->> 'currency' as currency, sum(d.value) as value, sum(not d.is_final) as unsettled
    from json_each(${JSON.stringify(periods.map(({ from, to }, i) => [i, from, to]))}) s
    cross join json_each(${JSON.stringify(wanted.map(({ metric, sourceId }) => [metric, sourceId]))}) w
    cross join daily_metrics d on d.metric = w.value ->> 0 and d.day >= s.value ->> 1 and d.day <= s.value ->> 2
    where d.source_id = w.value ->> 1 group by 1, 2, 3, 4) d
  group by i, metric, platform, label, brand, currency`);

export const dayRows = ({ db }: Read, metric: string, sourceId: string, period: Period, page: { label?: string; brand?: "yes" | "no"; terms: readonly string[] | null; currency?: string; after: { value: string; id: string } | null; size: number }): Promise<Row[]> => {
  const { label, brand, terms, currency, after, size } = page;
  return db.all<Row>(sql`
  with found as materialized (
    select d.id, ${labelOf} as title, d.source as detail, d.day as at, d.value, ${brandOf(terms)} as brand
    from daily_metrics d where d.metric = ${metric} and d.day >= ${period.from} and d.day <= ${period.to} and d.source_id = ${sourceId} and d.value <> 0
    ${currency === undefined ? sql`` : sql`and coalesce(d.dimensions_json ->> 'currency', ${currency}) = ${currency}`}),
  chosen as (select * from found where ${brand === undefined ? sql`1` : sql`brand = ${brand}`} ${label === undefined ? sql`` : sql`and title = ${label}`})
  select id, title, detail, at, value, (select count(*) from chosen) as total from chosen
  ${after ? sql`where at < ${after.value} or (at = ${after.value} and id > ${after.id})` : sql``}
  order by at desc, id limit ${size}`);
};
