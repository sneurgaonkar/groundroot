// Before this version, files and sheets from Salesforce stood under "Another CRM". When the
// same Salesforce is connected, its records move over with all their history.
// Nothing is copied: the source gets its real name, and its IDs the short form.
import { and, eq, not, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../../db/index.ts";
import { companies, dealEvents, deals, leads, people } from "../../db/schema.ts";
import type { ConnectionSettings } from "../types.ts";
import { hasOthers, someIds, UPLOADED } from "../uploaded.ts";
import { every, quoted } from "./ask.ts";
import { NotVisible, salesforceApi, type SalesforceApi } from "./call.ts";
import { STARTS } from "./ids.ts";

const TABLES = { companies: STARTS.companies, people: STARTS.contacts, leads: STARTS.contacts, deals: STARTS.deals } as const;
const ASKED = { companies: ["Account"], people: ["Contact", "Lead"], leads: ["Contact", "Lead"], deals: ["Opportunity"] } as const;

/** Is everything in this source from this Salesforce? */
export async function cameFrom(db: Db, sourceId: string, settings: ConnectionSettings): Promise<boolean> {
  const api = salesforceApi(settings);
  let same = false;
  for (const table of UPLOADED) {
    const fits = sql`length(external_id) in (15, 18) and external_id not glob '*[^A-Za-z0-9]*' and substr(external_id, 1, 3) in (${sql.join(TABLES[table].map((start) => sql`${start}`), sql`, `)})`;
    if (await hasOthers(db, sourceId, table, fits)) return false;
    if (same) continue;
    const ids = await someIds(db, sourceId, table);
    same = ids.length > 0 && await knows(api, ASKED[table], ids);
  }
  return same;
}

async function knows(api: SalesforceApi, objects: readonly string[], ids: string[]): Promise<boolean> {
  for (const from of objects) {
    try {
      if ((await every(api, { fields: [], from, where: [`Id IN ${quoted(ids)}`], deleted: true })).length > 0) return true;
    } catch (error) {
      // connect() has just read all of these, so this is a right that was taken away in between, and then nothing is known.
      if (!(error instanceof NotVisible)) throw error;
    }
  }
  return false;
}

/** For the batch that connects it. Running it again changes nothing. */
export function shortForms(db: Db, sourceId: string): BatchItem<"sqlite">[] {
  const tables = [companies, people, leads, deals] as const;
  /** Two files may have named one record in both ways. */
  const hasShort = (table: (typeof tables)[number]) => sql`exists (select 1 from ${table} other where other.source_id = ${sourceId} and other.external_id = substr(${table}.external_id, 1, 15))`;
  const isLong = (table: (typeof tables)[number]) => and(eq(table.sourceId, sourceId), sql`length(${table.externalId}) = 18`);
  return [
    // A person counts once. Of the others, a double leaves with the first sync, which doesn't find it.
    ...[leads, people].map((table) => db.delete(table).where(and(isLong(table), hasShort(table)))),
    ...tables.map((table) => db.update(table).set({ externalId: sql`substr(${table.externalId}, 1, 15)` }).where(and(isLong(table), not(hasShort(table))))),
    // A step in a deal's history is known by the deal's ID, the field and the moment.
    db.update(dealEvents).set({ externalId: sql`substr(${dealEvents.externalId}, 1, 15) || substr(${dealEvents.externalId}, 19)` }).where(and(
      eq(dealEvents.sourceId, sourceId), sql`substr(${dealEvents.externalId}, 19, 1) = '|'`,
      sql`not exists (select 1 from ${dealEvents} other where other.source_id = ${sourceId} and other.external_id = substr(${dealEvents}.external_id, 1, 15) || substr(${dealEvents}.external_id, 19))`,
    )),
  ];
}
