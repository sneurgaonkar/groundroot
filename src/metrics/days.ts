// Sums and rows of contacts and of daily numbers. The database adds up; only
// totals by channel, campaign or search come back.
import { sql, type SQL } from "drizzle-orm";
import { spansOf, type Cursor } from "./deals.ts";
import { leadsFrom } from "./left-out.ts";
import type { Span } from "./periods.ts";
import { comesFrom, type Picked } from "./sources.ts";
import type { MetricsContext, Period, SplitKind } from "./types.ts";

type Read = Pick<MetricsContext, "db" | "workspace">;

export type LeadDate = "created" | "qualified";
export type LeadSum = { i: number; label: string; counted: number; imported: number };
const dateOf = (date: LeadDate): SQL => sql.raw(date === "created" ? "created_on" : "qualified_on");

const leadLabel = (by: SplitKind): SQL => (by === "channel" ? sql`l.source` : by === "campaign" ? sql`l.campaign` : sql`(select segment from companies c where c.id = l.company_id)`);

/**
 * `cross join` keeps SQLite from reading every contact: it looks up each span in the index on the date.
 * The plus sign keeps it off the index on the source, which would read every contact once for each span.
 */
export const leadSums = ({ db }: Read, sourceId: string, date: LeadDate, spans: readonly Span[], by: SplitKind = "channel"): Promise<LeadSum[]> =>
  db.all<LeadSum>(sql`
  with ${spansOf("spans", spans)}
  select s.i, coalesce(${leadLabel(by)}, '') as label, sum(not l.created_by_import) as counted, sum(l.created_by_import) as imported
  from spans s cross join leads l on l.${dateOf(date)} >= s.f and l.${dateOf(date)} < s.t
  where +l.source_id = ${sourceId} and l.created_on >= ${leadsFrom(sourceId)} group by 1, 2`);

/** With the plus sign too, so that it takes the first one by date and doesn't sort them all. */
export const firstLead = async ({ db }: Read, sourceId: string): Promise<number | null> =>
  (await db.get<{ at: number } | undefined>(sql`select created_on as at from leads where +source_id = ${sourceId} and created_on >= ${leadsFrom(sourceId)} order by created_on limit 1`))?.at ?? null;

export type Row = { id: string; title: string; detail: string | null; at: number | string; value: number; total: number };

/** Contacts by company, never by name: the page is open to people who may not see personal data. */
export const leadRows = ({ db }: Read, sourceId: string, date: LeadDate, span: Span, page: { label?: string; imports: boolean; after: Cursor | null; size: number }): Promise<Row[]> => {
  const { label, imports, after, size } = page;
  const on = dateOf(date);
  const which = sql`l.source_id = ${sourceId} and l.${on} >= ${span.from} and l.${on} < ${span.to} and l.created_on >= ${leadsFrom(sourceId)}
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
const labelOf = sql`coalesce(case when d.metric in ('ad_spend', 'ad_clicks', 'ad_leads') then coalesce((select name from campaigns where link_tag = d.dimensions_json ->> 'campaign' order by id limit 1), d.dimensions_json ->> 'campaign')
    when d.metric = 'search_clicks' then d.dimensions_json ->> 'query' when d.metric in ('page_sessions', 'page_key_events') then d.dimensions_json ->> 'page' when d.metric = 'device_sessions' then d.dimensions_json ->> 'device'
    when d.metric glob 'ad_*' then coalesce(d.dimensions_json ->> 'keyword', d.dimensions_json ->> 'search', d.dimensions_json ->> 'page')
    when d.metric glob 'email_*' then d.dimensions_json ->> 'campaign' when d.metric in ('ai_sessions', 'ai_key_events') then d.dimensions_json ->> 'assistant' when d.metric in ('event_count', 'event_people') then d.dimensions_json ->> 'event' when d.metric in ('ai_page_sessions', 'ai_page_key_events') then d.dimensions_json ->> 'page' else d.dimensions_json ->> 'channel' end, '')`;

/** `wanted` says for each metric which source it is read from, and which platform of it to skip. */
export const daySums = ({ db }: Read, wanted: readonly { metric: string; sourceId: string; skips?: string }[], periods: readonly Period[], terms: readonly string[] | null): Promise<DaySum[]> =>
  db.all<DaySum>(sql`
  with ${spansOf("periods", periods)},
  wanted as materialized (select value ->> 0 as metric, value ->> 1 as source_id, value ->> 2 as skips from json_each(${JSON.stringify(wanted.map(({ metric, sourceId, skips }) => [metric, sourceId, skips ?? ""]))}))
  select i, metric, platform, ${labelOf} as label, brand, currency, sum(value) as value, sum(unsettled) as unsettled from (
    select s.i, d.metric, d.source as platform, d.dimensions_json, ${brandOf(terms)} as brand, d.dimensions_json ->> 'currency' as currency, sum(d.value) as value, sum(not d.is_final) as unsettled
    from periods s cross join wanted w
    cross join daily_metrics d on d.metric = w.metric and d.day >= s.f and d.day <= s.t
    where d.source_id = w.source_id and d.source <> w.skips group by 1, 2, 3, 4) d
  group by i, metric, platform, label, brand, currency`);

export const dayRows = ({ db }: Read, metric: string, from: Picked, period: Period, page: { label?: string; /** Any of these, by the same name as `label`. */ labels?: readonly string[]; platforms?: readonly string[]; brand?: "yes" | "no"; terms: readonly string[] | null; currency?: string; after: { value: string; id: string } | null; size: number }): Promise<Row[]> => {
  const { label, labels, platforms, brand, terms, currency, after, size } = page;
  return db.all<Row>(sql`
  with found as materialized (
    select d.id, ${labelOf} as title, d.source as detail, d.day as at, d.value, ${brandOf(terms)} as brand
    from daily_metrics d where d.metric = ${metric} and d.day >= ${period.from} and d.day <= ${period.to} and ${comesFrom(from, "d")} and d.value <> 0
    ${currency === undefined ? sql`` : sql`and coalesce(d.dimensions_json ->> 'currency', ${currency}) = ${currency}`}),
  chosen as (select * from found where ${brand === undefined ? sql`1` : sql`brand = ${brand}`} ${label === undefined ? sql`` : sql`and title = ${label}`} ${labels === undefined ? sql`` : sql`and title in (select value from json_each(${JSON.stringify(labels)}))`} ${platforms === undefined ? sql`` : sql`and detail in (select value from json_each(${JSON.stringify(platforms)}))`})
  select id, title, detail, at, value, (select count(*) from chosen) as total from chosen
  ${after ? sql`where at < ${after.value} or (at = ${after.value} and id > ${after.id})` : sql``}
  order by at desc, id limit ${size}`);
};
