// Companies like the ones you won: already in the CRM, never had a deal, and
// share at least two of industry, size and source with enough won customers.
// What they share is said in words. There is no score, and a pattern is only
// shown once a few customers have it.
import { sql } from "drizzle-orm";
import { FREE_MAIL } from "../core/domains.ts";
import type { Db } from "../db/index.ts";
import { SAMPLE_PREFIX } from "../db/schema.ts";
import { dealIsThere, leadCounts } from "./left-out.ts";
import { sizeIn } from "./sizes.ts";

/** So many won customers have to share something before it counts, and at least a tenth of them. */
export const LEAST_ALIKE = 3;
const LEAST_PART = 0.1;
const MOST = 20;

export const TRAITS = ["industry", "size", "source"] as const;
export type Trait = (typeof TRAITS)[number];
type Known = Record<Trait, string | null>;
export type Similar = {
  state: "ok" | "few";
  /** Companies with a won deal. */
  won: number;
  /** How many companies fit, of which the first ones are listed. */
  total: number;
  companies: { id: string; name: string; domain: string | null; shares: { what: Trait; value: string }[]; /** Won customers that have all of this. */ customers: number }[];
  /** What the CRM says for none of the won customers. */
  silent: Trait[];
};

/** Where a company came from: its first lead that wasn't imported, or else its first deal. */
const source = sql.raw(`coalesce((select nullif(trim(l.source), '') from leads l where l.company_id = c.id and not l.created_by_import and ${leadCounts("l")} order by l.created_on, l.id limit 1),
  (select nullif(trim(d.source), '') from deals d where d.company_id = c.id and d.deleted_at is null order by d.created_on, d.id limit 1))`);
const traits = sql`nullif(trim(c.segment), '') as industry, ${sizeIn(sql`c.employees`)} as size, ${source} as source`;

/** The pairs and the triple that enough won customers have, each with how many. They come in small letters, as the database makes them. */
export function patternsOf(won: readonly Known[]): (Known & { customers: number; shared: number })[] {
  const counts = new Map<string, Known & { customers: number; shared: number }>();
  for (const one of won) {
    for (const asked of [TRAITS, ["industry", "size"], ["industry", "source"], ["size", "source"]] as const) {
      if (asked.some((what) => one[what] === null)) continue;
      const part: Known = { industry: null, size: null, source: null };
      for (const what of asked) part[what] = one[what];
      const key = JSON.stringify(part);
      const old = counts.get(key) ?? { ...part, customers: 0, shared: asked.length };
      counts.set(key, { ...old, customers: old.customers + 1 });
    }
  }
  return [...counts.values()].filter((one) => one.customers >= Math.max(LEAST_ALIKE, won.length * LEAST_PART));
}

/** `sample`: whether only made-up companies are looked at, or only real ones. Those on the list stay out. */
export async function readSimilar(db: Db, listId: string, sample: boolean): Promise<Similar> {
  const mine = sql.raw(`c.id ${sample ? "" : "not "}glob '${SAMPLE_PREFIX}*'`);
  const won = await db.all<Known>(sql`select lower(industry) as industry, lower(size) as size, lower(source) as source from (select ${traits} from companies c where ${mine} and exists (select 1 from deals d where d.company_id = c.id and d.is_won = 1 and d.is_open = 0 and d.deleted_at is null))`);
  const silent = won.length === 0 ? [] : TRAITS.filter((what) => won.every((one) => one[what] === null));
  const patterns = patternsOf(won);
  if (patterns.length === 0) return { state: "few", won: won.length, total: 0, companies: [], silent };
  const mail = JSON.stringify([...FREE_MAIL].flatMap((domain) => [domain, `www.${domain}`]));
  const rows = await db.all<Known & { id: string; name: string; domain: string | null; byIndustry: number; bySize: number; bySource: number; customers: number; total: number }>(sql`
    with free as (select c.id, c.name, c.domain, ${traits} from companies c where ${mine}
        and not exists (select 1 from deals d where d.company_id = c.id and ${sql.raw(dealIsThere("d"))})
        and not exists (select 1 from account_list_companies m where m.list_id = ${listId} and m.company_id = c.id)
        and coalesce(lower(c.domain), '') not in (select value from json_each(${mail}))),
      fits as (select free.*, p.value ->> 'industry' is not null as byIndustry, p.value ->> 'size' is not null as bySize, p.value ->> 'source' is not null as bySource, p.value ->> 'customers' as customers,
          row_number() over (partition by free.id order by p.value ->> 'shared' desc, p.value ->> 'customers' desc) as place, p.value ->> 'shared' as shared
        from free join json_each(${JSON.stringify(patterns)}) p on (p.value ->> 'industry' is null or p.value ->> 'industry' = lower(free.industry)) and (p.value ->> 'size' is null or p.value ->> 'size' = lower(free.size)) and (p.value ->> 'source' is null or p.value ->> 'source' = lower(free.source)))
    select id, name, domain, industry, size, source, byIndustry, bySize, bySource, customers, count(*) over () as total from fits where place = 1
    order by shared desc, customers desc, name collate nocase, id limit ${MOST}`);
  return {
    state: "ok", won: won.length, total: rows[0]?.total ?? 0, silent,
    companies: rows.map((row) => ({
      id: row.id, name: row.name, domain: row.domain, customers: row.customers,
      shares: ([["industry", row.byIndustry], ["size", row.bySize], ["source", row.bySource]] as const).flatMap(([what, shared]) => (shared ? [{ what, value: row[what]! }] : [])),
    })),
  };
}
