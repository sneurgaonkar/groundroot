import { count, sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { proposedChanges } from "../db/schema.ts";

/** Suggestions that still make sense: one about a version that somebody replaced since doesn't. */
export const openSuggestions = (db: Db) => db.select({ rows: count() }).from(proposedChanges)
  .where(sql`${proposedChanges.status} = 'open' and (${proposedChanges.kind} = 'new' or exists (select 1 from facts f where f.id = ${proposedChanges.factId} and f.status = 'approved'))`);
