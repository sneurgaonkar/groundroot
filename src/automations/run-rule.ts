// One rule in one round: what is new, and what waited and may still be true.
// Like the older ones, it saves what set it off before it does anything.
import { and, eq, lt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { EVENTS, type Rule, type Step } from "../core/api/automations.ts";
import { instantOf, localDay } from "../core/dates.ts";
import { idFrom } from "../core/ids.ts";
import type { JobContext } from "../core/module.ts";
import { automationRuns, automationWaits } from "../db/schema.ts";
import { claim, doInside, knownAndLeft } from "./acts.ts";
import { DROPPED, HELD, WAITS } from "./errors.ts";
import { findHappenings, lastTime, type Found } from "./find.ts";
import { queueNote } from "./notes.ts";
import { whyNot } from "./places.ts";
import type { Row } from "./rules.ts";

const DAY = 24 * 60 * 60_000;
/** The first load of a tool brings years of history, and after a break nobody wants a week of old news. */
const NEWS_DAYS = 3;
/** Notes go together in few messages, so a rule may have many. Work for the team stays little. */
export const MOST_NOTES_A_DAY = 100, MOST_WORK_A_DAY = 10;
/** So long a second step waits for the CRM to be read again, before we give up knowing whether it is still true. */
const WAIT_FOR_SYNC_DAYS = 3;
/** Finding these reads months of activity. They change only when a CRM is read. */
const SLOW: readonly Rule["when"][] = ["standout", "deal_quiet", "deal_no_meeting", "email_waiting", "guest_missed", "lead_waiting", "lead_unowned", "ad_spend_over", "campaign_no_leads"];
/** These can still be true later, but they happen at one moment. */
const HAPPENS: readonly Rule["when"][] = ["deal_moved", "lead_unowned"];
const state = z.object({ since: z.number() });
export const isTurn = (rule: Pick<Rule, "when" | "only">, now: Date) => !(SLOW.includes(rule.when) || rule.only.some(({ about }) => about === "quiet")) || now.getUTCMinutes() < 15;

/** What is true from today on counts from the morning of the day someone turned it on. A set time and an event count from that very moment. */
export function newsSince(row: Pick<Row, "updatedAt">, when: Rule["when"], timeZone: string, now: Date): Date {
  const on = EVENTS[when].later && !HAPPENS.includes(when) ? instantOf(localDay(row.updatedAt, timeZone), "00:00", timeZone) : row.updatedAt;
  return new Date(Math.max(on.getTime() - 1, now.getTime() - NEWS_DAYS * DAY));
}

export async function runRule(context: JobContext, row: Row, { rule, origin }: { rule: Rule; origin: string }): Promise<void> {
  const { db, now, workspace } = context;
  const { timeZone } = workspace;
  await db.delete(automationWaits).where(and(eq(automationWaits.automationId, row.id), sql`${automationWaits.status} <> 'waiting'`, lt(automationWaits.createdAt, new Date(now.getTime() - 90 * DAY))));
  const due = await db.select().from(automationWaits).where(and(eq(automationWaits.automationId, row.id), eq(automationWaits.status, "waiting"), lte(automationWaits.dueAt, now))).orderBy(automationWaits.dueAt).limit(200);
  if (!isTurn(rule, now)) return;
  const since = newsSince(row, rule.when, timeZone, now);
  if (rule.at && lastTime(rule.at, timeZone, now) <= since) return;

  // For a second look, also what began long ago is needed. Some days more, in case the rules under Follow-ups changed since.
  const began = due.map(({ stateJson }) => { const read = state.safeParse(stateJson); return read.success ? read.data.since - 10 * DAY : 0; });
  const { found, through } = await findHappenings(context, rule, { since: new Date(Math.min(since.getTime(), ...began)), sample: false });
  for (const wait of due) {
    const still = found.find(({ key }) => key === wait.eventKey);
    // Since it came due, nobody has read the CRM. What looks quiet may not be.
    if ((through === null || through < wait.dueAt) && wait.dueAt.getTime() > now.getTime() - WAIT_FOR_SYNC_DAYS * DAY) continue;
    const step = rule.steps[wait.step];
    const isTrue = still !== undefined && step !== undefined && through !== null && through >= wait.dueAt;
    const [mine] = await db.update(automationWaits).set({ status: isTrue ? "done" : "dropped", updatedAt: now }).where(and(eq(automationWaits.id, wait.id), eq(automationWaits.status, "waiting"))).returning({ id: automationWaits.id });
    if (mine && isTrue) await act(context, row, rule, [step], still, `${wait.eventKey}#${wait.step}`, origin, true);
  }

  const news = found.filter(({ at }) => at > since).sort((a, b) => a.at.getTime() - b.at.getTime());
  if (news.length === 0) return;
  const { known, left } = await knownAndLeft(context, row.id, news.map(({ key }) => key), rule.steps.some((step) => step.do !== "note") ? MOST_WORK_A_DAY : MOST_NOTES_A_DAY);
  const first = rule.steps.filter(({ after }) => after === null);
  let free = left;
  for (const one of news.filter(({ key }) => !known.has(key))) await act(context, row, rule, first, one, one.key, origin, free-- > 0);
}

async function act(context: JobContext, row: Row, rule: Rule, steps: readonly Step[], found: Found, key: string, origin: string, allowed: boolean): Promise<void> {
  const { db, now } = context;
  const id = await claim(db, row, { key, at: found.at }, now, allowed);
  if (id === null || !allowed) return;
  // The later step is written down first, so that it isn't lost if this one stops.
  const later = key === found.key ? rule.steps.findIndex(({ after }) => after !== null) : -1;
  if (later >= 0) await db.insert(automationWaits).values({ id: await idFrom("wait_", row.id, key, later), automationId: row.id, eventKey: key, step: later, subjectRef: found.subject, stateJson: { since: found.at.getTime() }, dueAt: new Date(now.getTime() + rule.steps[later]!.after! * DAY), status: "waiting", createdAt: now, updatedAt: now }).onConflictDoNothing();
  const codes: (string | null)[] = [];
  for (const step of steps) {
    try {
      codes.push(step.do === "note" ? await queueNote(context, row, rule, step, found, key, origin)
        : await doInside(context, rule.when, ({ question: "open_decision", draft: "start_draft", change: "add_change" } as const)[step.do], { key: found.key, at: found.at, say: found.say, name: found.deal, next: "" }));
    } catch (error) {
      codes.push(await whyNot(db, error));
    }
  }
  const quiet = [HELD, WAITS, DROPPED];
  const bad = codes.find((code) => code !== null && !quiet.includes(code));
  const code = bad ?? quiet.find((one) => codes.includes(one)) ?? null;
  await db.update(automationRuns).set({ status: bad ? "failed" : "ok", errorCode: code, updatedAt: now }).where(eq(automationRuns.id, id));
}
