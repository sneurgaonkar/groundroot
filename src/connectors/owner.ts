// What the routes for owners share.
import type { SQL } from "drizzle-orm";
import { auditInsert } from "../core/audit.ts";
import { isOwner } from "../core/auth/guard.ts";
import { AppError } from "../core/errors.ts";
import type { SignedIn } from "../core/http.ts";
import { TryAgain } from "./types.ts";

export type Ctx = SignedIn<unknown, unknown>;
export const audit = ({ db, actor, ipHash }: Ctx, action: string, targetId?: string, result: "ok" | "failed" = "ok") =>
  auditInsert(db, { actorId: actor.id, action, targetKind: "source", targetId, result, ipHash });
export const byOwner = ({ db, actor }: Ctx): { no_access: SQL } => ({ no_access: isOwner(db, actor.id) });

/** "Slow down" and "no answer" become words a person can act on. */
export async function ask<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof TryAgain) throw new AppError("tool_no_answer");
    throw error;
  }
}
