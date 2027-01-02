// Runs the automations that are on, every 15 minutes. What set one off is saved
// before it acts, so the same event never acts twice. The price is that one
// which stops partway isn't tried again: the page says so.
import { and, eq, gte, lt, ne, or, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { openDecision } from "../brain/decisions.ts";
import { postNote } from "../connectors/index.ts";
import { TryAgain } from "../connectors/types.ts";
import { BY_ADDRESS, place, REACTIONS, TRIGGERS, type AutomationInput } from "../core/api/automations.ts";
import { instantOf, localDay } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import { idFrom, newId } from "../core/ids.ts";
import type { JobContext } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { automationRuns, automations, changes, moduleSettings } from "../db/schema.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { startDraft } from "../write/drafts.ts";
import { HELD } from "./errors.ts";
import { eventsOf, OWN } from "./events.ts";
import { deliver, isShared, receiversOf, type Receiver, type Where } from "./places.ts";
import { changeTitle, draftNote, noteFor, questionFor, recipeFor, type Happened } from "./words.ts";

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

/** The address that the links in its notes start with. Only a request knows it, so it is kept when someone adds the automation. */
const originIn = ({ actionJson }: Row): string | null => z.object({ origin: z.url({ protocol: /^https?$/ }) }).safeParse(actionJson).data?.origin ?? null;

type Post = typeof postNote;
export async function runAutomations(context: JobContext, post: Post = postNote): Promise<void> {
  const { db, now } = context;
  await db.batch([
    db.update(automationRuns).set({ status: "failed", errorCode: "automation_stopped" }).where(and(eq(automationRuns.status, "running"), lt(automationRuns.createdAt, new Date(now.getTime() - STOPPED_MINUTES * 60_000)))),
    db.delete(automationRuns).where(lt(automationRuns.createdAt, new Date(now.getTime() - KEEP_RUNS_DAYS * 24 * HOUR))),
  ]);
  for (const row of await db.select().from(automations).where(eq(automations.enabled, true)).orderBy(automations.createdAt, automations.id)) {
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
  const { db, now, workspace } = context;
  // Turning one on doesn't bring back what happened before that.
  const since = new Date(Math.max(row.updatedAt.getTime(), now.getTime() - NEWS_HOURS * HOUR));
  const events = await eventsOf(context, automation, { since, sample: false });
  if (events.length === 0) return;
  const today = instantOf(localDay(now, workspace.timeZone), "00:00", workspace.timeZone);
  const [seen, [acted]] = await Promise.all([
    db.select({ key: automationRuns.eventKey }).from(automationRuns).where(and(eq(automationRuns.automationId, row.id), sql`${automationRuns.eventKey} in (select value from json_each(${JSON.stringify(events.map(({ key }) => key))}))`)),
    db.select({ n: sql<number>`count(*)` }).from(automationRuns).where(and(eq(automationRuns.automationId, row.id), gte(automationRuns.createdAt, today), or(isNull(automationRuns.errorCode), ne(automationRuns.errorCode, "automation_daily_limit")))),
  ]);
  const known = new Set(seen.map(({ key }) => key));
  let left = MOST_A_DAY - acted!.n;
  for (const event of events.filter(({ key }) => !known.has(key)).sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const allowed = left-- > 0;
    const id = await claim(db, row, event, now, allowed);
    if (id === null || !allowed) continue;
    const code = await act(context, automation, event, post, originIn(row));
    await db.update(automationRuns).set({ status: code === null || code === HELD ? "ok" : "failed", errorCode: code }).where(eq(automationRuns.id, id));
  }
}

/** Saves the event, unless another run has it or the automation was turned off or removed a moment ago. */
async function claim(db: Db, row: Row, event: Happened, now: Date, allowed: boolean): Promise<string | null> {
  const id = newId();
  const { meta } = await db.run(sql`insert into automation_runs (id, created_at, updated_at, automation_id, event_key, happened_at, status, error_code)
    select ${id}, ${now.getTime()}, ${now.getTime()}, a.id, ${event.key}, ${event.at.getTime()}, ${allowed ? "running" : "failed"}, ${allowed ? null : "automation_daily_limit"} from automations a where a.id = ${row.id} and a.enabled = 1
    on conflict do nothing`);
  return meta.changes === 1 ? id : null;
}

/** Returns why it didn't work, or null. HELD means that it is part of the next morning message. */
async function act({ db, env, now, workspace }: JobContext, { when, then, names, to }: AutomationInput, event: Happened, post: Post, origin: string | null): Promise<string | null> {
  try {
    if (then === "slack_note") {
      // The morning message goes to the same place as these. A channel or a person that someone picked hears of it at once.
      if (workspace.morningNote && isShared(to)) return HELD;
      return await sendAll({ env, db }, await receiversOf({ env, db }, to, event.ownerIds ?? []), noteFor(event, names, origin), post);
    }
    if (then === "open_decision") {
      await openDecision(db, {
        kind: OWN, about: `${OWN}:${event.key}`, question: questionFor(event),
        optionA: { label: "Yes, we'll look into it" }, optionB: { label: "No, it's fine" }, evidence: [{ label: "Where it comes from", text: "An automation on the Clean-up page asked this." }],
      });
      return null;
    }
    if (then === "start_draft") {
      const [off] = await db.select({ id: moduleSettings.id }).from(moduleSettings).where(and(eq(moduleSettings.id, "write"), eq(moduleSettings.enabled, false))).limit(1);
      if (off) return "automation_write_off";
      await startDraft({ db, now }, { id: await idFrom("", OWN, event.key), recipe: recipeFor(when), note: draftNote(event) });
      return null;
    }
    // One line for one event, also when two automations write it down.
    await db.insert(changes).values({ id: `automation:${event.key}`, happenedOn: localDay(event.at, workspace.timeZone), kind: "other", title: changeTitle(event), origin: OWN }).onConflictDoNothing();
    return null;
  } catch (error) {
    return why(db, error);
  }
}
async function why(db: Db, error: unknown): Promise<string> {
  // Without an answer in time, the note may be there or not. It isn't sent twice.
  if (error instanceof TryAgain) return error.code === "tool_timeout" ? "automation_stopped" : "automation_slack_busy";
  if (!(error instanceof AppError)) await recordError(db, codeOf(error), "job:automations");
  return codeOf(error);
}
/** Everyone has their own try, once. Returns the first reason why one of them got nothing. */
async function sendAll(where: Where, receivers: readonly Receiver[], text: string, post: Post): Promise<string | null> {
  let first: string | null = null;
  for (const receiver of receivers) {
    try { await deliver(where, receiver, text, post); } catch (error) { first ??= await why(where.db, error); }
  }
  return first;
}
