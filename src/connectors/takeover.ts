// Before a CRM could be connected, its files and sheets stood under "Another CRM". When the
// same CRM is connected, those records move over with all their history. Here is
// what every CRM shares. How each one knows its own records is in its folder.
import { and, eq, like, notExists, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { defineErrors } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { proposals, sources, syncCursors } from "../db/schema.ts";
import * as attio from "./attio/takeover.ts";
import * as pipedrive from "./pipedrive/takeover.ts";
import * as salesforce from "./salesforce/takeover.ts";
import { readsSheet } from "./tools.ts";
import type { ConnectionSettings, SourceRow, ToolKind } from "./types.ts";

defineErrors({
  crm_moved_meanwhile: { status: 409, what: "Someone else connected this tool a moment ago, so we didn't save yours.", next: "Reload the page and look at how it is now." },
});

/** The source under "Another CRM", if everything in it came from this account. */
export async function uploadedBefore(db: Db, kind: ToolKind, settings: ConnectionSettings): Promise<SourceRow | null> {
  const knows = kind === "salesforce" ? salesforce.cameFrom : kind === "attio" ? attio.cameFrom : kind === "pipedrive" ? pipedrive.cameFrom : null;
  if (!knows) return null;
  const [other] = await db.select().from(sources).where(eq(sources.kind, "other_crm"));
  return other && (other.route === "csv" || readsSheet(other)) && (await knows(db, other.id, settings)) ? other : null;
}

/** For the batch that connects it. Running it again changes nothing. */
export function takeOver(db: Db, kind: ToolKind, source: SourceRow, label: string, allowedActions: string[]): { checks: Record<string, SQL>; statements: BatchItem<"sqlite">[] } {
  return {
    checks: { crm_moved_meanwhile: notExists(db.select({ id: sources.id }).from(sources).where(eq(sources.kind, kind))) },
    statements: [
      db.update(sources).set({ kind, label, allowedActions }).where(eq(sources.id, source.id)),
      ...(kind === "salesforce" ? salesforce.shortForms(db, source.id) : []),
      // A sheet is read with a key too. What is there now still came from somewhere else than the connection.
      db.update(syncCursors).set({ position: "csv" }).where(and(eq(syncCursors.sourceId, source.id), like(syncCursors.object, "%:route"))),
      db.update(proposals).set({ targetTool: kind }).where(eq(proposals.connectionId, source.id)),
    ],
  };
}
