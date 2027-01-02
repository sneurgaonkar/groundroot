// Automations are made, changed, switched and tried here. What one does is in
// run-rule.ts, and for those from before there were rules in run.ts.
import { and, desc, eq, sql } from "drizzle-orm";
import { mayEdit, personOf } from "../brain/person.ts";
import { checkTeammate, connectedChat } from "../connectors/index.ts";
import { TryAgain } from "../connectors/types.ts";
import { rule as ruleShape, type Rule } from "../core/api/automations.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, personExists } from "../core/auth/guard.ts";
import { originOf } from "../core/auth/session.ts";
import { chatNames } from "../core/chat.ts";
import { API, type Returns } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { route, type Route, type SignedIn } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import type { Db } from "../db/index.ts";
import { automationMutes, automations, automationVersions, automationWaits, notesWaiting, outputs, user } from "../db/schema.ts";
import { findHappenings, type Found } from "./find.ts";
import { noteText } from "./notes.ts";
import { checkPlace, readPlaces, receiversOf } from "./places.ts";
import { changeRoutine, routineRoutes } from "./routine-routes.ts";
import { MODULE } from "./routine-run.ts";
import { readRoutine, readVersion, type routineVersion } from "./routine.ts";
import { routineSentence } from "./routine-words.ts";
import { fromOld, readNames, readRule, STEPS, toColumns, type Row } from "./rules.ts";
import { readAutomation } from "./run.ts";
import { canName, changeTitle, draftNote, placeWords, questionFor, ruleSentence, type Names } from "./words.ts";

export const MOST = 50;
const TRY_DAYS = 30;
const EXAMPLES = 5;
/** Of one automation. Older ones go. */
const KEEP_VERSIONS = 30;
export const audit = ({ db, actor, ipHash }: SignedIn<unknown, unknown>, action: string, id: string) => auditInsert(db, { actorId: actor.id, action, targetKind: "automation", targetId: id, result: "ok", ipHash });
export async function find(db: Db, id: string): Promise<Row> {
  const [row] = await db.select().from(automations).where(eq(automations.id, id)).limit(1);
  if (!row) throw new AppError("not_found");
  return row;
}

/** Each place looked at again, and no names where there are none. */
async function checked(where: { env: Env; db: Db }, rule: Rule): Promise<Rule> {
  const steps: Rule["steps"] = [];
  for (const step of rule.steps) steps.push(step.do === "note" ? { ...step, to: await checkPlace(where, step.to), names: step.names && canName(rule.when) } : step);
  return { ...rule, steps };
}
const sameAs = (columns: ReturnType<typeof toColumns>, id: string) => sql`exists (select 1 from automations where id <> ${id} and action_kind = ${STEPS} and trigger_kind = ${columns.triggerKind} and trigger_json ->> '$.days' is ${columns.triggerJson.days} and trigger_json ->> '$.move' is ${columns.triggerJson.move}
  and conditions_json = ${JSON.stringify(columns.conditionsJson)} and steps_json = ${JSON.stringify(columns.stepsJson)} and schedule_json is ${columns.scheduleJson && JSON.stringify(columns.scheduleJson)})`;
const ofOne = (id: string) => eq(automationVersions.automationId, id);
export const saveVersion = (db: Db, id: string, body: Rule | ReturnType<typeof routineVersion>, by: string | null) => db.insert(automationVersions).values({ id: newId(), automationId: id, version: sql`(select coalesce(max(version), 0) + 1 from automation_versions where automation_id = ${id})`, bodyJson: body, changedBy: by });
export const dropVersions = (db: Db, id: string) => db.delete(automationVersions).where(and(ofOne(id), sql`${automationVersions.version} <= (select max(version) from automation_versions where automation_id = ${id}) - ${KEEP_VERSIONS}`));
export const dropWaiting = (db: Db, id: string) => [
  db.update(automationWaits).set({ status: "dropped" }).where(and(eq(automationWaits.automationId, id), eq(automationWaits.status, "waiting"))),
  db.update(notesWaiting).set({ status: "dropped", text: "" }).where(and(eq(notesWaiting.automationId, id), eq(notesWaiting.status, "waiting"))),
];

/** The new shape of one that is there. What it was before stays as a version, also if it is from before there were versions. */
async function change(ctx: SignedIn<unknown, unknown>, id: string, asked: Rule, action: string): Promise<void> {
  const { db, actor, request } = ctx;
  const row = await find(db, id);
  // A rule and a routine are two things, and neither becomes the other.
  if (row.mode !== "rule") throw new AppError("not_found");
  const { currency } = await getWorkspace(db);
  const rule = await checked(ctx, asked), columns = toColumns(rule, originOf(request), currency);
  const old = readAutomation(row);
  await changeIf(db, {
    no_access: mayEdit(db, personOf(ctx)), automation_exists: sql`not ${sameAs(columns, id)}`,
    automation_changed: sql`exists (select 1 from automations where id = ${id} and updated_at = ${row.updatedAt.getTime()})`,
  }, [
    ...(old ? [saveVersion(db, id, fromOld(old, currency), row.createdBy)] : []),
    db.update(automations).set(columns).where(eq(automations.id, id)),
    saveVersion(db, id, rule, actor.id),
    dropVersions(db, id),
    ...dropWaiting(db, id),
    audit(ctx, action, id),
  ]);
}

export const automationsRoutes: Route[] = [
  ...routineRoutes,
  route({
    ...API.addAutomation,
    handler: async (ctx) => {
      const { db, body, actor, request } = ctx;
      const id = newId(), rule = await checked(ctx, body);
      const columns = toColumns(rule, originOf(request), (await getWorkspace(db)).currency);
      await changeIf(db, { no_access: mayEdit(db, personOf(ctx)), automation_exists: sql`not ${sameAs(columns, id)}`, automation_too_many: sql`(select count(*) from automations) < ${MOST}` }, [
        db.insert(automations).values({ id, ...columns, enabled: false, createdBy: actor.id }), saveVersion(db, id, rule, actor.id), audit(ctx, "automation.add", id),
      ]);
      return { id };
    },
  }),
  route({ ...API.changeAutomation, handler: async (ctx) => { await change(ctx, ctx.params.id!, ctx.body, "automation.change"); return { ok: true as const }; } }),

  route({
    ...API.automationVersions,
    handler: async ({ db, params }) => {
      await find(db, params.id!);
      const { currency } = await getWorkspace(db);
      const [rows, { names }] = await Promise.all([
        db.select({ version: automationVersions.version, at: automationVersions.createdAt, body: automationVersions.bodyJson, by: user.name }).from(automationVersions).leftJoin(user, eq(user.id, automationVersions.changedBy))
          .where(ofOne(params.id!)).orderBy(desc(automationVersions.version)).limit(KEEP_VERSIONS),
        connectedChat(db).then((chats) => readNames(db, currency, chatNames(chats))),
      ]);
      // One that a newer version of Groundroot saved can't be read here, and isn't on offer.
      return { versions: rows.flatMap(({ version, at, body, by }): Returns<"automationVersions">["versions"] => {
        const routine = readVersion(body), rule = routine ? null : ruleShape.safeParse(body).data, when = { version, at: at.toISOString(), by };
        return routine ? [{ ...when, title: routine.title, sentence: routineSentence(routine, names), instruction: routine.instruction }] : rule ? [{ ...when, title: rule.title, sentence: ruleSentence(rule, names), instruction: null }] : [];
      }) };
    },
  }),
  route({
    ...API.restoreAutomation,
    handler: async (ctx) => {
      const [row] = await ctx.db.select({ body: automationVersions.bodyJson }).from(automationVersions).where(and(ofOne(ctx.params.id!), sql`${automationVersions.version} = ${Number(ctx.params.version)}`));
      const routine = readVersion(row?.body);
      if (routine) { await changeRoutine(ctx, ctx.params.id!, routine, "routine.restore"); return { ok: true as const }; }
      const read = ruleShape.safeParse(row?.body);
      if (!read.success) throw new AppError("not_found");
      await change(ctx, ctx.params.id!, read.data, "automation.restore");
      return { ok: true as const };
    },
  }),

  route({
    ...API.automationPlaces,
    handler: async (ctx) => {
      await takeTry(ctx.db, `automation-places:${ctx.actor.id}`, 60);
      return readPlaces(ctx);
    },
  }),

  route({
    ...API.tryAutomation,
    handler: async (ctx) => {
      const { db, actor, body, request } = ctx;
      await takeTry(db, `automation-try:${actor.id}`, 60);
      const now = new Date(), workspace = await getWorkspace(db);
      const [{ found, blind }, { names }] = await Promise.all([
        findHappenings({ db, now, workspace }, body, { since: new Date(now.getTime() - TRY_DAYS * 24 * 60 * 60_000), sample: true }),
        connectedChat(db).then((chats) => readNames(db, workspace.currency, chatNames(chats))),
      ]);
      const tell = whoGets(ctx, names);
      const examples = [];
      for (const one of found.slice(0, EXAMPLES)) examples.push({ at: one.at.toISOString(), steps: await Promise.all(body.steps.map(async (step) => ({ after: step.after, text: stepText(body, step, one, originOf(request)), to: step.do === "note" ? await tell(body, step.to, one) : [] }))) });
      return { total: found.length, blind, examples };
    },
  }),

  route({
    ...API.switchAutomation,
    handler: async (ctx) => {
      const { db, params, body: { on }, request } = ctx;
      const id = params.id!;
      const row = await find(db, id);
      if (on && !readRule(row) && !readRoutine(row) && !readAutomation(row)) throw new AppError("automation_newer");
      await changeIf(db, { no_access: mayEdit(db, personOf(ctx)) }, [
        // Saved again only if it really changes, because it acts on what happens after this moment.
        db.update(automations).set({ enabled: on, ...(on && { triggerJson: { ...(row.triggerJson as object), origin: originOf(request) } }) }).where(sql`${automations.id} = ${id} and ${automations.enabled} <> ${on ? 1 : 0}`),
        ...(on ? [] : dropWaiting(db, id)),
        on ? audit(ctx, "automation.on", id) : audit(ctx, "automation.off", id),
      ]);
      return { ok: true as const };
    },
  }),

  route({
    ...API.muteAutomation,
    handler: async ({ db, actor, params, body: { muted } }) => {
      const id = params.id!;
      await find(db, id);
      if (muted) await changeIf(db, { not_found: personExists(db, actor.id) }, [db.insert(automationMutes).values({ id: newId(), automationId: id, userId: actor.id }).onConflictDoNothing()]);
      else await db.delete(automationMutes).where(and(eq(automationMutes.automationId, id), eq(automationMutes.userId, actor.id)));
      return { ok: true as const };
    },
  }),

  route({
    ...API.removeAutomation,
    handler: async (ctx) => {
      const { db, params } = ctx;
      await find(db, params.id!);
      await changeIf(db, { no_access: mayEdit(db, personOf(ctx)) }, [
        // What its runs wrote goes with it.
        db.delete(outputs).where(and(eq(outputs.module, MODULE), eq(outputs.subjectRef, `automation:${params.id!}`))),
        db.delete(automations).where(eq(automations.id, params.id!)), audit(ctx, "automation.remove", params.id!)]);
      return { ok: true as const };
    },
  }),
];

function stepText(rule: Rule, step: Rule["steps"][number], found: Found, origin: string): string {
  if (step.do === "note") return noteText(rule.when, step, found, origin);
  const event = { key: found.key, at: found.at, say: found.say, name: found.deal, next: "" };
  return step.do === "question" ? questionFor(event) : step.do === "draft" ? `A new draft under Write. ${draftNote(event)}` : changeTitle(event);
}

/** Who would get a note, with the same checks as before a real one. Slack is asked about each person once. */
function whoGets(where: { env: Env; db: Db }, names: Names) {
  const asked = new Map<string, Promise<string | null>>();
  const once = (key: string, check: () => Promise<unknown>) => { if (!asked.has(key)) asked.set(key, check().then(() => null, wordsOf)); return asked.get(key)!; };
  return async (rule: Rule, to: Parameters<typeof receiversOf>[1], found: Found): Promise<string[]> => {
    try {
      const receivers = await receiversOf(where, to, found.ownerIds, found.subject?.includes(":smp_") ?? false);
      return await Promise.all(receivers.map(async ({ kind, ref }) => {
        if (kind === "channel") {
          const label = placeWords(to, rule.when, names).replace(/^(tell|post a note to) /, "");
          return label;
        }
        const [person] = await where.db.select({ email: user.email }).from(user).where(eq(user.id, ref));
        const no = person ? await once(ref, () => checkTeammate(where, person.email)) : wordsOf(new AppError("automation_no_person"));
        return no ? `Not ${names.person(ref)}: ${no}` : `${names.person(ref)}, as a direct message`;
      }));
    } catch (error) {
      return [`Nobody: ${wordsOf(error)}`];
    }
  };
}
function wordsOf(error: unknown): string {
  if (error instanceof TryAgain) return new AppError("automation_slack_silent").what;
  if (error instanceof AppError) return error.what;
  throw error;
}
