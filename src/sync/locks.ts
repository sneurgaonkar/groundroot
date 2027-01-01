// One run per source at a time. The lock is a row in `jobs`, held by the run's id.
/** Kept small and free of customer data: Cloudflare stores it. */
export type SyncParams = { sourceId: string; runId: string; work: "sync" | "delete"; /** During the day, only what an owner picked of the activity in a CRM. */ only?: "activity" };

/** Every step takes the lock for this much longer. After that, the run counts as dead. */
export const LOCK_MINUTES = 60;
export const SYNC = "sync:";
export const DELETE = "delete:";
export const syncLock = (sourceId: string): string => SYNC + sourceId;
/** This row stays until the source is gone, so it also marks a removal that has to go on. */
export const deleteLock = (sourceId: string): string => DELETE + sourceId;
