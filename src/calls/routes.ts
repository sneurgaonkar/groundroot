import { eq } from "drizzle-orm";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { API } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { route, type Actor, type Route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import { workspace } from "../db/schema.ts";
import { confirmConsent, withdrawConsent } from "./consent.ts";
import { countOld } from "./expire.ts";
import { choicesFor, findCompanies, listCalls, matchCall, setCustomers, showCall, stateOfCalls } from "./list.ts";
import { deleteCall } from "./remove.ts";
import { previewCall, saveUpload } from "./upload.ts";
import { makeWriteUp, readWriteUp } from "./write-ups.ts";

/** Enough for a folder of calls at once, and far from what would fill the database. */
const FILES_PER_QUARTER = 120;
/** Each can cost a little AI. */
const WRITE_UPS_PER_QUARTER = 30;
const ok = { ok: true } as const;
const mayRead = (actor: Actor, readersSeeTranscripts: boolean) => actor.role !== "reader" || readersSeeTranscripts;
/** Why a call gives no quotes is for whoever works with them. */
const forRole = <T extends { leftOut: unknown }>(actor: Actor, one: T): T => (actor.role === "reader" ? { ...one, leftOut: null } : one);

export const callsRoutes: Route[] = [
  route({ ...API.callsState, handler: async ({ env, db }) => stateOfCalls({ env, workspace: await getWorkspace(db) }) }),
  route({ ...API.confirmConsent, handler: async (ctx) => { await confirmConsent(ctx); return ok; } }),
  route({ ...API.withdrawConsent, handler: async (ctx) => { await withdrawConsent(ctx); return ok; } }),
  route({ ...API.olderCalls, handler: async ({ env, query }) => ({ calls: await countOld(env, Number(query.days), new Date()) }) }),
  route({
    ...API.keepCalls,
    handler: async ({ db, actor, body, ipHash }) => {
      await changeIf(db, { no_access: isOwner(db, actor.id) }, [
        db.update(workspace).set({ transcriptDays: body.days }).where(eq(workspace.id, "workspace")),
        auditInsert(db, { actorId: actor.id, action: "calls.keep", targetKind: "workspace", targetId: "workspace", result: "ok", ipHash }),
      ]);
      return ok;
    },
  }),

  route({
    ...API.previewCall,
    handler: async (ctx) => {
      await takeTry(ctx.db, `call-preview:${ctx.actor.id}`, FILES_PER_QUARTER);
      if (!(await getWorkspace(ctx.db)).callsConsentAt) throw new AppError("calls_no_consent");
      return previewCall(ctx, ctx.body);
    },
  }),
  route({
    ...API.saveCall,
    handler: async (ctx) => {
      await takeTry(ctx.db, `call-upload:${ctx.actor.id}`, FILES_PER_QUARTER);
      return saveUpload(ctx, ctx.body);
    },
  }),
  route({ ...API.findCompanies, handler: async ({ env, body }) => findCompanies(env, body.search) }),

  route({ ...API.calls, handler: async ({ env, db, actor, query }) => {
    const list = await listCalls(env, query, mayRead(actor, (await getWorkspace(db)).readersSeeTranscripts));
    return { ...list, calls: list.calls.map((one) => forRole(actor, one)) };
  } }),
  route({ ...API.callDetail, handler: async ({ env, db, actor, params, query }) => {
    const shown = await showCall(env, params.id, Number(query.after ?? 0), mayRead(actor, (await getWorkspace(db)).readersSeeTranscripts));
    return { ...shown, call: forRole(actor, shown.call) };
  } }),
  route({ ...API.callWriteUp, handler: async ({ env, db, actor, params }) => {
    const workspace = await getWorkspace(db);
    return { writeUp: mayRead(actor, workspace.readersSeeTranscripts) ? await readWriteUp({ env, db, workspace, now: new Date(), role: actor.role }, params.id!) : null };
  } }),
  route({ ...API.writeUpCall, handler: async ({ env, db, actor, params, ipHash }) => {
    await takeTry(db, `call-write-up:${actor.id}`, WRITE_UPS_PER_QUARTER);
    return { writeUp: await makeWriteUp({ env, db, workspace: await getWorkspace(db), now: new Date(), role: actor.role }, params.id!, { id: actor.id, ipHash }) };
  } }),
  route({ ...API.callChoices, handler: async ({ env, params, query }) => choicesFor(env, params.id, query.company) }),
  route({ ...API.matchCall, handler: async (ctx) => { await matchCall(ctx, ctx.params.id, ctx.body); return ok; } }),
  route({ ...API.setCustomers, handler: async (ctx) => { await setCustomers(ctx, ctx.params.id, ctx.body.customers); return ok; } }),
  route({
    ...API.deleteCall,
    handler: async (ctx) => {
      // It looks through every answer and document for copied words.
      await takeTry(ctx.db, `call-delete:${ctx.actor.id}`, 60);
      await deleteCall(ctx, ctx.params.id!, (await getWorkspace(ctx.db)).timeZone, new Date());
      return ok;
    },
  }),
];
