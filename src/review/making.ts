// What a page says while something is being made in the background, and after it failed.
import { eq } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { jobs } from "../db/schema.ts";

export const LOCK = "weekly_review";
/** Is one being made, and if the last try failed: what to do now. */
export async function readMaking(db: Db, now: Date, lock = LOCK, thing = "review"): Promise<{ running: boolean; error: { what: string; next: string } | null }> {
  const [row] = await db.select().from(jobs).where(eq(jobs.name, lock)).limit(1);
  const running = row?.lockedUntil !== null && row?.lockedUntil !== undefined && row.lockedUntil > now;
  if (running || !row) return { running, error: null };
  // A lock that ran out was never given back, so that run died partway.
  const code = row.lockToken ? "lost_lock" : row.lastErrorCode;
  if (!code) return { running: false, error: null };
  return { running: false, error: { what: `The last ${thing} couldn't be finished.`, next: "Make it again. If it keeps failing, look at Health for the reason." } };
}
