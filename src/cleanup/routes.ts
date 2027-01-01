// Clean-up's routes. Approving saves what a person saw and chose. The change
// itself is made in the background by work.ts, through hubspot.ts.
import { and, eq, exists, inArray, isNull, not, notExists, sql } from "drizzle-orm";
import { mayEdit, personOf } from "../brain/person.ts";
import { openSettings } from "../connectors/index.ts";
import { TryAgain, type SourceRow } from "../connectors/types.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { requirePassword } from "../core/auth/session.ts";
import { API } from "../core/contract.ts";
import { addDays, instantOf, localDay } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import { route, type Route, type SignedIn } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import type { Db } from "../db/index.ts";
import { proposals, sources } from "../db/schema.ts";
import { findProposals } from "./find.ts";
import { sealWriteKey, tryWriteKey } from "./hubspot.ts";
import { WRITABLE } from "./kinds.ts";
import { undoable } from "./read.ts";
import { startWork } from "./work.ts";

type Ctx = SignedIn<unknown, unknown>;
const audit = ({ db, actor, ipHash }: Ctx, action: string, targetKind: string, targetId?: string, result: "ok" | "failed" = "ok") => auditInsert(db, { actorId: actor.id, action, targetKind, targetId, result, ipHash });
const listed = (ids: string[]) => sql`${proposals.id} in (select value from json_each(${JSON.stringify(ids)}))`;
/** A date further away than this is a typing mistake. */
const YEARS_AHEAD = 5;

/** The connection can be written to at this moment. */
const writes = (db: Db) => exists(db.select({ id: sources.id }).from(sources).where(and(eq(sources.id, proposals.connectionId), eq(sources.kind, "hubspot"), eq(sources.route, "direct"), eq(sources.status, "connected"), eq(sources.writesOn, true))));

/** The one connection that changes can be allowed for. */
async function hubspotSource(db: Db, id: string): Promise<SourceRow> {
  const [source] = await db.select().from(sources).where(and(eq(sources.id, id), eq(sources.kind, "hubspot")));
  if (!source) throw new AppError("not_found");
  return source;
}

export const cleanupRoutes: Route[] = [
  route({
    ...API.lookAgain,
    handler: async (ctx) => {
      await takeTry(ctx.db, `cleanup-look:${ctx.actor.id}`, 20);
      const added = await findProposals({ env: ctx.env, db: ctx.db, workspace: await getWorkspace(ctx.db), now: new Date() });
      await audit(ctx, "cleanup.look", "proposals").run();
      return { added };
    },
  }),

  route({
    ...API.approveChanges,
    handler: async (ctx) => {
      const { env, db, body: { changes } } = ctx;
      await takeTry(db, `cleanup-approve:${ctx.actor.id}`, 30);
      const now = new Date();
      const { timeZone } = await getWorkspace(db);
      const today = localDay(now, timeZone);
      if (new Set(changes.map(({ id }) => id)).size !== changes.length) throw new AppError("bad_input");
      const wrong = changes.findIndex(({ to }) => to < today || to > addDays(today, YEARS_AHEAD * 366));
      if (wrong >= 0) throw new AppError("bad_input", { [`changes.${wrong}.to`]: "Enter a day from today on, at most five years ahead." });
      const batch = newId();
      // Noon, so that it is the same day in every time zone nearby, whichever one HubSpot shows it in.
      const list = JSON.stringify(changes.map(({ id, was, to }) => ({ id, was, to: instantOf(to, "12:00", timeZone).toISOString() })));
      const seen = db.select({ n: sql`count(*)` }).from(proposals).innerJoin(sql`json_each(${list}) as j`, sql`j.value ->> 'id' = ${proposals.id}`);
      const good = and(eq(proposals.status, "open"), eq(proposals.field, "closedate"), inArray(proposals.kind, [...WRITABLE]), sql`${proposals.oldValue} is (j.value ->> 'was')`);
      await changeIf(db, {
        no_access: mayEdit(db, personOf(ctx)),
        cleanup_off: notExists(db.select({ id: proposals.id }).from(proposals).where(and(listed(changes.map(({ id }) => id)), not(writes(db))))),
        cleanup_list_changed: sql`${seen.where(good)} = ${changes.length}`,
      }, [
        db.update(proposals).set({
          status: "approved", batchId: batch, decidedBy: ctx.actor.id, decidedAt: now, errorCode: null, appliedAt: null, undoneAt: null,
          newValue: sql`(select j.value ->> 'to' from json_each(${list}) j where j.value ->> 'id' = ${proposals.id})`,
        }).where(listed(changes.map(({ id }) => id))),
        audit(ctx, "cleanup.approve", "batch", batch),
      ]);
      await startWork(env, db, now);
      return { batch };
    },
  }),

  route({
    ...API.stopChanges,
    handler: async (ctx) => {
      await changeIf(ctx.db, { no_access: mayEdit(ctx.db, personOf(ctx)) }, [
        // One that may have left already isn't touched. The work finds out where it stands.
        ctx.db.update(proposals).set({ status: "failed", errorCode: "cleanup_stopped" }).where(and(eq(proposals.status, "approved"), isNull(proposals.appliedAt))),
        audit(ctx, "cleanup.stop", "proposals"),
      ]);
    },
  }),

  route({
    ...API.undoChanges,
    handler: async (ctx) => {
      const { env, db, body: { ids } } = ctx;
      await takeTry(db, `cleanup-undo:${ctx.actor.id}`, 60);
      const now = new Date();
      const those = and(listed(ids), undoable);
      await changeIf(db, {
        no_access: mayEdit(db, personOf(ctx)),
        cleanup_nothing_to_undo: exists(db.select({ id: proposals.id }).from(proposals).where(those)),
        cleanup_off: notExists(db.select({ id: proposals.id }).from(proposals).where(and(those, not(writes(db))))),
      }, [
        db.update(proposals).set({ status: "failed", errorCode: "cleanup_stopped" }).where(and(listed(ids), eq(proposals.status, "approved"), isNull(proposals.appliedAt))),
        db.update(proposals).set({ status: "applied", undoneAt: now, decidedBy: ctx.actor.id, decidedAt: now, errorCode: null }).where(those),
        audit(ctx, "cleanup.undo", "proposals"),
      ]);
      await startWork(env, db, now);
    },
  }),

  route({
    ...API.sortProposals,
    handler: async (ctx) => {
      const { db, body: { ids, as } } = ctx;
      const now = new Date();
      const open = and(listed(ids), eq(proposals.status, "open"));
      // Back on the list: anything that is over, but never one whose change is in HubSpot, or may be.
      const over = and(listed(ids), sql`(${proposals.status} in ('dismissed', 'undone') or (${proposals.status} = 'failed' and ${proposals.appliedAt} is null) or (${proposals.status} = 'applied' and ${proposals.batchId} is null))`);
      await changeIf(db, { no_access: mayEdit(db, personOf(ctx)) }, [
        as === "open"
          ? db.update(proposals).set({
              status: "open", batchId: null, decidedBy: null, decidedAt: null, appliedAt: null, undoneAt: null, errorCode: null,
              newValue: sql`iif(${proposals.field} = 'closedate', null, ${proposals.newValue})`,
              oldValue: sql`iif(${proposals.field} = 'closedate', (select d.close_date from deals d where d.id = ${proposals.recordRef}), ${proposals.oldValue})`,
            }).where(over)
          // "Applied" without a batch means that a person did it in the tool.
          : db.update(proposals).set({ status: as === "done" ? "applied" : "dismissed", decidedBy: ctx.actor.id, decidedAt: now }).where(open),
        audit(ctx, "cleanup.sort", "proposals"),
      ]);
    },
  }),

  route({
    ...API.allowChanges,
    handler: async (ctx) => {
      const { env, db, params, body } = ctx;
      const source = await hubspotSource(db, params.id!);
      await requirePassword(ctx, body.password, "cleanup.writes_on", "password");
      if (source.route !== "direct" || source.status !== "connected") throw new AppError("cleanup_no_tool");
      if ((await openSettings(env, source)).key === body.key) throw new AppError("cleanup_same_key", { key: "Paste the second key, not the one that reads." });
      try {
        await tryWriteKey(db, source.id, body.key);
      } catch (error) {
        await audit(ctx, "cleanup.writes_on", "source", source.id, "failed").run();
        throw error instanceof TryAgain ? new AppError("tool_no_answer") : error;
      }
      await changeIf(db, {
        no_access: isOwner(db, ctx.actor.id),
        connection_changed: exists(db.select({ id: sources.id }).from(sources).where(and(eq(sources.id, source.id), eq(sources.status, "connected"), eq(sources.route, "direct"), eq(sources.secretEncrypted, source.secretEncrypted!)))),
      }, [
        db.update(sources).set({ writeSecretEncrypted: await sealWriteKey(env, source.id, body.key), writesOn: true }).where(eq(sources.id, source.id)),
        audit(ctx, "cleanup.writes_on", "source", source.id),
      ]);
    },
  }),

  route({
    ...API.endChanges,
    handler: async (ctx) => {
      const { db, params } = ctx;
      const source = await hubspotSource(db, params.id!);
      await changeIf(db, { no_access: isOwner(db, ctx.actor.id) }, [
        db.update(sources).set({ writesOn: false, writeSecretEncrypted: null }).where(eq(sources.id, source.id)),
        audit(ctx, "cleanup.writes_off", "source", source.id),
      ]);
    },
  }),
];
