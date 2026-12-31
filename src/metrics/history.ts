// Keeps the history of deals ready in the database, so that a page doesn't put
// it together again. It is made whole by the same SQL that reads count with
// (deals.ts), and only the rows that differ are written. All of it is one
// batch: a crash leaves the old history, and two at once give the same.
import { sql, type SQL } from "drizzle-orm";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { counted, holds, rules, WITHOUT_HISTORY } from "./deals.ts";

type Context = { db: Db; workspace: Workspace; now: Date };
const VALUES = ["source_id", "close_before", "close_after", "s0", "a0", "s1", "a1"];
const list = (prefix: string) => VALUES.map((column) => `${prefix}.${column}`).join(", ");

async function keep(ctx: Context, sourceId: string): Promise<void> {
  const { db, workspace, now } = ctx;
  const all = counted(ctx, sourceId, sql`1`);
  // Drizzle's own batch() can't take a written statement that has values.
  const ready = (written: SQL) => { const { sql: text, params } = new SQLiteSyncDialect().sqlToQuery(written); return db.$client.prepare(text).bind(...params); };
  await db.$client.batch([
    // Before the new ones, because a deal's row number can go to another deal once it is deleted.
    ready(sql`with ${all} delete from deal_steps where source_id = ${sourceId} and not exists (select 1 from moments m where m.id = deal_steps.id and m.at = deal_steps.at)`),
    ready(sql`with ${all} insert into deal_steps (id, at, ${sql.raw(VALUES.join(", "))})
      select id, at, ${sourceId}, close_before, close_after, s0, a0, s1, a1 from made where true
      on conflict (id, at) do update set ${sql.raw(VALUES.map((column) => `${column} = excluded.${column}`).join(", "))} where (${sql.raw(list("deal_steps"))}) is not (${sql.raw(list("excluded"))})`),
    // Last: it says that the steps hold.
    ready(sql`with ${all} insert into deal_histories (id, is_fresh, currency, rules, last_deal, without_history, created_at, updated_at)
      select ${sourceId}, 1, ${workspace.currency}, ${rules()}, (select max(rowid) from deals), (${WITHOUT_HISTORY}), ${now.getTime()}, ${now.getTime()} where exists (select 1 from sources where id = ${sourceId})
      on conflict (id) do update set is_fresh = 1, currency = excluded.currency, rules = excluded.rules, last_deal = excluded.last_deal, without_history = excluded.without_history, updated_at = excluded.updated_at`),
  ]);
}

/** Makes the history of each source with deals, unless what is kept still holds. Returns how many were made. */
export async function keepHistories(ctx: Context): Promise<number> {
  const found = await ctx.db.all<{ id: string }>(sql`select id from sources where exists (select 1 from deals where source_id = sources.id)`);
  let made = 0;
  for (const { id } of found) {
    if ((await ctx.db.all(holds(ctx, id))).length > 0) continue;
    await keep(ctx, id);
    made++;
  }
  return made;
}
