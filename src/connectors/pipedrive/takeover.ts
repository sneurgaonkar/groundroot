// Did the files under "Another CRM" come from this Pipedrive? An export from
// there names each record by a plain number, and other tools count the same way.
// So the names behind the numbers have to be the same too.
import { inArray, and, eq, sql } from "drizzle-orm";
import type { Db } from "../../db/index.ts";
import { companies, deals, people } from "../../db/schema.ts";
import { hasOthers, someIds, UPLOADED } from "../uploaded.ts";
import { MissingRight, type ConnectionSettings } from "../types.ts";
import { NotThere, pipedriveApi } from "./call.ts";

const FITS = sql`external_id not glob '*[^0-9]*' and external_id not glob '0*' and length(external_id) between 1 and 16`;
/** A lead is the same record as its person, so it is asked for only once. */
const NAMED = { companies: [companies, "organizations", "name"], people: [people, "persons", "name"], deals: [deals, "deals", "title"] } as const;
const plain = (name: unknown) => String(name ?? "").toLowerCase().replaceAll(/\s+/g, " ").trim();

export async function cameFrom(db: Db, sourceId: string, settings: ConnectionSettings): Promise<boolean> {
  for (const table of UPLOADED) if (await hasOthers(db, sourceId, table, FITS)) return false;
  const api = pipedriveApi(settings);
  let same = false;
  for (const [table, object, name] of Object.values(NAMED)) {
    const ids = await someIds(db, sourceId, table === companies ? "companies" : table === people ? "people" : "deals");
    const ours = ids.length === 0 ? [] : (await db.select({ id: table.externalId, name: table.name }).from(table).where(and(eq(table.sourceId, sourceId), inArray(table.externalId, ids)))).filter((one) => plain(one.name) !== "");
    if (ours.length === 0) continue;
    const theirs = new Map((await api.named(object, ours.map((one) => one.id)).catch((error: unknown) => { if (error instanceof NotThere || error instanceof MissingRight) return []; throw error; })).map((one) => [String(one.id), plain(one[name])]));
    // Some were renamed or deleted since the file was made. Half of them have to be the same, or they are from somewhere else.
    if (ours.filter((one) => theirs.get(one.id) === plain(one.name)).length * 2 < ours.length) return false;
    same = true;
  }
  return same;
}
