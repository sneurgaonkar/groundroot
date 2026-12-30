// "Your data": forget a person, take everything out, delete everything. For owners only.
import { and, desc, eq, isNull } from "drizzle-orm";
import { openConnector, type OpenConnector } from "../connectors/index.ts";
import { endAllAccess } from "../connectors/switch.ts";
import { auditInsert } from "../core/audit.ts";
import { API } from "../core/contract.ts";
import { forgetCookie } from "../core/auth/session.ts";
import { checkBoth } from "../core/auth/two-step.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { route, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { alerts, workspace } from "../db/schema.ts";
import { listFinished } from "../ops/backup.ts";
import { codeOf } from "../ops/errors.ts";
import { asStatement } from "../ops/tables.ts";
import { startErase } from "./erase.ts";
import { dropExports, exportState, findExport, openExport, startExport } from "./export.ts";
import { addPrints } from "./forgotten.ts";
import { candidates, printsOf, sweep, targetOf, type Target } from "./person.ts";

defineErrors({
  person_is_member: { status: 409, what: "This is someone who signs in to Groundroot, so nothing was removed.", next: "Open People and remove them there first. Then come back and forget them here." },
  workspace_name_wrong: { status: 400, what: "That isn't the company name this Groundroot has, so nothing was deleted.", next: "Type it exactly as it stands above the field." },
  forget_unfinished: { status: 500, what: "Something stopped us partway. Part of this person's data is still here.", next: "Press Forget this person again with the same details. It carries on and does nothing twice." },
});

/** Someone's account isn't a customer record. Removing it ends their sign-in, which is its own decision. */
async function refuseMembers(db: D1Database, { emails }: Target): Promise<void> {
  if (await db.prepare("SELECT 1 AS found FROM user WHERE lower(email) IN (SELECT value FROM json_each(?1)) LIMIT 1").bind(JSON.stringify(emails)).first()) throw new AppError("person_is_member");
}

const lookUp = route({
  ...API.lookUpPerson,
  handler: async ({ env, db, actor, body }) => {
    await takeTry(db, `look-up:${actor.id}`, 40);
    const [here] = await db.select().from(workspace);
    const found = await candidates(env, body);
    const target = await targetOf(env, body, found);
    await refuseMembers(env.DB, target);
    return {
      people: found.map(({ id, name, company, source, hasEmail, sure }) => ({ id, name, company, source, hasEmail, sure })),
      names: target.names,
      counts: await sweep(env, target, here!.timeZone, false),
      untraceable: (await env.DB.prepare("SELECT count(*) AS n FROM quotes WHERE utterance_id IS NULL").first<number>("n"))!,
    };
  },
});

const forget = route({
  ...API.forgetPerson,
  handler: async ({ env, db, actor, ipHash, body, waitUntil }) => {
    await takeTry(db, `forget:${actor.id}`, 20);
    const [here] = await db.select().from(workspace);
    const target = await targetOf(env, body);
    await refuseMembers(env.DB, target);
    // First of all the list, so that from here on nothing can bring them back.
    await env.DB.batch([
      ...addPrints(env.DB, await printsOf(env, target)),
      env.DB.prepare("DELETE FROM invites WHERE lower(email) IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(target.emails)),
      asStatement(env, auditInsert(db, { actorId: actor.id, action: "person.forget", targetKind: "person", result: "ok", ipHash })),
    ]);
    const work = (async () => {
      const counts = await sweep(env, target, here!.timeZone, true);
      await dropExports(env); // also one that began before we were done
      return counts;
    })();
    waitUntil(Promise.allSettled([work])); // it finishes even if the page is closed
    try {
      return { counts: await work };
    } catch (error) {
      throw codeOf(error) === "internal" ? new AppError("forget_unfinished") : error;
    }
  },
});

const view = route({
  ...API.yourData,
  handler: async ({ env, db }) => {
    const files = (await listFinished(env)).map((file) => file.uploaded.toISOString());
    const [restored] = await db.select({ madeAt: alerts.subject }).from(alerts).where(and(eq(alerts.kind, "backup_restored"), isNull(alerts.closedAt))).orderBy(desc(alerts.openedAt)).limit(1);
    return { export: await exportState(env, db), backups: { count: files.length, oldest: files.at(-1) ?? null }, restored: restored ?? null };
  },
});

/** The owner says that whoever was forgotten after the backup is forgotten again. */
const confirmRestored = route({
  ...API.confirmRestored,
  handler: async ({ db, actor, ipHash }) => {
    await takeTry(db, `restored:${actor.id}`, 20);
    await db.batch([
      db.update(alerts).set({ closedAt: new Date() }).where(and(eq(alerts.kind, "backup_restored"), isNull(alerts.closedAt))),
      auditInsert(db, { actorId: actor.id, action: "backup.restore_checked", targetKind: "backup", result: "ok", ipHash }),
    ]);
    return { ok: true };
  },
});

const start = route({
  ...API.startExport,
  handler: async ({ env, db, actor, ipHash }) => {
    await takeTry(db, `export:${actor.id}`, 5);
    // If one is running already, the person gets what they asked for.
    await startExport(env, db, { actorId: actor.id, ipHash });
    return { ok: true };
  },
});

const download = route({
  ...API.downloadExport,
  handler: async ({ env, db, actor, ipHash }) => {
    await takeTry(db, `export-download:${actor.id}`, 20);
    const found = await findExport(env);
    if (!found) throw new AppError("export_missing");
    const body = await openExport(env, found);
    await auditInsert(db, { actorId: actor.id, action: "export.download", targetKind: "export", targetId: found.id, result: "ok", ipHash });
    return new Response(body, { headers: { "content-type": "application/zip", "content-length": String(found.bytes), "content-disposition": `attachment; filename="groundroot-export-${found.readyAt.toISOString().slice(0, 10)}.zip"` } });
  },
});

/** Tests pass their own `open`, so nothing leaves the machine. */
export const eraseRoute = (open: OpenConnector) => route({
  ...API.deleteEverything,
  handler: async (ctx) => {
    const { env, db, actor, body, ipHash } = ctx;
    await takeTry(db, `erase:${actor.id}`, 5);
    const [here] = await db.select().from(workspace);
    if (body.workspaceName.trim() !== here!.name.trim()) throw new AppError("workspace_name_wrong", { workspaceName: "This isn't the same name." });
    await checkBoth(ctx, body, "workspace.delete");
    // While the keys are still here. A tool that doesn't answer is named, and stops nothing.
    const left = await endAllAccess({ env, db }, open);
    await startErase(env, db, { actorId: actor.id, ipHash });
    forgetCookie(ctx);
    return { left };
  },
});

export const yourDataRoutes: Route[] = [eraseRoute(openConnector), view, confirmRestored, start, download, lookUp, forget];
