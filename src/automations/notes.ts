// The notes of rules on their way out. A note is written down first and sent
// by the next round: several for one place become one message, nobody gets one
// outside working hours unless the rule says so, and nobody gets more than a
// few a day. What is about to leave is first marked as tried, so no note goes
// out twice. Only one that Slack surely didn't take, because it was busy,
// waits for the next round.
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import type { postNote } from "../connectors/index.ts";
import { TryAgain } from "../connectors/types.ts";
import type { NoteStep, Place, Rule } from "../core/api/automations.ts";
import { addDays, instantOf, localDay } from "../core/dates.ts";
import { idFrom } from "../core/ids.ts";
import type { JobContext } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { automationMutes, automations, notesWaiting } from "../db/schema.ts";
import { nextWorkTime } from "../metrics/index.ts";
import { DROPPED, HELD, WAITS } from "./errors.ts";
import type { Found } from "./find.ts";
import { deliver, isShared, receiversOf, whyNot, type Receiver } from "./places.ts";
import { fill, PAGES } from "./words.ts";

const HOUR = 60 * 60_000, DAY = 24 * HOUR;
/** Messages, and not notes: one message can hold many. */
export const MOST_MESSAGES = { person: 5, channel: 10 } as const;
/** Right after one message, the next notes wait and go together. */
const APART_MS = HOUR;
/** What couldn't go out for this long is no longer news. */
const GIVE_UP_DAYS = 5;
const MOST_LETTERS = 2800;
const MOST_IN_ONE = 30;

/** Where the link in a note leads: the company, if we know it, or the plan for a deal with a competitor in it. */
export const linkTo = (when: Rule["when"], { company, subject }: Pick<Found, "company" | "subject">, origin: string): string => origin + (subject?.startsWith("campaign:") ? `/m/campaigns?${new URLSearchParams({ campaign: subject.slice(9) })}` : company && when !== "quiet_list" ? `/m/accounts?${new URLSearchParams({ company: company.id, ...(when === "competitor_named" && subject && { plan: subject.slice(5) }) })}` : PAGES[when]);
export const noteText = (when: Rule["when"], step: NoteStep, found: Found, origin: string): string => fill(step.text, step, { ...found, company: found.company?.name ?? null }, linkTo(when, found, origin));

/** Writes the note down for everyone who gets it. Returns what the page says until it is sent. Throws when it is for nobody. */
export async function queueNote({ env, db, now, workspace }: JobContext, row: { id: string }, rule: Rule, step: NoteStep, found: Found, runKey: string, origin: string): Promise<string> {
  // The morning message goes to the same place. A person that someone picked hears of it during the day.
  if (workspace.morningNote && isShared(step.to)) return HELD;
  const rows = await noteRows({ env, db, now, workspace }, row, step.to, { eventKey: `${runKey}@${rule.steps.indexOf(step)}`, text: noteText(rule.when, step, found, origin), subject: found.subject, ownerIds: found.ownerIds, anytime: rule.anytime });
  if (rows.length === 0) return DROPPED;
  await db.batch(rows as unknown as Parameters<Db["batch"]>[0]);
  return WAITS;
}
/** The same for any text: one line for each person or channel that gets it, none if nobody wants it. Writing them twice changes nothing. */
export async function noteRows({ env, db, now, workspace }: Pick<JobContext, "env" | "db" | "now" | "workspace">, row: { id: string }, to: Place, { eventKey, text, subject, ownerIds, anytime }: { eventKey: string; text: string; subject: string | null; ownerIds: readonly string[]; anytime: boolean }) {
  const receivers = await receiversOf({ env, db }, to, ownerIds);
  const mutes = new Set((await db.select({ id: automationMutes.userId }).from(automationMutes).where(eq(automationMutes.automationId, row.id))).map(({ id }) => id));
  const wanted = receivers.filter(({ kind, ref }) => kind !== "person" || !mutes.has(ref));
  const dueAt = anytime ? now : nextWorkTime(now, workspace.timeZone);
  const rows = await Promise.all(wanted.map(async ({ kind, ref }) => ({ id: await idFrom("note_", row.id, eventKey, kind, ref), createdAt: now, updatedAt: now, automationId: row.id, eventKey, targetKind: kind, targetRef: ref, subjectRef: subject, text, dueAt, status: "waiting" as const })));
  return rows.map((one) => db.insert(notesWaiting).values(one).onConflictDoNothing());
}

type Waiting = { id: string; automationId: string; targetKind: Receiver["kind"]; targetRef: string; text: string; title: string | null; origin: string | null };
/** One message of everything that waits for one place, as far as it fits. */
export function oneMessage(notes: readonly Waiting[]): { text: string; ids: string[] } {
  const origin = notes[0]!.origin ?? "", isPerson = notes[0]!.targetKind === "person";
  const foot = (titles: readonly string[]) => `${titles.length === 1 ? `From the automation "${titles[0]}"` : "From your automations"} in Groundroot. ${isPerson ? "Don't want these? Turn them off for yourself:" : "Change it:"} ${origin}/m/automations${isPerson ? "#yours" : ""}`;
  const taken: Waiting[] = [];
  const draw = () => {
    const titles = [...new Set(taken.map(({ title }) => title ?? "An automation"))];
    if (taken.length === 1) return `${taken[0]!.text}\n\n${foot(titles)}`;
    return [...titles.map((title) => `${title}:\n${taken.filter((one) => (one.title ?? "An automation") === title).map(({ text }) => `• ${text}`).join("\n")}`), foot(titles)].join("\n\n");
  };
  for (const one of notes) {
    taken.push(one);
    if (taken.length > 1 && (taken.length > MOST_IN_ONE || draw().length > MOST_LETTERS)) { taken.pop(); break; }
  }
  return { text: draw(), ids: taken.map(({ id }) => id) };
}

/** Sends what is due. Safe to repeat: whatever one round took, another leaves alone. */
export async function sendNotes({ env, db, now, workspace: { timeZone } }: JobContext, post: typeof postNote): Promise<void> {
  const midnight = instantOf(localDay(now, timeZone), "00:00", timeZone);
  await db.batch([
    // Whoever turned it off, muted it or deleted the deal doesn't hear of it, and neither does anyone days later.
    db.update(notesWaiting).set({ status: "dropped", text: "", updatedAt: now }).where(and(eq(notesWaiting.status, "waiting"), sql`(notes_waiting.due_at < ${now.getTime() - GIVE_UP_DAYS * DAY}
      or exists (select 1 from automations a where a.id = notes_waiting.automation_id and a.enabled = 0) or (notes_waiting.target_kind = 'person' and exists (select 1 from automation_mutes m where m.automation_id = notes_waiting.automation_id and m.user_id = notes_waiting.target_ref))
      or (notes_waiting.subject_ref like 'deal:%' and not exists (select 1 from deals d where d.id = substr(notes_waiting.subject_ref, 6) and d.deleted_at is null)))`)),
    // One that stopped while it was being sent.
    db.update(notesWaiting).set({ text: "", updatedAt: sql`${notesWaiting.updatedAt}` }).where(and(eq(notesWaiting.status, "failed"), sql`${notesWaiting.text} <> ''`, sql`${notesWaiting.updatedAt} < ${now.getTime() - 20 * 60_000}`)),
    db.delete(notesWaiting).where(and(sql`${notesWaiting.status} <> 'waiting'`, lte(notesWaiting.createdAt, new Date(now.getTime() - 90 * DAY)))),
  ]);
  const [due, sent] = await db.batch([
    db.select({ id: notesWaiting.id, automationId: notesWaiting.automationId, targetKind: notesWaiting.targetKind, targetRef: notesWaiting.targetRef, text: notesWaiting.text, title: sql<string | null>`${automations.triggerJson} ->> '$.title'`, origin: sql<string | null>`${automations.triggerJson} ->> '$.origin'` })
      .from(notesWaiting).innerJoin(automations, eq(automations.id, notesWaiting.automationId)).where(and(eq(notesWaiting.status, "waiting"), lte(notesWaiting.dueAt, now))).orderBy(notesWaiting.createdAt, notesWaiting.id).limit(1000),
    // All notes of one message share the moment it was sent.
    db.select({ kind: notesWaiting.targetKind, ref: notesWaiting.targetRef, times: sql<number>`count(distinct ${notesWaiting.updatedAt})`, last: sql<number>`max(${notesWaiting.updatedAt})` }).from(notesWaiting)
      .where(and(eq(notesWaiting.status, "sent"), gte(notesWaiting.updatedAt, midnight))).groupBy(notesWaiting.targetKind, notesWaiting.targetRef),
  ]);
  const places = new Map<string, Waiting[]>();
  for (const one of due) { const key = `${one.targetKind}:${one.targetRef}`; places.set(key, [...places.get(key) ?? [], one]); }
  for (const notes of places.values()) {
    const { targetKind: kind, targetRef: ref } = notes[0]!;
    const before = sent.find((one) => one.kind === kind && one.ref === ref);
    if (before && before.times >= MOST_MESSAGES[kind]) {
      const next = nextWorkTime(instantOf(addDays(localDay(now, timeZone), 1), "00:00", timeZone), timeZone);
      await db.update(notesWaiting).set({ dueAt: next, updatedAt: now }).where(and(inArray(notesWaiting.id, notes.slice(0, 90).map(({ id }) => id)), eq(notesWaiting.status, "waiting")));
      continue;
    }
    if (before && now.getTime() - before.last < APART_MS) continue;
    const ids = oneMessage(notes).ids;
    // From here on it counts as tried. If this stops, the note may be there or not, and isn't sent again.
    const mine = await db.update(notesWaiting).set({ status: "failed", errorCode: "automation_stopped", updatedAt: now }).where(and(inArray(notesWaiting.id, ids), eq(notesWaiting.status, "waiting"))).returning({ id: notesWaiting.id });
    if (mine.length === 0) continue;
    const { text } = oneMessage(notes.filter((one) => mine.some(({ id }) => id === one.id)));
    try {
      await deliver({ env, db }, { kind, ref }, text, post);
      await db.update(notesWaiting).set({ status: "sent", errorCode: null, text: "", updatedAt: now }).where(inArray(notesWaiting.id, mine.map(({ id }) => id)));
    } catch (error) {
      const again = error instanceof TryAgain && error.code === "tool_slow_down" && !["chat", "slack", "teams"].includes(ref);
      await db.update(notesWaiting).set({ updatedAt: now, ...(again ? { status: "waiting" as const, errorCode: null } : { status: "failed" as const, errorCode: await whyNot(db, error), text: "" }) }).where(inArray(notesWaiting.id, mine.map(({ id }) => id)));
    }
  }
  // What each automation did, once none of its notes waits any more.
  const own = sql`n.automation_id = automation_runs.automation_id and substr(n.event_key, 1, length(automation_runs.event_key) + 1) = automation_runs.event_key || '@'`;
  await db.run(sql`update automation_runs set updated_at = ${now.getTime()}, status = iif(exists (select 1 from notes_waiting n where ${own} and n.status = 'failed'), 'failed', 'ok'),
    error_code = coalesce((select n.error_code from notes_waiting n where ${own} and n.status = 'failed' order by n.id limit 1), iif(exists (select 1 from notes_waiting n where ${own} and n.status = 'sent'), null, ${DROPPED}))
    where error_code = ${WAITS} and not exists (select 1 from notes_waiting n where ${own} and n.status = 'waiting')`);
}
