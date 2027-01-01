// Tells the team's channel, in Slack, Teams or both, about an approved review, once. Only approved
// text goes out, with customers' names hidden, and never a quote or a deal.
import { and, eq, gt, sql } from "drizzle-orm";
import type { z } from "zod";
import type { reviewView } from "../core/api/review.ts";
import { postNote } from "../connectors/index.ts";
import { TryAgain } from "../connectors/types.ts";
import { chatNames, NO_CHAT, type ChatTool } from "../core/chat.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { outputs } from "../db/schema.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { KIND, MODULE, read, weekLabel, type ReviewBody } from "./body.ts";
import type { Loaded } from "./store.ts";
import { maskFor } from "./view.ts";

const LINES = 5;
const IN_MORNING = "morning_note";
/** Longer than any request lives, so a note that is still "sending" after this was cut off. */
const STUCK_MS = 5 * 60_000;
export type SlackResult = "off" | "morning" | "sent" | "failed" | "unsure";
type SlackView = NonNullable<NonNullable<z.output<typeof reviewView>["work"]>["slack"]>;

export function slackView(slack: ReviewBody["slack"], { reviewToSlack, morningNote }: Pick<Workspace, "reviewToSlack" | "morningNote">, approved: boolean, now: Date, connected: readonly ChatTool[] = []): SlackView | null {
  const [all, any] = [chatNames(connected), chatNames(connected, "or")];
  const on = reviewToSlack && approved;
  if (!slack) return on ? { state: "waiting", what: `This review hasn't been sent to ${all}.`, canSend: true } : null;
  const stuck = slack.state === "sending" && now.getTime() - Date.parse(slack.at) > STUCK_MS;
  const state = stuck ? "unsure" : slack.state;
  const what = {
    waiting: on && morningNote ? `It is in the next morning message in ${all}.` : `This review hasn't been sent to ${all} yet.`,
    sending: `It is on its way to ${all}.`,
    sent: slack.code === IN_MORNING ? "The morning message had a link to it." : "The short version was sent to your team's chat.",
    failed: slack.code === "slack_missing" ? `It wasn't sent. ${NO_CHAT}. Connect one under Connections, and then send it.` : `${any} didn't take it. The review is approved all the same. Check ${any} under Connections, and then send it again.`,
    unsure: `${any} didn't answer in time, so it may or may not be there. Look in the channel before you send it again.`,
  }[state];
  return { state, what, canSend: on && state !== "sent" && state !== "sending" };
}

/** Sends it if nobody else is doing so. `again` is a person who asks for it after a failure. */
export async function sendDigest(env: Env, db: Db, workspace: Workspace, review: Loaded, origin: string, now: Date, again = false, post: typeof postNote = postNote): Promise<SlackResult> {
  const state = sql`json_extract(${outputs.bodyJson}, '$.slack.state')`;
  const free = again
    ? sql`(coalesce(${state}, 'waiting') in ('waiting', 'failed', 'unsure') or (${state} = 'sending' and json_extract(${outputs.bodyJson}, '$.slack.at') < ${new Date(now.getTime() - STUCK_MS).toISOString()}))`
    : sql`${state} = 'waiting'`;
  const mark = (next: string, code: string | null) => ({ bodyJson: sql`json_set(${outputs.bodyJson}, '$.slack', json_object('state', ${next}, 'code', ${code}, 'at', ${now.toISOString()}))` });
  // Taken in one statement, so two requests at the same moment send it once.
  const taken = await db.update(outputs).set(mark("sending", null)).where(and(eq(outputs.id, review.id), eq(outputs.status, "approved"), free)).returning({ id: outputs.id });
  if (taken.length === 0) return "off";
  const finish = (next: "sent" | "failed" | "unsure", code: string | null) => db.update(outputs).set(mark(next, code)).where(eq(outputs.id, review.id));
  try {
    const sent = await post({ env, db }, await digestOf(db, workspace, review, origin), { note: `review:${review.id}` });
    await finish(sent ? "sent" : "failed", sent ? null : "slack_missing");
    return sent ? "sent" : "failed";
  } catch (error) {
    const code = error instanceof TryAgain ? error.code : codeOf(error);
    const result = code === "tool_timeout" ? "unsure" : "failed";
    await recordError(db, code, "job:review_to_slack", review.id);
    await finish(result, code);
    return result;
  }
}

const isWaiting = sql`json_extract(${outputs.bodyJson}, '$.slack.state') = 'waiting'`;
/** Approved, and waiting for the morning message. After two weeks it is no longer news. */
export async function reviewsForMorning(db: Db, now: Date): Promise<{ id: string; week: { from: string; to: string } }[]> {
  const rows = await db.select({ id: outputs.id, week: sql<string>`json_extract(${outputs.bodyJson}, '$.week')`, sample: sql<number>`json_extract(${outputs.bodyJson}, '$.sample')` }).from(outputs)
    .where(and(eq(outputs.module, MODULE), eq(outputs.kind, KIND), eq(outputs.status, "approved"), isWaiting, gt(outputs.approvedAt, new Date(now.getTime() - 14 * 24 * 60 * 60_000)))).limit(3);
  return rows.filter(({ sample }) => !sample).map(({ id, week }) => ({ id, week: JSON.parse(week) as { from: string; to: string } }));
}
/** Only what still waits: a person may have sent one in the meantime. */
export const reviewsSaid = (db: Db, ids: readonly string[], now: Date) =>
  db.update(outputs).set({ bodyJson: sql`json_set(${outputs.bodyJson}, '$.slack', json_object('state', 'sent', 'code', ${IN_MORNING}, 'at', ${now.toISOString()}))` })
    .where(and(isWaiting, sql`${outputs.id} in (select value from json_each(${JSON.stringify(ids)}))`));

export async function digestOf(db: Db, workspace: Workspace, review: Loaded, origin: string): Promise<string> {
  const mask = await maskFor(db, workspace, review);
  const say = (text: string) => mask(read(text, review.body));
  const lines = review.findings.slice(0, LINES).map(({ body }) => `• ${mask(body.title)}: ${body.change ? `${body.number}, ${body.change} the usual ${body.usual}` : say(body.text)}`);
  return [
    `Weekly review, ${weekLabel(review.body.week)}${review.body.version > 1 ? " (corrected)" : ""}`,
    ...(review.body.sample ? ["These are made-up numbers from the sample company."] : []),
    ...review.body.notes.filter((note) => note.startsWith("Not final")).map(mask), say(review.body.summary), ...lines,
    `Read it all: ${origin}/m/weekly-review?review=${encodeURIComponent(review.id)}`,
  ].join("\n");
}
