import { lt, or, sql } from "drizzle-orm";
import { oldBriefs } from "../accounts/briefs.ts";
import { forgetOldTries } from "../core/limits.ts";
import { oldMarks } from "../followups/list.ts";
import type { Db } from "../db/index.ts";
import { appErrors, chats, invites, personalKeys, session, verification, workspace } from "../db/schema.ts";

/** Removes what has run out. The audit log is never touched. */
export async function tidyUp(db: Db, now: Date): Promise<void> {
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60_000);
  await forgetOldTries(db, now);
  await db.batch([
    db.delete(session).where(lt(session.expiresAt, now)),
    db.delete(verification).where(lt(verification.expiresAt, now)),
    db.delete(invites).where(or(lt(invites.expiresAt, daysAgo(30)), lt(invites.usedAt, daysAgo(30)))),
    db.delete(personalKeys).where(or(lt(personalKeys.expiresAt, daysAgo(30)), lt(personalKeys.revokedAt, daysAgo(30)))),
    db.delete(appErrors).where(lt(appErrors.lastSeen, daysAgo(90))),
    oldBriefs(db, now),
    oldMarks(db, now),
    // Their questions and answers go with them.
    db.delete(chats).where(lt(chats.lastAt, sql`${now.getTime()} - (select ${workspace.chatDays} from ${workspace}) * 86400000`)),
  ]);
}
