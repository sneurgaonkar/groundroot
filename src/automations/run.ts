// Runs the automations that are on, every 15 minutes. What set one off is saved
// before it acts, so the same event never acts twice. The price is that one
// which stops partway isn't tried again: the page says so.
import { and, eq, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { postNote } from "../connectors/index.ts";
import { BY_ADDRESS, place, REACTIONS, TRIGGERS, type AutomationInput } from "../core/api/automations.ts";
import type { JobContext } from "../core/module.ts";
import { automationRuns, automations, automationWaits } from "../db/schema.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { HELD } from "./errors.ts";
import { claim, doInside, knownAndLeft } from "./acts.ts";
import { eventsOf } from "./events.ts";
import { deliver, isShared, receiversOf, whyNot, type Receiver, type Where } from "./places.ts";
import { runRule } from "./run-rule.ts";
import { runRoutines } from "./routine-round.ts";
import { readRule } from "./rules.ts";
import { sendNotes } from "./notes.ts";
import { noteFor, type Happened } from "./words.ts";

const HOUR = 60 * 60_000;
/** An older event is no longer news, for example after Groundroot was off for a while. */
const NEWS_HOURS = 24;
export const MOST_A_DAY = 10;
/** Longer than any call of the scheduler can take. */
const STOPPED_MINUTES = 20;
export const KEEP_RUNS_DAYS = 90;
/** These two take a moment to work out. What a number usually is changes once a night, and who waits only when the CRM is read. */
const isTurn = (when: AutomationInput["when"], now: Date) => (when !== "standout" && when !== "lead_waiting" && when !== "lead_unowned") || now.getUTCMinutes() < 15;

type Row = typeof automations.$inferSelect;
const stored = z.object({ when: z.enum(TRIGGERS), then: z.enum(REACTIONS), amount: z.number().nullable(), names: z.boolean(), to: place });
/** null for a kind that this version doesn't know, such as after a rollback. */
export const readAutomation = ({ triggerKind, triggerJson, actionKind, actionJson, targetJson }: Pick<Row, "triggerKind" | "triggerJson" | "actionKind" | "actionJson" | "targetJson">): AutomationInput | null =>
  stored.safeParse({ when: triggerKind, then: actionKind, ...(triggerJson as object), ...(actionJson as object), to: targetJson ?? BY_ADDRESS }).data ?? null;

/** The address that the links in its notes start with. Only a request knows it, so it is kept when someone turns the automation on, in the same place as for a rule. */
const originIn = ({ triggerJson }: Row): string | null => z.object({ origin: z.url({ protocol: /^https?$/ }) }).safeParse(triggerJson).data?.origin ?? null;

type Post = typeof postNote;
export async function runAutomations(context: JobContext, post: Post = postNote): Promise<void> {
  // Everything here goes with its automation, so without one there is nothing to do.
  if ((await context.db.select({ id: automations.id }).from(automations).limit(1)).length === 0) return;
  await runAll(context, post);
  // After the rules, because each of these waits for the AI.
  await runRoutines(context);
  try { await sendNotes(context, post); } catch (error) { await recordError(context.db, codeOf(error), "job:automations"); }
}
async function runAll(context: JobContext, post: Post): Promise<void> {
  const { db, now } = context;
  await db.batch([
    db.update(automationRuns).set({ status: "failed", errorCode: "automation_stopped" }).where(and(eq(automationRuns.status, "running"), lt(automationRuns.createdAt, new Date(now.getTime() - STOPPED_MINUTES * 60_000)))),
    db.delete(automationRuns).where(lt(automationRuns.createdAt, new Date(now.getTime() - KEEP_RUNS_DAYS * 24 * HOUR))),
    db.update(automationWaits).set({ status: "dropped", updatedAt: now }).where(and(eq(automationWaits.status, "waiting"), sql`not exists (select 1 from automations a where a.id = automation_waits.automation_id and a.enabled = 1)`)),
  ]);
  for (const row of await db.select().from(automations).where(eq(automations.enabled, true)).orderBy(automations.createdAt, automations.id)) {
    const rule = readRule(row);
    if (rule) {
      try { await runRule(context, row, rule); } catch (error) { await recordError(db, codeOf(error), "job:automations", row.id); }
      continue;
    }
    const automation = readAutomation(row);
    if (!automation || !isTurn(automation.when, now)) continue;
    try {
      await runOne(context, row, automation, post);
    } catch (error) {
      await recordError(db, codeOf(error), "job:automations", row.id); // The others still get their turn.
    }
  }
}

async function runOne(context: JobContext, row: Row, automation: AutomationInput, post: Post): Promise<void> {
  const { db, now } = context;
  // Turning one on doesn't bring back what happened before that.
  const since = new Date(Math.max(row.updatedAt.getTime(), now.getTime() - NEWS_HOURS * HOUR));
  const events = await eventsOf(context, automation, { since, sample: false });
  if (events.length === 0) return;
  const { known, left: allowedToday } = await knownAndLeft(context, row.id, events.map(({ key }) => key), MOST_A_DAY);
  let left = allowedToday;
  for (const event of events.filter(({ key }) => !known.has(key)).sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const allowed = left-- > 0;
    const id = await claim(db, row, event, now, allowed);
    if (id === null || !allowed) continue;
    const code = await act(context, automation, event, post, originIn(row));
    await db.update(automationRuns).set({ status: code === null || code === HELD ? "ok" : "failed", errorCode: code }).where(eq(automationRuns.id, id));
  }
}

/** Returns why it didn't work, or null. HELD means that it is part of the next morning message. */
async function act({ db, env, now, workspace }: JobContext, { when, then, names, to }: AutomationInput, event: Happened, post: Post, origin: string | null): Promise<string | null> {
  try {
    if (then === "slack_note") {
      // The morning message goes to the same place as these. A person that someone picked hears of it at once.
      if (workspace.morningNote && isShared(to)) return HELD;
      return await sendAll({ env, db }, await receiversOf({ env, db }, to, event.ownerIds ?? []), noteFor(event, names, origin), post);
    }
    return await doInside({ db, now, workspace }, when, then, event);
  } catch (error) {
    return whyNot(db, error);
  }
}
/** Everyone has their own try, once. Returns the first reason why one of them got nothing. */
async function sendAll(where: Where, receivers: readonly Receiver[], text: string, post: Post): Promise<string | null> {
  let first: string | null = null;
  for (const receiver of receivers) {
    try { await deliver(where, receiver, text, post); } catch (error) { first ??= await whyNot(where.db, error); }
  }
  return first;
}
