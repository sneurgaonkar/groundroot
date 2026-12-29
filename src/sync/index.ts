// Starting a sync, or the removal of everything a source brought.
import type { Db } from "../db/index.ts";

/** Kept small and free of customer data: Cloudflare stores it. */
export type SyncParams = { sourceId: string; runId: string; work: "sync" | "delete" };

/** Starts a sync unless one is running for this source. Returns false if it was. */
export async function startSync(_env: Env, _db: Db, _sourceId: string, _now = new Date()): Promise<boolean> {
  return false;
}

/** Removes every row that came from a source, then the source itself. It runs in the background. */
export async function startDelete(_env: Env, _db: Db, _sourceId: string, _now = new Date()): Promise<void> {}
