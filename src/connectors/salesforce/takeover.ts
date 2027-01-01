// Before this version, files and sheets from Salesforce stood under "Another CRM". When the
// same Salesforce is connected, its records move over with all their history.
// Nothing is copied: the source gets its real name, and its IDs the short form.
import { and, eq, like, not, notExists, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { defineErrors } from "../../core/errors.ts";
import type { Db } from "../../db/index.ts";
import { companies, dealEvents, deals, leads, people, proposals, sources, syncCursors } from "../../db/schema.ts";
import { readsSheet } from "../tools.ts";
import type { ConnectionSettings, SourceRow } from "../types.ts";
import { every, quoted } from "./ask.ts";
import { NotVisible, salesforceApi, type SalesforceApi } from "./call.ts";
import { STARTS } from "./ids.ts";

defineErrors({
  salesforce_moved_meanwhile: { status: 409, what: "Someone else connected Salesforce a moment ago, so we didn't save yours.", next: "Reload the page and look at how it is now." },
});

const TABLES = { companies: STARTS.companies, people: STARTS.contacts, leads: STARTS.contacts, deals: STARTS.deals } as const;
const ASKED = { companies: ["Account"], people: ["Contact", "Lead"], leads: ["Contact", "Lead"], deals: ["Opportunity"] } as const;
/** Enough, so that a few that were deleted meanwhile don't matter. */
const SAMPLE = 50;

/** The source under "Another CRM", if everything in it came from this Salesforce. */
export async function uploadedBefore(db: Db, settings: ConnectionSettings): Promise<SourceRow | null> {
  const [other] = await db.select().from(sources).where(eq(sources.kind, "other_crm"));
  if (!other || (other.route !== "csv" && !readsSheet(other))) return null;
  const tables = Object.keys(TABLES) as (keyof typeof TABLES)[];
  const api = salesforceApi(settings);
  let same = false;
  for (const table of tables) {
    const fits = sql`length(external_id) in (15, 18) and external_id not glob '*[^A-Za-z0-9]*' and substr(external_id, 1, 3) in (${sql.join(TABLES[table].map((start) => sql`${start}`), sql`, `)})`;
    const [odd] = await db.all<{ yes: number }>(sql`select exists (select 1 from ${sql.identifier(table)} where source_id = ${other.id} and not (${fits})) as yes`);
    // One record from somewhere else, and this isn't only Salesforce's.
    if (odd!.yes === 1) return null;
    if (same) continue;
    const rows = await db.all<{ id: string }>(sql`select external_id as id from ${sql.identifier(table)} where source_id = ${other.id} order by updated_at desc, id limit ${SAMPLE}`);
    same = rows.length > 0 && await knows(api, ASKED[table], rows.map(({ id }) => id));
  }
  return same ? other : null;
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
export function takeOver(db: Db, source: SourceRow, label: string, allowedActions: string[]): { checks: Record<string, SQL>; statements: BatchItem<"sqlite">[] } {
  const tables = [companies, people, leads, deals] as const;
  /** Two files may have named one record in both ways. */
  const hasShort = (table: (typeof tables)[number]) => sql`exists (select 1 from ${table} other where other.source_id = ${source.id} and other.external_id = substr(${table}.external_id, 1, 15))`;
  const isLong = (table: (typeof tables)[number]) => and(eq(table.sourceId, source.id), sql`length(${table.externalId}) = 18`);
  return {
    checks: { salesforce_moved_meanwhile: notExists(db.select({ id: sources.id }).from(sources).where(eq(sources.kind, "salesforce"))) },
    statements: [
      db.update(sources).set({ kind: "salesforce", label, allowedActions }).where(eq(sources.id, source.id)),
      // A person counts once. Of the others, a double leaves with the first sync, which doesn't find it.
      ...[leads, people].map((table) => db.delete(table).where(and(isLong(table), hasShort(table)))),
      ...tables.map((table) => db.update(table).set({ externalId: sql`substr(${table.externalId}, 1, 15)` }).where(and(isLong(table), not(hasShort(table))))),
      // A step in a deal's history is known by the deal's ID, the field and the moment.
      db.update(dealEvents).set({ externalId: sql`substr(${dealEvents.externalId}, 1, 15) || substr(${dealEvents.externalId}, 19)` }).where(and(
        eq(dealEvents.sourceId, source.id), sql`substr(${dealEvents.externalId}, 19, 1) = '|'`,
        sql`not exists (select 1 from ${dealEvents} other where other.source_id = ${source.id} and other.external_id = substr(${dealEvents}.external_id, 1, 15) || substr(${dealEvents}.external_id, 19))`,
      )),
      // A sheet is read with a key too. What is there now still came from somewhere else than the connection.
      db.update(syncCursors).set({ position: "csv" }).where(and(eq(syncCursors.sourceId, source.id), like(syncCursors.object, "%:route"))),
      db.update(proposals).set({ targetTool: "salesforce" }).where(eq(proposals.connectionId, source.id)),
    ],
  };
}
