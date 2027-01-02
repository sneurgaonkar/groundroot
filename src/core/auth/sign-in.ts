// The session, setup, signing in and out, and changing your own password.
import { and, desc, eq, gt, isNull, ne, notExists, sql } from "drizzle-orm";
import { clearUnfinishedRestore } from "../../ops/restore.ts";
import { account, invites, jobs, session, sources, user, workspace } from "../../db/schema.ts";
import { endAssistantsOf } from "../../assistant/keys.ts";
import { connectedChat } from "../../connectors/notes.ts";
import { auditInsert } from "../audit.ts";
import { API } from "../contract.ts";
import { emailFingerprint } from "../crypto.ts";
import { AppError, defineErrors } from "../errors.ts";
import { needsTwoStep, route, type Route } from "../http.ts";
import { newId } from "../ids.ts";
import { takeTry } from "../limits.ts";
import { listModules } from "../modules.ts";
import { getWorkspace, showWorkspace } from "../settings.ts";
import { VERSION } from "../version.ts";
import { changeIf } from "./guard.ts";
import { refuseEasyPassword } from "./passwords.ts";
import { endCodeSteps, findCredential, forgetCookie, passwordTools, renewSession, requirePassword, returnTry, SESSION_IDLE, startSession } from "./session.ts";
import { isSetUp, requireSetupCode } from "./setup-code.ts";
import { forgetCodeTries } from "./two-step.ts";

defineErrors({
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
      if (!actor) return { setupNeeded: !(await isSetUp(db)), version: VERSION, person: null, workspace: null, modules: [], sampleLoaded: false, sampleMixed: false };
      const { id, name, email, role, twoStep } = actor;
      const person = { id, name, email, role, twoStep };
      // This route is public, so the rule about owners in http.ts doesn't reach it. Only what the setup page needs.
      if (needsTwoStep(actor)) return { setupNeeded: false, version: VERSION, person, workspace: showWorkspace(await getWorkspace(db), []), modules: [], sampleLoaded: false, sampleMixed: false };
      const [settings, chat, modules, sample] = await Promise.all([
        getWorkspace(db),
        connectedChat(db),
        listModules(db, actor.role),
        db.select({ mixed: sql<number>`exists(select 1 from sources s where s.route <> 'sample' and (exists(select 1 from leads r where r.source_id = s.id) or exists(select 1 from deals r where r.source_id = s.id) or exists(select 1 from daily_metrics r where r.source_id = s.id)))` })
          .from(sources).where(eq(sources.id, SAMPLE_SOURCE)),
      ]);
      return { setupNeeded: false, version: VERSION, person, workspace: showWorkspace(settings, chat), modules, sampleLoaded: sample.length > 0, sampleMixed: sample[0]?.mixed === 1 };
    },
  }),

  route({
    ...API.setup,
    handler: async (ctx) => {
      const { db, body } = ctx;
      await requireSetupCode(db, ctx.env, ctx.ipHash, body.setupCode);
      refuseEasyPassword(body.password, "password", [body.name, body.email, body.workspaceName]);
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
      const actorId = (await findCredential(db, { email: body.email }))?.userId ?? null;
      try {
        const { codeNeeded } = await startSession(ctx, body.email, body.password,
          [returnTry(db, addressKey), returnTry(db, accountKey)],
          [auditInsert(db, { actorId, action: "sign_in", result: "ok", ipHash })]);
        return { ok: true, codeNeeded };
      } catch (error) {
        if (error instanceof AppError && error.code === "sign_in_wrong") await auditInsert(db, { actorId, action: "sign_in", result: "refused", ipHash });
        throw error;
      }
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
        endCodeSteps(db, actor.id),
        ...endAssistantsOf(db, actor.id),
        auditInsert(db, { actorId: actor.id, action: "sign_out_everywhere", result: "ok", ipHash }),
      ]);
      forgetCookie(ctx);
      return { ok: true };
    },
  }),

  route({
    ...API.sessions,
    handler: async ({ db, actor }) => {
      const now = Date.now();
      const rows = await db.select({ id: session.id, createdAt: session.createdAt, updatedAt: session.updatedAt }).from(session)
        .where(and(eq(session.userId, actor.id), gt(session.expiresAt, new Date(now)), gt(session.updatedAt, new Date(now - SESSION_IDLE)))).orderBy(desc(session.updatedAt), session.id);
      return { sessions: rows.map(({ id, createdAt, updatedAt }) => ({ id, startedAt: createdAt.toISOString(), lastUsedAt: updatedAt.toISOString(), here: id === actor.sessionId })) };
    },
  }),

  route({
    ...API.endSession,
    handler: async (ctx) => {
      const { db, actor, body, params, ipHash } = ctx;
      // Otherwise whoever finds an open screen could throw its owner out everywhere else.
      await requirePassword(ctx, body.password, "session.end", "password");
      const target = and(eq(session.id, params.id!), eq(session.userId, actor.id));
      // Gone already, or someone else's: nothing to end, and nothing to tell.
      if ((await db.select({ id: session.id }).from(session).where(target)).length === 0) return { ok: true };
      await db.batch([db.delete(session).where(target), auditInsert(db, { actorId: actor.id, action: "session.end", result: "ok", ipHash })]);
      if (params.id === actor.sessionId) forgetCookie(ctx);
      return { ok: true };
    },
  }),

  route({
    ...API.changePassword,
    handler: async (ctx) => {
      const { db, actor, body, ipHash } = ctx;
      const old = await requirePassword(ctx, body.current, "password.change", "current");
      refuseEasyPassword(body.next, "next", [actor.name, actor.email, (await getWorkspace(db)).name]);
      const tools = await passwordTools(ctx);
      const renewed = await renewSession(ctx);
      const mine = and(eq(account.userId, actor.id), eq(account.providerId, "credential"));
      await changeIf(db, { password_moved: sql`exists ${db.select({ id: account.id }).from(account).where(and(mine, eq(account.password, old)))}` }, [
        db.update(account).set({ password: await tools.hash(body.next) }).where(mine),
        db.delete(session).where(and(eq(session.userId, actor.id), ne(session.id, actor.sessionId))),
        renewed.change,
        endCodeSteps(db, actor.id),
        ...endAssistantsOf(db, actor.id),
        forgetCodeTries(db, actor.id),
        db.delete(invites).where(and(eq(invites.userId, actor.id), isNull(invites.usedAt))),
        auditInsert(db, { actorId: actor.id, action: "password.change", targetKind: "person", targetId: actor.id, result: "ok", ipHash }),
      ]);
      renewed.send();
      return { ok: true };
    },
  }),
];
