// Did the files under "Another CRM" come from this Attio? An export from there
// names each record by an ID that no other tool gives, so finding one is enough.
import { sql } from "drizzle-orm";
import type { Db } from "../../db/index.ts";
import type { ConnectionSettings } from "../types.ts";
import { hasOthers, someIds, UPLOADED } from "../uploaded.ts";
import { attioApi, NotThere } from "./call.ts";
import type { AttioObject } from "./fields.ts";

const OBJECT = { companies: "companies", people: "people", leads: "people", deals: "deals" } as const satisfies Record<string, AttioObject>;
const FITS = sql`length(external_id) = 36 and external_id not glob '*[^0-9a-f-]*' and replace(external_id, '-', '') = substr(external_id, 1, 8) || substr(external_id, 10, 4) || substr(external_id, 15, 4) || substr(external_id, 20, 4) || substr(external_id, 25)`;

export async function cameFrom(db: Db, sourceId: string, settings: ConnectionSettings): Promise<boolean> {
  const api = attioApi(settings);
  let same = false;
  for (const table of UPLOADED) {
    if (await hasOthers(db, sourceId, table, FITS)) return false;
    if (same) continue;
    const ids = await someIds(db, sourceId, table);
    if (ids.length === 0) continue;
    try {
      same = (await api.records(OBJECT[table], { limit: ids.length, offset: 0, sorts: [{ attribute: "created_at", direction: "asc" }], filter: { record_id: { $in: ids } } })).length > 0;
    } catch (error) {
      // Deals are switched off there, so nothing can be said about them.
      if (!(error instanceof NotThere)) throw error;
    }
  }
  return same;
}
