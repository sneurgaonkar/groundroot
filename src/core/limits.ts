import { and, lt, notLike, or, sql } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { attempts } from "../db/schema.ts";
import { AppError } from "./errors.ts";

/**
 * Counts one try and refuses once there are more than `max` in the window.
 * D1 counts exactly, unlike Cloudflare's own rate limiter, which counts per
 * location. Build `key` from a purpose and a fingerprint, never an address.
 */
export async function takeTry(db: Db, key: string, max: number, windowMinutes = 15, now = new Date()): Promise<void> {
  const size = windowMinutes * 60_000;
  const windowStart = new Date(Math.floor(now.getTime() / size) * size);
  const [row] = await db
    .insert(attempts)
    .values({ key, windowStart, times: 1 })
    .onConflictDoUpdate({ target: [attempts.key, attempts.windowStart], set: { times: sql`${attempts.times} + 1` } })
    .returning({ times: attempts.times });
  if (!row || row.times > max) throw new AppError("too_many_tries");
}

const DAY = 24 * 60 * 60_000;
/** What a chat tool already took (src/connectors/notes.ts) stays longer: someone may send a review again a week later. */
const KEEP_NOTES_DAYS = 30;
export const forgetOldTries = (db: Db, now = new Date()) =>
  db.delete(attempts).where(or(and(lt(attempts.windowStart, new Date(now.getTime() - DAY)), notLike(attempts.key, "note:%")), lt(attempts.windowStart, new Date(now.getTime() - KEEP_NOTES_DAYS * DAY))));
