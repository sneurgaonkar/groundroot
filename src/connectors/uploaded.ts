import { sql, type SQL } from "drizzle-orm";
import type { Db } from "../db/index.ts";

export type Uploaded = "companies" | "people" | "leads" | "deals";
export const UPLOADED: readonly Uploaded[] = ["companies", "people", "leads", "deals"];

/** Is there a record whose ID doesn't have the form of this tool? Then the file isn't only from there. `fits` is about `external_id`. */
export async function hasOthers(db: Db, sourceId: string, table: Uploaded, fits: SQL): Promise<boolean> {
  const [odd] = await db.all<{ yes: number }>(sql`select exists (select 1 from ${sql.identifier(table)} where source_id = ${sourceId} and not (${fits})) as yes`);
  return odd!.yes === 1;
}

/** The IDs of some records, the newest first. Enough, so that a few that were deleted meanwhile don't matter. */
export const someIds = async (db: Db, sourceId: string, table: Uploaded, most = 50): Promise<string[]> =>
  (await db.all<{ id: string }>(sql`select external_id as id from ${sql.identifier(table)} where source_id = ${sourceId} order by updated_at desc, id limit ${most}`)).map(({ id }) => id);
