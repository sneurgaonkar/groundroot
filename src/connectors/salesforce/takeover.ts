// Before this version, files from Salesforce stood under "Another CRM". When the
// same Salesforce is connected, its records move over with all their history.
// Nothing is copied: the source gets its real name, and its IDs the short form.
import { and, eq, notExists, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { defineErrors } from "../../core/errors.ts";
import type { Db } from "../../db/index.ts";
import { sources } from "../../db/schema.ts";
import type { ConnectionSettings, SourceRow } from "../types.ts";
import { every, quoted } from "./ask.ts";
import { NotVisible, salesforceApi, type SalesforceApi } from "./call.ts";
import { STARTS } from "./ids.ts";

defineErrors({
  salesforce_moved_meanwhile: { status: 409, what: "Someone else connected Salesforce a moment ago, so we didn't save yours.", next: "Reload the page and look at how it is now." },
});

const TABLES = { companies: STARTS.companies, people: STARTS.contacts, leads: STARTS.contacts, deals: STARTS.deals } as const;
const ASKED = { companies: ["Account"], people: ["Contact", "Lead"], leads: ["Contact", "Lead"], deals: ["Opportunity"] } as const;
/** Newest first, because the oldest ones are the likeliest to be deleted. */
const SAMPLE = 50;

/** The source under "Another CRM", if everything in it came from this Salesforce. */
export async function uploadedBefore(db: Db, settings: ConnectionSettings): Promise<SourceRow | null> {
  const [other] = await db.select().from(sources).where(and(eq(sources.kind, "other_crm"), eq(sources.route, "csv")));
  if (!other) return null;
  const tables = Object.keys(TABLES) as (keyof typeof TABLES)[];
  const api = salesforceApi(settings);
  let same = false;
  for (const table of tables) {
    const fits = sql`length(external_id) in (15, 18) and external_id not glob '*[^A-Za-z0-9]*' and substr(external_id, 1, 3) in (${sql.join(TABLES[table].map((start) => sql`${start}`), sql`, `)})`;
    const [odd] = await db.all<{ yes: number }>(sql`select exists (select 1 from ${sql.identifier(table)} where source_id = ${other.id} and not (${fits})) as yes`);
    // One record from somewhere else, and this isn't only Salesforce's.
    if (odd!.yes === 1) return null;
    if (same) continue;
    const rows = await db.all<{ id: string }>(sql`select external_id as id from ${sql.identifier(table)} where source_id = ${other.id} order by created_at desc, id limit ${SAMPLE}`);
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
  const short = sql`substr(external_id, 1, 15)`, mine = sql`source_id = ${source.id}`;
  return {
    checks: { salesforce_moved_meanwhile: notExists(db.select({ id: sources.id }).from(sources).where(eq(sources.kind, "salesforce"))) },
    statements: [
      db.update(sources).set({ kind: "salesforce", label, allowedActions }).where(eq(sources.id, source.id)),
      // Two files may have named one person in both ways, and a person counts once.
      db.run(sql`delete from leads where ${mine} and length(external_id) = 18 and exists (select 1 from leads other where other.source_id = leads.source_id and other.external_id = substr(leads.external_id, 1, 15))`),
      ...(["companies", "people", "leads", "deals"] as const).map((table) => db.run(sql`update or ignore ${sql.identifier(table)} set external_id = ${short} where ${mine} and length(external_id) = 18`)),
      // A step in a deal's history is known by the deal's ID, the field and the moment.
      db.run(sql`update or ignore deal_events set external_id = ${short} || substr(external_id, 19) where ${mine} and substr(external_id, 19, 1) = '|'`),
      db.run(sql`update proposals set target_tool = 'salesforce' where connection_id = ${source.id}`),
    ],
  };
}
