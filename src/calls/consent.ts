// The owner's word that everyone on the company's calls is told and agrees.
// Groundroot can't check it, so it asks before the first transcript, writes
// down who said it and when, and lets nothing in without it.
import { and, eq, inArray, isNotNull, isNull, not, sql } from "drizzle-orm";
import { sealSettings, TOOLS } from "../connectors/index.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import type { Actor } from "../core/http.ts";
import type { Db } from "../db/index.ts";
import { jobs, sources, workspace } from "../db/schema.ts";
import { isDeleting, syncLock } from "../sync/index.ts";
import "./errors.ts";

type Context = { env: Env; db: Db; actor: Actor; ipHash: string };
const RECORDERS = Object.values(TOOLS).filter(({ objects }) => objects.includes("calls")).map(({ kind }) => kind);

export const consentGiven = async (db: Db): Promise<boolean> => (await db.select({ id: workspace.id }).from(workspace).where(isNotNull(workspace.callsConsentAt))).length > 0;

const note = ({ db, actor, ipHash }: Context, action: "calls.consent" | "calls.consent_withdraw") =>
  auditInsert(db, { actorId: actor.id, action, targetKind: "workspace", targetId: "workspace", result: "ok", ipHash });

/** Confirming twice keeps the first time and the first name. */
export async function confirmConsent(ctx: Context): Promise<void> {
  const { db, actor } = ctx;
  if (await consentGiven(db)) return;
  await changeIf(db, { no_access: isOwner(db, actor.id) }, [
    db.update(workspace).set({ callsConsentAt: new Date(), callsConsentBy: actor.id }).where(isNull(workspace.callsConsentAt)),
    note(ctx, "calls.consent"),
  ]);
}

/**
 * Nothing new comes in from this moment. The recorders are disconnected and
 * their keys forgotten, and a sync that is running loses its lock, so it can't
 * save the page it holds. What is stored stays until it expires.
 */
export async function withdrawConsent(ctx: Context): Promise<void> {
  const { env, db, actor } = ctx;
  if (!(await consentGiven(db))) return;
  const recorders = await db.select({ id: sources.id }).from(sources).where(and(inArray(sources.kind, RECORDERS), eq(sources.route, "direct")));
  const emptied = await Promise.all(recorders.map(async ({ id }) => ({ id, secretEncrypted: await sealSettings(env, id, {}) })));
  const locks = recorders.map(({ id }) => syncLock(id));
  await changeIf(db, { no_access: isOwner(db, actor.id) }, [
    db.update(workspace).set({ callsConsentAt: null, callsConsentBy: null }),
    ...emptied.map(({ id, secretEncrypted }) => db.update(sources).set({ status: "disconnected", secretEncrypted }).where(and(eq(sources.id, id), not(isDeleting(db, id))))),
    ...(locks.length > 0 ? [db.update(jobs).set({ lockToken: null, lockedUntil: null }).where(inArray(jobs.name, locks))] : []),
    note(ctx, "calls.consent_withdraw"),
  ]);
}

/** For the statements of a batch that brings something in. */
export const consentStands = sql`exists (select 1 from ${workspace} where ${workspace.callsConsentAt} is not null)`;
