// How far the look for news about the companies of one list is. Each company
// counts once: looked at, or still waiting for its turn.
import { sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";

export type NewsWatch = { on: boolean; looked: number; waiting: number; /** Shown about these companies, whoever found it. */ found: number; refused: string[]; failed: string[]; noWebsite: string[] };
const NAMES = 5;

export async function readNewsWatch(db: Db, listId: string): Promise<NewsWatch> {
  const mine = sql`select c.id, c.name, coalesce(c.domain, '') as domain, o.body_json ->> '$.state' as state from account_list_companies m join companies c on c.id = m.company_id left join outputs o on o.id = c.id || '_news_visit' where m.list_id = ${listId}`;
  const named = (where: string) => sql`(select json_group_array(name) from (select name from mine where ${sql.raw(where)} order by lower(name), id limit ${NAMES}))`;
  const [row] = await db.all<{ isOn: number | null; looked: number; waiting: number; found: number; refused: string; failed: string; noWebsite: string }>(sql`with mine as materialized (${mine})
    select (select watch_news from account_lists where id = ${listId}) as isOn,
      (select count(*) from mine where domain <> '' and state is not null) as looked, (select count(*) from mine where domain <> '' and state is null) as waiting,
      (select count(*) from company_news n where n.dismissed_at is null and n.company_id in (select id from mine)) as found,
      ${named("domain <> '' and state = 'refused'")} as refused, ${named("domain <> '' and state = 'failed'")} as failed, ${named("domain = ''")} as noWebsite`);
  const { isOn, refused, failed, noWebsite, ...counts } = row!;
  return { on: isOn === 1, ...counts, refused: JSON.parse(refused) as string[], failed: JSON.parse(failed) as string[], noWebsite: JSON.parse(noWebsite) as string[] };
}
