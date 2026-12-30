// Who is who: which owner in the CRM is which person here. The same email says
// so by itself, compared as one-way fingerprints. An owner of the workspace can
// choose someone else, and that choice counts instead of the email.
import { eq, exists, sql } from "drizzle-orm";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner, personExists } from "../core/auth/guard.ts";
import { emailFingerprint } from "../core/crypto.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Returns } from "../core/contract.ts";
import type { Db } from "../db/index.ts";
import { owners, SAMPLE_PREFIX, user } from "../db/schema.ts";

defineErrors({
  owner_link_person: { status: 409, what: "That person isn't in this workspace any more.", next: "Reload the page and pick someone else." },
});

type Where = { env: Pick<Env, "ENCRYPTION_SECRET">; db: Db };
export type CrmOwner = { id: string; name: string | null; isActive: boolean; personId: string | null; how: "email" | "chosen" | null; emailHash: string | null };

/** Everyone who owns something in the CRM, with who they are here. `sample`: of the made-up company, or of the real ones. */
export async function readOwners({ env, db }: Where, sample: boolean): Promise<{ owners: CrmOwner[]; people: { id: string; name: string }[] }> {
  const [rows, people] = await db.batch([
    db.select({ id: owners.id, name: owners.name, isActive: owners.isActive, userId: owners.userId, emailHash: owners.emailHash }).from(owners)
      .where(sql`(${owners.id} glob ${`${SAMPLE_PREFIX}*`}) = ${sample ? 1 : 0}`).orderBy(sql`lower(${owners.name})`, owners.id),
    db.select({ id: user.id, name: user.name, email: user.email }).from(user).orderBy(sql`lower(${user.name})`, user.id),
  ]);
  const byEmail = new Map(await Promise.all(people.map(async ({ id, email }) => [await emailFingerprint(env.ENCRYPTION_SECRET, email), id] as const)));
  return {
    owners: rows.map(({ userId, ...one }) => {
      const same = one.emailHash === null ? undefined : byEmail.get(one.emailHash);
      return { ...one, personId: userId ?? same ?? null, how: userId ? "chosen" : same ? "email" : null };
    }),
    people: people.map(({ id, name }) => ({ id, name })),
  };
}

export const ownNumbers = (all: readonly CrmOwner[], personId: string): string[] => all.filter((one) => one.personId === personId).map((one) => one.id);
export const nameOfOwner = (one: Pick<CrmOwner, "name">): string => one.name ?? "Someone without a name";

export async function showOwners(where: Where, sample: boolean): Promise<Pick<Returns<"followupSetup">, "owners" | "people">> {
  const { owners, people } = await readOwners(where, sample);
  return { people, owners: owners.map((one) => ({ id: one.id, name: nameOfOwner(one), isActive: one.isActive, personId: one.personId, how: one.how })) };
}

export async function linkOwner(db: Db, ownerId: string, personId: string | null, by: { id: string; ipHash: string }): Promise<void> {
  const [now] = await db.select({ userId: owners.userId }).from(owners).where(eq(owners.id, ownerId));
  if (!now) throw new AppError("not_found");
  if (now.userId === personId) return;
  await changeIf(db, { no_access: isOwner(db, by.id), not_found: exists(db.select({ id: owners.id }).from(owners).where(eq(owners.id, ownerId))), ...(personId && { owner_link_person: personExists(db, personId) }) }, [
    db.update(owners).set({ userId: personId }).where(eq(owners.id, ownerId)),
    auditInsert(db, { actorId: by.id, action: "followup.link", targetKind: "crm_owner", targetId: ownerId, result: "ok", ipHash: by.ipHash }),
  ]);
}
