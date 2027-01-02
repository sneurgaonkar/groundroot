// Routines are made, changed and run once by hand here, and words become a form.
// Versions, switching and removing are the same as for a rule, in routes.ts.
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { AskModel } from "../ai/index.ts";
import type { Answer } from "../ask/answer.ts";
import { seenNow } from "../ask/seen.ts";
import { mayEdit, personOf } from "../brain/person.ts";
import { connectedChat } from "../connectors/index.ts";
import { isEvent, type Routine } from "../core/api/routines.ts";
import { changeIf } from "../core/auth/guard.ts";
import { originOf } from "../core/auth/session.ts";
import { chatNames } from "../core/chat.ts";
import { API, answerView } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { route, type Route, type SignedIn } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import { takeTry } from "../core/limits.ts";
import { openPages } from "../core/modules.ts";
import { getWorkspace } from "../core/settings.ts";
import { automationRuns, automations, outputs } from "../db/schema.ts";
import { findHappenings, type Found } from "./find.ts";
import { checkPlace, readPlaces } from "./places.ts";
import { asTrigger, readRoutine, routineColumns, routineVersion, ROUTINE } from "./routine.ts";
import { MODULE, RESULT, RESULT_BY_HAND, resultBody, runByHand, type Setting } from "./routine-run.ts";
import { audit, dropVersions, dropWaiting, find, MOST, saveVersion } from "./routes.ts";
import { readNames } from "./rules.ts";
import { fit, readWords } from "./say.ts";

/** In a quarter of an hour. Each asks the AI. */
const WORDS = 20, RUNS = 10;
const TRY_DAYS = 30, DAY = 24 * 60 * 60_000;

/** The place looked at again, and no names where nothing leaves. */
const checked = async (ctx: Pick<Setting, "env" | "db">, one: Routine): Promise<Routine> => (one.to.to === "draft" ? { ...one, names: false } : { ...one, to: await checkPlace(ctx, one.to) });

/** Whoever changes it makes it theirs: from then on it sees what their role sees. Otherwise someone could write an instruction that reads with the role of another person. */
export async function changeRoutine(ctx: SignedIn<unknown, unknown>, id: string, asked: Routine, action: string): Promise<void> {
  const { db, actor, request } = ctx;
  const row = await find(db, id);
  if (row.mode !== "routine") throw new AppError("not_found");
  const one = await checked(ctx, asked), columns = routineColumns(one, originOf(request), (await getWorkspace(db)).currency);
  await changeIf(db, { no_access: mayEdit(db, personOf(ctx)), automation_changed: sql`exists (select 1 from automations where id = ${id} and updated_at = ${row.updatedAt.getTime()})` }, [
    db.update(automations).set({ ...columns, createdBy: actor.id }).where(eq(automations.id, id)),
    saveVersion(db, id, routineVersion(one), actor.id), dropVersions(db, id), ...dropWaiting(db, id), audit(ctx, action, id),
  ]);
}

/** Tests put a stand-in in the place of the AI. */
export const ai: { ask?: AskModel } = {};

export const routineRoutes: Route[] = [
  route({
    ...API.sayAutomation,
    handler: async (ctx) => {
      const { db, env, actor, body: { text } } = ctx;
      await takeTry(db, `automation-words:${actor.id}`, WORDS);
      const workspace = await getWorkspace(db), now = new Date();
      const [said, places, { lists }] = await Promise.all([readWords({ env, db, now }, ai.ask, text), readPlaces(ctx), connectedChat(db).then((chats) => readNames(db, workspace.currency, chatNames(chats)))]);
      return fit(said, text, { ...lists, ...places }, actor.id);
    },
  }),

  route({
    ...API.addRoutine,
    handler: async (ctx) => {
      const { db, body, actor, request } = ctx;
      const id = newId(), one = await checked(ctx, body), columns = routineColumns(one, originOf(request), (await getWorkspace(db)).currency);
      const json = (value: unknown) => JSON.stringify(value);
      await changeIf(db, {
        no_access: mayEdit(db, personOf(ctx)), automation_too_many: sql`(select count(*) from automations) < ${MOST}`,
        // The same one twice would say everything twice.
        automation_exists: sql`not exists (select 1 from automations where action_kind = ${ROUTINE} and trigger_kind = ${columns.triggerKind} and action_json = ${json(columns.actionJson)} and target_json = ${json(columns.targetJson)} and schedule_json is ${columns.scheduleJson && json(columns.scheduleJson)} and conditions_json = ${json(columns.conditionsJson)})`,
      }, [db.insert(automations).values({ id, ...columns, enabled: false, createdBy: actor.id }), saveVersion(db, id, routineVersion(one), actor.id), audit(ctx, "routine.add", id)]);
      return { id };
    },
  }),
  route({ ...API.changeRoutine, handler: async (ctx) => { await changeRoutine(ctx, ctx.params.id!, ctx.body, "routine.change"); return { ok: true as const }; } }),

  route({
    ...API.runRoutine,
    handler: async (ctx) => {
      const { db, env, actor, params, body: { key } } = ctx;
      const row = await find(db, params.id!), own = readRoutine(row);
      if (!own) throw new AppError(row.mode === "routine" ? "automation_newer" : "not_found");
      if (row.createdBy !== actor.id) throw new AppError("routine_not_yours");
      await takeTry(db, `routine-run:${actor.id}`, RUNS);
      const now = new Date(), workspace = await getWorkspace(db), { when } = own.routine;
      // One that waits for something to happen gets the newest thing of the last weeks, so that the result shows what it will be like.
      let found: Found | null = null;
      if (isEvent(when)) [found = null] = (await findHappenings({ db, now, workspace }, asTrigger(own.routine), { since: new Date(now.getTime() - TRY_DAYS * DAY), sample: true })).found;
      return { run: await runByHand({ env, db, now, workspace, ask: ai.ask }, row, own.routine, key, found, audit(ctx, "routine.run", row.id)) };
    },
  }),

  route({
    ...API.routineResult,
    handler: async ({ db, actor, params }) => {
      const [row] = await db.select({ at: automationRuns.createdAt, name: automations.triggerJson, output: outputs }).from(automationRuns).innerJoin(automations, eq(automations.id, automationRuns.automationId)).innerJoin(outputs, and(eq(outputs.id, automationRuns.outputId), eq(outputs.module, MODULE)))
        .where(eq(automationRuns.id, params.id!));
      const body = resultBody.safeParse(row?.output.bodyJson);
      // What someone ran by hand is for them alone. For anyone else it isn't there.
      if (!row || !body.success || (row.output.kind !== RESULT && !(row.output.kind === RESULT_BY_HAND && row.output.createdBy === actor.id))) throw new AppError("routine_no_result");
      const { sawCalls, looked, note, ...answer } = body.data, workspace = await getWorkspace(db);
      const [shown] = await seenNow(db, actor.role, workspace, await openPages(db, actor.role), [{ answer: answerView.parse({ ...answer, sources: row.output.sourcesJson }) as Answer, sawCalls }]);
      return { title: z.object({ title: z.string() }).safeParse(row.name).data?.title ?? "A routine", at: row.at.toISOString(), byHand: row.output.kind === RESULT_BY_HAND, answer: shown!, looked,
        // The text of the note says it all again, so it goes with a line that this role no longer sees.
        note: JSON.stringify(shown!.lines) === JSON.stringify(answer.lines) ? note : null };
    },
  }),
];
