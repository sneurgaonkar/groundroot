import { and, exists, lt, not, or, sql, eq } from "drizzle-orm";
import { oldBriefs } from "../accounts/briefs.ts";
import { forgetOldTries } from "../core/limits.ts";
import { oldMarks } from "../followups/list.ts";
import type { Db } from "../db/index.ts";
import { appErrors, chats, invites, oauthClients, oauthConsents, oauthTokens, personalKeys, session, verification, workspace } from "../db/schema.ts";

/** Removes what has run out. The audit log is never touched. */
export async function tidyUp(db: Db, now: Date): Promise<void> {
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60_000);
  await forgetOldTries(db, now);
  await db.batch([
    db.delete(session).where(lt(session.expiresAt, now)),
    db.delete(verification).where(lt(verification.expiresAt, now)),
    db.delete(invites).where(or(lt(invites.expiresAt, daysAgo(30)), lt(invites.usedAt, daysAgo(30)))),
    db.delete(personalKeys).where(or(lt(personalKeys.expiresAt, daysAgo(30)), lt(personalKeys.revokedAt, daysAgo(30)))),
    // A used renewal code stays a day longer than it could work, to notice a second use.
    db.delete(oauthTokens).where(lt(oauthTokens.expiresAt, daysAgo(1))),
    db.delete(oauthConsents).where(or(lt(oauthConsents.expiresAt, daysAgo(30)), lt(oauthConsents.endedAt, daysAgo(30)))),
    db.delete(oauthClients).where(and(lt(oauthClients.fetchedAt, daysAgo(1)), not(exists(db.select({ id: oauthConsents.id }).from(oauthConsents).where(eq(oauthConsents.clientId, oauthClients.id)))))),
    db.delete(appErrors).where(lt(appErrors.lastSeen, daysAgo(90))),
    oldBriefs(db, now),
    oldMarks(db, now),
    // Their questions and answers go with them.
    db.delete(chats).where(lt(chats.lastAt, sql`${now.getTime()} - (select ${workspace.chatDays} from ${workspace}) * 86400000`)),
  ]);
}
