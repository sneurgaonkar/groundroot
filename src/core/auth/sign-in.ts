// The session, setup, signing in and out, and changing your own password.
import { and, eq, isNull, ne, notExists, sql } from "drizzle-orm";
import { clearUnfinishedRestore } from "../../ops/restore.ts";
import { account, invites, jobs, session, sources, user, workspace } from "../../db/schema.ts";
import { auditInsert } from "../audit.ts";
import { API } from "../contract.ts";
import { emailFingerprint } from "../crypto.ts";
import { AppError, defineErrors } from "../errors.ts";
import { route, type Route } from "../http.ts";
import { newId } from "../ids.ts";
import { takeTry } from "../limits.ts";
import { listModules } from "../modules.ts";
import { getWorkspace, showWorkspace } from "../settings.ts";
import { VERSION } from "../version.ts";
import { changeIf } from "./guard.ts";
import { findCredential, forgetCookie, passwordTools, returnTry, startSession } from "./session.ts";
import { isSetUp, requireSetupCode } from "./setup-code.ts";

defineErrors({
  password_wrong: { status: 400, what: "Your current password isn't right, so nothing was changed.", next: "Type the password you signed in with, or ask an owner for a password reset link." },
  password_moved: { status: 409, what: "Your password was changed somewhere else a moment ago.", next: "Sign in again with the new password." },
});

const FAILED_PER_ACCOUNT = 10;
/** Higher, because a whole office can share one address. */
const FAILED_PER_ADDRESS = 50;
const SAMPLE_SOURCE = "smp_source";

export const signInRoutes: Route[] = [
  route({
    ...API.session,
    handler: async ({ db, actor }) => {
      if (!actor) return { setupNeeded: !(await isSetUp(db)), version: VERSION, person: null, workspace: null, modules: [], sampleLoaded: false };
      const [settings, modules, sample] = await Promise.all([
        getWorkspace(db),
        listModules(db, actor.role),
        db.select({ id: sources.id }).from(sources).where(eq(sources.id, SAMPLE_SOURCE)),
      ]);
      const { id, name, email, role } = actor;
      return { setupNeeded: false, version: VERSION, person: { id, name, email, role }, workspace: showWorkspace(settings), modules, sampleLoaded: sample.length > 0 };
    },
  }),

  route({
    ...API.setup,
    handler: async (ctx) => {
      const { db, body } = ctx;
      await requireSetupCode(db, ctx.env, ctx.ipHash, body.setupCode);
      const userId = newId();
      const password = await (await passwordTools(ctx)).hash(body.password);
      // A restore that died partway leaves its row, and old accounts that must not be able to sign in here.
      const restoring = db.select({ id: jobs.id }).from(jobs).where(eq(jobs.name, "restore"));
      const anyone = db.select({ id: user.id }).from(user);
      if ((await restoring).length > 0 || (await anyone.limit(1)).length > 0) await clearUnfinishedRestore(ctx.env);
      // Checked again inside the batch: of two people setting up at once, or a setup and a restore, only one gets through.
      await changeIf(db, {
        setup_done: notExists(db.select({ id: workspace.id }).from(workspace)),
        restore_running: and(notExists(restoring), notExists(db.select({ id: user.id }).from(user)))!,
      }, [
        db.insert(workspace).values({ id: "workspace", name: body.workspaceName, timeZone: body.timeZone, fiscalYearStartMonth: body.fiscalYearStartMonth }),
        db.insert(user).values({ id: userId, name: body.name, email: body.email, role: "owner" }),
        db.insert(account).values({ id: newId(), accountId: userId, providerId: "credential", userId, password }),
        auditInsert(db, { actorId: userId, action: "setup", targetKind: "person", targetId: userId, result: "ok", ipHash: ctx.ipHash }),
      ]);
      await startSession(ctx, body.email, body.password);
      return { ok: true };
    },
  }),

  route({
    ...API.signIn,
    handler: async (ctx) => {
      const { db, body, ipHash } = ctx;
      const addressKey = `sign_in:address:${ipHash}`;
      const accountKey = `sign_in:account:${await emailFingerprint(ctx.env.ENCRYPTION_SECRET, body.email)}`;
      // Counted before the password is checked, so that tries sent all at once can't get past the limit.
      // Tries over the limit aren't put in the audit log: it can't be trimmed, and a stranger could fill it.
      await takeTry(db, addressKey, FAILED_PER_ADDRESS);
      await takeTry(db, accountKey, FAILED_PER_ACCOUNT);

      // Looked up for the audit log whether or not the account exists, so both take the same steps.
      const actorId = (await findCredential(db, body.email))?.userId ?? null;
      try {
        await startSession(ctx, body.email, body.password, [
          returnTry(db, addressKey),
          returnTry(db, accountKey),
          auditInsert(db, { actorId, action: "sign_in", result: "ok", ipHash }),
        ]);
      } catch (error) {
        if (error instanceof AppError && error.code === "sign_in_wrong") await auditInsert(db, { actorId, action: "sign_in", result: "refused", ipHash });
        throw error;
      }
      return { ok: true };
    },
  }),

  route({
    ...API.signOut,
    handler: async (ctx) => {
      const { db, actor, ipHash } = ctx;
      await db.batch([
        db.delete(session).where(eq(session.id, actor.sessionId)),
        auditInsert(db, { actorId: actor.id, action: "sign_out", result: "ok", ipHash }),
      ]);
      forgetCookie(ctx);
      return { ok: true };
    },
  }),

  route({
    ...API.signOutEverywhere,
    handler: async (ctx) => {
      const { db, actor, ipHash } = ctx;
      await db.batch([
        db.delete(session).where(eq(session.userId, actor.id)),
        auditInsert(db, { actorId: actor.id, action: "sign_out_everywhere", result: "ok", ipHash }),
      ]);
      forgetCookie(ctx);
      return { ok: true };
    },
  }),

  route({
    ...API.changePassword,
    handler: async (ctx) => {
      const { db, actor, body, ipHash } = ctx;
      await takeTry(db, `password:${actor.id}`, FAILED_PER_ACCOUNT);
      const tools = await passwordTools(ctx);
      const old = (await findCredential(db, actor.email))?.password;
      if (!old || !(await tools.verify({ hash: old, password: body.current }))) {
        await auditInsert(db, { actorId: actor.id, action: "password.change", result: "refused", ipHash });
        throw new AppError("password_wrong", { current: "That isn't your current password." });
      }
      const mine = and(eq(account.userId, actor.id), eq(account.providerId, "credential"));
      await changeIf(db, { password_moved: sql`exists ${db.select({ id: account.id }).from(account).where(and(mine, eq(account.password, old)))}` }, [
        db.update(account).set({ password: await tools.hash(body.next) }).where(mine),
        db.delete(session).where(and(eq(session.userId, actor.id), ne(session.id, actor.sessionId))),
        db.delete(invites).where(and(eq(invites.userId, actor.id), isNull(invites.usedAt))),
        auditInsert(db, { actorId: actor.id, action: "password.change", targetKind: "person", targetId: actor.id, result: "ok", ipHash }),
      ]);
      return { ok: true };
    },
  }),
];
