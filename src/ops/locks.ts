// One row in `jobs` per kind of work. The row is both the lock that stops two
// runs of the same thing and the record of how the last run went.
import { and, eq, sql } from "drizzle-orm";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { jobs } from "../db/schema.ts";

/**
 * Takes the lock in one statement, so two callers can't both get it. An expired
 * lock can be taken: its holder stopped without finishing, which counts as a
 * failed run. With a `dueKey`, the lock is refused once that due time is done.
 * Returns null if refused.
 */
export async function takeLock(db: Db, name: string, token: string, now: Date, minutes: number, dueKey: string | null = null): Promise<{ crashed: boolean; failures: number } | null> {
  const lockedUntil = new Date(now.getTime() + minutes * 60_000);
  const [row] = await db
    .insert(jobs)
    .values({ id: newId(), name, lockedUntil, lockToken: token })
    .onConflictDoUpdate({
      target: jobs.name,
      set: {
        lockedUntil,
        lockToken: token,
        updatedAt: now,
        failuresInARow: sql`${jobs.failuresInARow} + (${jobs.lockToken} is not null)`,
        lastErrorCode: sql`case when ${jobs.lockToken} is not null then 'job_crashed' end`,
      },
      setWhere: sql`(${jobs.lockedUntil} is null or ${jobs.lockedUntil} <= ${now.getTime()}) and (${dueKey} is null or ${jobs.lastDueKey} is null or ${jobs.lastDueKey} < ${dueKey})`,
    })
    .returning({ failures: jobs.failuresInARow, code: jobs.lastErrorCode });
  return row ? { crashed: row.code === "job_crashed", failures: row.failures } : null;
}

const held = (name: string, token: string) => and(eq(jobs.name, name), eq(jobs.lockToken, token));

/** For long work. False means that someone else holds the lock now, so stop. */
export async function keepLock(db: Db, name: string, token: string, now: Date, minutes: number): Promise<boolean> {
  const rows = await db.update(jobs).set({ lockedUntil: new Date(now.getTime() + minutes * 60_000) }).where(held(name, token)).returning({ id: jobs.id });
  return rows.length > 0;
}

/** These two do nothing unless `token` still holds the lock, so repeating them is safe. */
export const finishOk = (db: Db, name: string, token: string, now: Date, dueKey?: string) =>
  db.update(jobs)
    .set({ lockedUntil: null, lockToken: null, lastOkAt: now, lastErrorCode: null, failuresInARow: 0, ...(dueKey && { lastDueKey: dueKey }) })
    .where(held(name, token));

export const finishFailed = (db: Db, name: string, token: string, code: string, dueKey?: string) =>
  db.update(jobs)
    .set({ lockedUntil: null, lockToken: null, lastErrorCode: code, failuresInARow: sql`${jobs.failuresInARow} + 1`, ...(dueKey && { lastDueKey: dueKey }) })
    .where(held(name, token))
    .returning({ failures: jobs.failuresInARow });
