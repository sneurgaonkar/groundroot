import type { Db } from "../db/index.ts";
import { auditEvents } from "../db/schema.ts";
import { newId } from "./ids.ts";

export type AuditEntry = {
  actorId: string | null;
  /** Such as "sign_in", "role.change", "invite.create", "backup.restore". */
  action: string;
  targetKind?: string;
  targetId?: string;
  result: "ok" | "refused" | "failed";
  ipHash?: string | null;
};

/**
 * Returns the insert without running it, so it can go in the same batch() as
 * the change it records: either both are saved or neither is. Never put a
 * name, an email or any typed text in it.
 */
export function auditInsert(db: Db, entry: AuditEntry) {
  return db.insert(auditEvents).values({ id: newId(), happenedAt: new Date(), ...entry });
}
