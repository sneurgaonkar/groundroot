// What starts once a sync has brought something: the place where an automation
// such as "after a sync of HubSpot" hooks in. Add a listener to AFTER_SYNC.
//
// A listener is called once for each good sync of everything, never for a failed
// one and never for the short one that brings only activity by day. A step of a
// Workflow can run twice, so a listener must be safe to repeat: use `runId` as
// its key. If one throws, the sync stays as it is and the error is written down.
import { routinesAfterSync } from "../automations/routine-round.ts";
import type { ObjectName } from "../connectors/types.ts";
import type { Db } from "../db/index.ts";
import { codeOf, recordError } from "../ops/errors.ts";

export type Synced = {
  sourceId: string; kind: string; runId: string;
  /** "partial": some records or one kind are missing. */
  status: "ok" | "partial";
  /** The kinds of records that were read to the end. */
  objects: readonly ObjectName[];
  /** When this sync ended. */
  at: string;
};
export type Listener = { name: string; run(context: { env: Env; db: Db; now: Date }, synced: Synced): Promise<void> };
export const AFTER_SYNC: readonly Listener[] = [
  { name: "routines", run: (context, synced) => routinesAfterSync(context, synced) },
];

/** Returns how many of them worked. */
export async function afterSync(context: { env: Env; db: Db; now: Date }, synced: Synced, listeners: readonly Listener[] = AFTER_SYNC): Promise<number> {
  let worked = 0;
  for (const { name, run } of listeners) {
    try {
      await run(context, synced);
      worked++;
    } catch (error) {
      await recordError(context.db, codeOf(error), `job:after_sync_${name}`, synced.runId);
    }
  }
  return worked;
}
