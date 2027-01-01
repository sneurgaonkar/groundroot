// Changes that must hold even when two people act at the same moment. The
// checks run inside the same D1 batch as the change, so nothing can slip in
// between them: if one check fails, the whole batch is undone.
import { and, eq, exists, gt, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { Db } from "../../db/index.ts";
import { invites, user } from "../../db/schema.ts";
import { TWO_STEP_ROLES } from "../contract.ts";
import { AppError } from "../errors.ts";

/** Each check is an error code and the SQL condition that must be true. Put the most important first. */
export async function changeIf(db: Db, checks: Record<string, SQL>, changes: BatchItem<"sqlite">[]): Promise<void> {
  // SQLite has no "stop" outside a trigger. Reading text that isn't JSON is an error, and an error undoes the batch.
  const [first, ...rest] = Object.values(checks).map((condition) => db.select({ ok: sql`json(iif(${condition}, '1', 'stop'))` }).from(sql`(select 1)`));
  if (!first) throw new Error("changeIf needs at least one check");
  try {
    await db.batch([first, ...rest, ...changes]);
  } catch (error) {
    // Say which check refused. If all of them pass, the failure was something else.
    for (const [code, condition] of Object.entries(checks)) {
      const [row] = await db.all<{ ok: number }>(sql`select iif(${condition}, 1, 0) as ok`);
      if (!row?.ok) throw new AppError(code);
    }
    throw error;
  }
}

export const personExists = (db: Db, id: string) => exists(db.select({ id: user.id }).from(user).where(eq(user.id, id)));

/** The actor's role was read when the request arrived. This reads it again at the moment of the change. */
export const isOwner = (db: Db, id: string) => exists(db.select({ id: user.id }).from(user).where(and(eq(user.id, id), eq(user.role, "owner"))));

/** Their role at the moment of the change needs two-step sign-in. */
export const mustHaveTwoStep = (db: Db, id: string) => exists(db.select({ id: user.id }).from(user).where(and(eq(user.id, id), inArray(user.role, [...TWO_STEP_ROLES]))));

/** An invite or reset link that still works. */
export const isOpen = (now: Date) => and(isNull(invites.usedAt), gt(invites.expiresAt, now));
