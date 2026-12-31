// Turning the copy to BigQuery on and off, for owners only. The work itself
// runs in the background: see run.ts.
import { and, eq, isNull, notExists, sql } from "drizzle-orm";
import { accountEmail, tidyGoogleKey } from "../connectors/google/key.ts";
import { projectOf } from "../connectors/warehouse/bigquery.ts";
import { TryAgain } from "../connectors/types.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { requirePassword } from "../core/auth/session.ts";
import { API, type Returns } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { route, type Route, type SignedIn } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import { takeTry } from "../core/limits.ts";
import type { Db } from "../db/index.ts";
import { jobs, sources } from "../db/schema.ts";
import { openBigQuery, type CopyLake, type CopyPlaceOf } from "./bigquery.ts";
import { COPY, LATE_HOURS, noteCopyDue, startCopy } from "./run.ts";
import { COPY_KIND, findCopy, labelOf, openCopy, placeOf, readsWith, sealCopy, type CopySetup } from "./store.ts";

type Ctx = SignedIn<unknown, unknown>;
const audit = ({ db, actor, ipHash }: Ctx, action: string, targetId: string, result: "ok" | "failed" = "ok") => auditInsert(db, { actorId: actor.id, action, targetKind: "source", targetId, result, ipHash });
const hour = 60 * 60_000;

/** How the copy stands, in words for the page. It never opens the key for the page, only the two choices beside it. */
export async function copyState(env: Pick<Env, "ENCRYPTION_SECRET">, db: Db, now = new Date()): Promise<Returns<"copyOut">> {
  const [copy, [job]] = await Promise.all([openCopy(env, db), db.select().from(jobs).where(eq(jobs.name, COPY))]);
  if (!copy || (copy.setup === null && copy.row.allowedActions.length === 0)) return { state: "off", running: false, dataset: null, location: null, people: false, quotes: false, tables: 0, lastOkAt: null, late: false, problem: null };
  const { row, setup } = copy;
  const state = setup === null ? "off" : row.writesOn ? "on" : "removing";
  const running = state !== "off" && job?.lockedUntil !== null && job?.lockedUntil !== undefined && job.lockedUntil > now;
  const code = running ? null : job?.lockToken ? "copy_no_answer" : job?.lastErrorCode;
  const problem = state !== "off" && code ? new AppError(code) : null;
  return {
    state, running, dataset: row.label, location: setup?.location ?? null, people: setup?.people ?? false, quotes: setup?.quotes ?? false, tables: row.allowedActions.length,
    lastOkAt: row.lastOkAt?.toISOString() ?? null, late: state === "on" && row.lastOkAt !== null && now.getTime() - row.lastOkAt.getTime() > LATE_HOURS * hour,
    problem: problem && { what: problem.what, next: problem.next },
  };
}

/** "Slow down" and "no answer" become words a person can act on, and a refusal goes in the activity log. */
async function tried<T>(ctx: Ctx, action: string, id: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AppError || error instanceof TryAgain) await audit(ctx, action, id, "failed").run();
    throw error instanceof TryAgain ? new AppError("tool_no_answer") : error;
  }
}

/** The pasted file, if it may be used for the copy and for nothing else. */
async function ownKey({ env, db }: Ctx, pasted: string): Promise<string> {
  const key = tidyGoogleKey(pasted);
  projectOf(key);
  if (await readsWith(env, db, accountEmail(key)!)) throw new AppError("copy_same_key", { key: "Use the key of another service account." });
  return key;
}

/** Tests pass their own, so nothing leaves the machine. */
export function buildCopyRoutes({ open = openBigQuery }: { open?: (place: CopyPlaceOf) => CopyLake } = {}): Route[] {
  return [
    route({ ...API.copyOut, handler: ({ env, db }) => copyState(env, db) }),

    route({
      ...API.turnOnCopy,
      handler: async (ctx) => {
        const { env, db, body } = ctx;
        await takeTry(db, `copy-on:${ctx.actor.id}`, 20);
        await requirePassword(ctx, body.password, "copy_out.on", "password");
        const key = await ownKey(ctx, body.key);
        // Its row is there before the dataset is, so that a second try finds its own mark on it.
        let row = await findCopy(db);
        if (!row) {
          const none = notExists(db.select({ id: sources.id }).from(sources).where(eq(sources.kind, COPY_KIND)));
          await changeIf(db, { no_access: isOwner(db, ctx.actor.id), copy_state_changed: none }, [db.insert(sources).values({ id: newId(), kind: COPY_KIND, route: "direct", label: "BigQuery", status: "disconnected", allowedActions: [] })]);
          row = (await findCopy(db))!;
        }
        const { id } = row;
        if (row.writeSecretEncrypted !== null) throw new AppError("copy_state_changed");
        const setup: CopySetup = { key, dataset: body.dataset, location: body.location, people: body.people, quotes: body.quotes };
        const place = placeOf(id, setup);
        const label = labelOf(place);
        const there = await tried(ctx, "copy_out.on", id, async () => { const lake = open(place); await lake.prepare(); return lake.tables(); });
        await changeIf(db, { no_access: isOwner(db, ctx.actor.id), copy_state_changed: sql`exists (select 1 from sources where id = ${id} and write_secret_encrypted is null)` }, [
          db.update(sources).set({ writesOn: true, writeSecretEncrypted: await sealCopy(env, id, setup), label, status: "connected", allowedActions: there, lastOkAt: row.label === label ? row.lastOkAt : null }).where(eq(sources.id, id)),
          noteCopyDue(db), audit(ctx, "copy_out.on", id),
        ]);
        await startCopy(env, db);
        return { ok: true };
      },
    }),

    route({
      ...API.changeCopy,
      handler: async (ctx) => {
        const { env, db, body } = ctx;
        await takeTry(db, `copy-on:${ctx.actor.id}`, 20);
        await requirePassword(ctx, body.password, "copy_out.change", "password");
        const copy = await openCopy(env, db);
        if (!copy?.setup || !copy.row.writesOn) throw new AppError("copy_state_changed");
        const { row, setup } = copy;
        const next: CopySetup = { ...setup, people: body.people, quotes: body.quotes, ...(body.key && { key: await ownKey(ctx, body.key) }) };
        if (body.key) {
          if (projectOf(next.key) !== projectOf(setup.key)) throw new AppError("copy_other_project", { key: "Use a key from the project of the dataset." });
          await tried(ctx, "copy_out.change", row.id, () => open(placeOf(row.id, next)).check());
        }
        await changeIf(db, { no_access: isOwner(db, ctx.actor.id), copy_state_changed: sql`exists (select 1 from sources where id = ${row.id} and writes_on = 1 and write_secret_encrypted = ${row.writeSecretEncrypted})` }, [
          db.update(sources).set({ writeSecretEncrypted: await sealCopy(env, row.id, next) }).where(eq(sources.id, row.id)),
          noteCopyDue(db), audit(ctx, "copy_out.change", row.id),
        ]);
        await startCopy(env, db);
        return { ok: true };
      },
    }),

    route({
      ...API.copyNow,
      handler: async (ctx) => {
        const { env, db } = ctx;
        await takeTry(db, `copy-now:${ctx.actor.id}`, 10);
        const row = await findCopy(db);
        if (!row?.writeSecretEncrypted) throw new AppError("copy_state_changed");
        await db.batch([noteCopyDue(db), audit(ctx, "copy_out.start", row.id)]);
        if (!(await startCopy(env, db))) throw new AppError("copy_not_started");
        return { ok: true };
      },
    }),

    route({
      ...API.turnOffCopy,
      handler: async (ctx) => {
        const { env, db, body } = ctx;
        const row = await findCopy(db);
        if (!row?.writeSecretEncrypted) throw new AppError("copy_state_changed");
        const remove = body.tables === "delete";
        await changeIf(db, { no_access: isOwner(db, ctx.actor.id) }, [
          // Without the key, a run that is under way stops at its next step.
          db.update(sources).set({ writesOn: false, status: "disconnected", ...(!remove && { writeSecretEncrypted: null }) }).where(eq(sources.id, row.id)),
          ...(remove ? [noteCopyDue(db)] : [db.update(jobs).set({ lastDueKey: null, lastErrorCode: null, failuresInARow: 0 }).where(and(eq(jobs.name, COPY), isNull(jobs.lockToken)))]),
          audit(ctx, remove ? "copy_out.delete" : "copy_out.off", row.id),
        ]);
        if (remove) await startCopy(env, db);
        return { ok: true };
      },
    }),
  ];
}
export const copyOutRoutes: Route[] = buildCopyRoutes();
