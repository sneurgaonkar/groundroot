// Takes quotes out of calls. The AI gets numbered lines and gives back a topic,
// a theme, line numbers and one line of its own. The words of a quote are copied
// by the database, from the line it points to, so there is nothing the AI could
// make up. The one change code makes to them is to put [name] for a person.
import { sql } from "drizzle-orm";
import { z } from "zod";
import { askModel, type AskModel } from "../ai/index.ts";
import { verify } from "../ai/verify.ts";
import { unsafe } from "../ask/words.ts";
import { localDay } from "../core/dates.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { SAMPLE_PREFIX } from "../db/schema.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { finishOk, keepLock, takeLock } from "../ops/locks.ts";
import { callType, companyType } from "./about.ts";
import { whyLeftOut } from "./left-out.ts";
import { namesFor, nameTaker } from "./names.ts";
import { roleGroupOf } from "./roles.ts";
import { PROMISE, THEMES, TOPICS, type LeftOut } from "./topics.ts";
import { addVectors } from "./vectors.ts";

defineErrors({
  reading_already: { status: 409, what: "Someone else, or the nightly work, is reading calls right now.", next: "Wait a few minutes, then reload this page. New quotes show up by themselves." },
  call_nothing_usable: { status: 503, what: "The AI pointed at lines that aren't in the call, so we kept nothing from it.", next: "It is tried again the next three nights." },
});

export const CHUNK_WORDS = 3_000;
/** One very long line alone could be more than a model reads. The quote still gets all of it. */
const LINE_CHARS = 6_000;
const MOST_POINTS = 40;
/** A failed call is tried again each night for this long after it failed first. */
const TRY_AGAIN_DAYS = 3;
const DAY_MS = 24 * 60 * 60_000;
const LOCK = "read_calls";
const LOCK_MINUTES = 5;
const AT_ONCE = 3;

export const pointsSchema = z.object({
  points: z.array(z.object({
    topic: z.enum([...TOPICS, PROMISE]), lines: z.array(z.number().int()).min(1).max(3), summary: z.string().trim().min(1).max(300),
    // An answer without these is still a good one: the quote then has no theme, and we don't know how strong it is.
    theme: z.enum(THEMES).nullable().default(null), strong: z.boolean().nullable().default(null), names: z.array(z.string().max(80)).max(20).default([]),
  })).max(MOST_POINTS),
});
type Points = z.output<typeof pointsSchema>["points"];

export const READ_RULES = `

What to return, for the lines in "lines":
- "points" is a list of what the customer said that a marketing team should know, and of what our side promised. An empty list is a good answer for small talk.
- "topic" is one of these:
  - "reason to buy": what made them look for something new, or why they choose us.
  - "objection": what holds them back, a doubt or a worry, other than price.
  - "price": anything about cost, budget, discounts or how pricing is shown.
  - "competitor": another product they use, compare us with or were offered.
  - "timing": when they will decide or start, or why not now.
  - "missing feature": something they need that we don't have.
  - "praise": something they like about us.
  - "promise": something that our side said it will do for them. Only from lines where "who" is "us".
- "lines" holds the numbers ("n") of the one line that says it best, or up to three lines if it takes more. For every topic but "promise", only lines where "who" is "customer".
- Give each line to one topic, the one it is most about.
- "theme" is for whoever writes our copy. It never decides whether a line is worth picking. Use null for a promise, and whenever none of these fits well:
  - "how they do it today": the way they work now, before or without us.
  - "cost of the problem": what the problem costs them, in time, money, people or worry.
  - "why now": what happened, or is about to, that makes them act.
  - "the result they want": what should be better afterwards, or already is.
  - "words for the solution": how they name or describe the thing they look for.
  - "tools they use": the products, files or paper they work with, or looked at.
- "strong" is true only if the line makes sense to a stranger by itself and says something concrete in the customer's own way. Most lines are not.
- "names" lists every person's name in these lines, exactly as it is written there. No companies, products or job titles. An empty list if there are none.
- "summary" is one short sentence in your own words that says what was said. Start it with "They" or "The". No numbers, amounts, dates or names in it.
- Never return a line's words. We copy them ourselves.`;

type Line = { id: string; isCustomer: number; text: string; speakerRef: string };
type Call = { startedAt: number; minutes: number | null; companyId: string | null; state: string | null; changed: number };
type Numbered = Line & { n: number };
/** What is saved about a line. `text` only where a name was taken out, with the words it was made from. */
type Found = { id: string; topic: string; line: string; summary: string | null; theme: string | null; strong: boolean | null; role: string | null; text: string | null; was: string | null };
/** Fewer words than this can't stand alone, whatever the AI says. */
const STRONG_WORDS = 5;
export type ReadContext = { env: Env; db: Db; workspace: Pick<Workspace, "timeZone">; now: Date; recipe: string; ask?: AskModel; timeoutMs?: number };

/** Pieces of about 3,000 words. A line is never cut in two. */
export function chunksOf<T extends { text: string }>(lines: readonly T[], words = CHUNK_WORDS): T[][] {
  const chunks: T[][] = [];
  let size = Infinity;
  for (const line of lines) {
    const count = line.text.split(/\s+/).length;
    if (size + count > words) { chunks.push([]); size = 0; }
    chunks.at(-1)!.push(line);
    size += count;
  }
  return chunks;
}

/** The AI's one line, or null when it holds a number, a date, a link, or a name that the lines don't. */
export function checkedSummary(text: string, lines: readonly string[]): string | null {
  const packet = { facts: {}, changes: {}, quotes: { q1: { company: "", text: lines.join("\n") } } };
  // Why someone does something is what customers talk about, so that is the one thing it may say here.
  return unsafe(text) || verify(text, packet, { grades: ["said"] }).some(({ code }) => code !== "cause") ? null : text;
}

/** Reads one call and saves its quotes. Doing it again replaces them, except those that someone marked safe to use. */
export async function readCall(ctx: ReadContext, callId: string): Promise<{ saved: number; refused: number }> {
  const { env, now, ask = askModel } = ctx;
  const [found, said] = await env.DB.batch([
    env.DB.prepare("SELECT started_at AS startedAt, minutes, company_id AS companyId, read_state AS state, updated_at AS changed FROM calls WHERE id = ?1").bind(callId),
    env.DB.prepare(`SELECT u.id, u.is_customer AS isCustomer, u.text, u.speaker_ref AS speakerRef FROM utterances u JOIN calls c ON c.id = u.call_id
      WHERE u.call_id = ?1 AND c.consent_confirmed = 1 ORDER BY u.position`).bind(callId),
  ]) as [D1Result<Call>, D1Result<Line>];
  const [call] = found.results, lines = said.results;
  if (!call || lines.length === 0) return { saved: 0, refused: 0 };
  const leftOut = whyLeftOut(lines, call.minutes);
  if (leftOut) { await saveQuotes(ctx, callId, call, [], leftOut); return { saved: 0, refused: 0 }; }
  // A contact detail or an order to an AI stays out, whole. Ask does the same.
  const numbered: Numbered[] = lines.map((line, i) => ({ ...line, n: i + 1 })).filter((line) => line.text.trim() !== "" && !unsafe(line.text));

  const points: Points = [];
  let pointed = 0;
  const wanted = new Map<string, { point: Points[number]; line: Line; all: string[] }>();
  for (const chunk of chunksOf(numbered)) {
    if (!chunk.some((line) => line.isCustomer)) continue;
    const answer = await ask({ env, db: ctx.db, now, timeoutMs: ctx.timeoutMs }, {
      job: "voices.read", module: "voices", instruction: ctx.recipe + READ_RULES, schema: pointsSchema,
      material: { lines: chunk.map(({ n, isCustomer, text }) => ({ n, who: isCustomer ? "customer" : "us", text: text.slice(0, LINE_CHARS) })) },
    });
    points.push(...answer.points);
    const here = new Map(chunk.map((line) => [line.n, line]));
    for (const point of answer.points) {
      pointed += point.lines.length;
      const right = point.lines.flatMap((n) => here.get(n) ?? []).filter((line) => (line.isCustomer === 1) === (point.topic !== PROMISE));
      if (right.length === 0) continue;
      // The first topic a line was given counts: one line is one quote.
      for (const line of right) if (!wanted.has(line.id)) wanted.set(line.id, { point, line, all: right.map((one) => one.text) });
    }
  }
  if (points.length > 0 && wanted.size === 0) throw new AppError("call_nothing_usable");
  const saved = await saveQuotes(ctx, callId, call, await describe(ctx, callId, call, lines, [...wanted.values()]), null);
  return { saved, refused: pointed - wanted.size };
}

/** Everything about a quote that isn't in its row: the job of who said it, and its words without names. */
async function describe({ db }: ReadContext, callId: string, { companyId }: Call, lines: readonly Line[], wanted: readonly { point: Points[number]; line: Line; all: string[] }[]): Promise<Found[]> {
  if (wanted.length === 0) return [];
  const take = nameTaker(await namesFor(db, wanted.flatMap(({ all }) => all), { ids: [callId], companies: companyId ? [companyId] : [], everyone: true }));
  // A speaker who is in the CRM goes by an ID, and an ID says nothing about their job.
  const roles = new Map([...new Set(wanted.map(({ line }) => line.speakerRef))].map((ref) => [ref, roleGroupOf(lines.filter((line) => line.speakerRef === ref).map((line) => line.text), ref)]));
  return wanted.map(({ point, line, all }) => {
    const text = take(line.text, point.names);
    const summary = checkedSummary(point.summary, all.map((one) => take(one, point.names)));
    const ours = point.topic === PROMISE;
    return {
      id: (callId.startsWith(SAMPLE_PREFIX) ? SAMPLE_PREFIX : "") + newId(), topic: point.topic, line: line.id,
      summary: summary !== null && take(summary, point.names) === summary ? summary : null,
      theme: ours ? null : point.theme, strong: ours || point.strong === null ? null : point.strong && line.text.split(/\s+/).length >= STRONG_WORDS,
      role: ours ? null : roles.get(line.speakerRef)!, ...(text === line.text ? { text: null, was: null } : { text, was: line.text }),
    };
  });
}

/**
 * Only if the call is still as it was when we read it. Reading takes a while, and
 * by now the call can be deleted, its transcript expired, or someone can have said
 * that another speaker is the customer. Then nothing changes here, and a call that
 * still waits is read again.
 */
async function saveQuotes({ env, workspace, now }: ReadContext, callId: string, call: Call, found: readonly Found[], leftOut: LeftOut | null): Promise<number> {
  const { DB } = env;
  const same = (call: string, state: string, changed: string) => `${call}.read_state IS ${state} AND ${call}.updated_at = ${changed} AND ${call}.consent_confirmed = 1 AND EXISTS (SELECT 1 FROM utterances x WHERE x.call_id = ${call}.id)`;
  const at = now.getTime();
  const results = await DB.batch([
    DB.prepare(`DELETE FROM quotes WHERE approved_for_use = 0 AND id IN (SELECT q.id FROM quotes q LEFT JOIN utterances u ON u.id = q.utterance_id WHERE coalesce(q.call_id, u.call_id) = ?1) AND EXISTS (SELECT 1 FROM calls c WHERE c.id = ?1 AND ${same("c", "?2", "?3")})`).bind(callId, call.state, call.changed),
    // The words, the company and the second come from the rows themselves, as they are at this moment.
    DB.prepare(`INSERT INTO quotes (id, created_at, updated_at, utterance_id, company_id, topic, text, start_second, approved_for_use, summary, call_id, said_on, theme, speaker_role_group, is_strong, exact, company_type, call_type)
      SELECT j.value ->> 'id', ?3, ?3, u.id, c.company_id, j.value ->> 'topic', coalesce(j.value ->> 'text', u.text), u.start_second, 0, j.value ->> 'summary', c.id, ?4,
        j.value ->> 'theme', j.value ->> 'role', j.value ->> 'strong', j.value ->> 'text' IS NULL, ${companyType("c.company_id")}, ${callType("c.company_id", "c.started_at")}
      FROM json_each(?2) j JOIN utterances u ON u.id = j.value ->> 'line' JOIN calls c ON c.id = u.call_id
      WHERE c.id = ?1 AND ${same("c", "?5", "?6")} AND u.is_customer = (j.value ->> 'topic' <> '${PROMISE}')
        AND (j.value ->> 'text' IS NULL OR u.text = j.value ->> 'was')
        AND NOT EXISTS (SELECT 1 FROM quotes q WHERE q.utterance_id = u.id)`).bind(callId, JSON.stringify(found), at, localDay(new Date(call.startedAt), workspace.timeZone), call.state, call.changed),
    // Last, because it changes what the two above look at.
    DB.prepare(`UPDATE calls SET read_state = 'read', read_at = ?2, updated_at = ?2, left_out = ?5 WHERE id = ?1 AND ${same("calls", "?3", "?4")}`).bind(callId, at, call.state, call.changed, leftOut),
  ]);
  return results[1]!.meta.changes;
}

export type Stopped = "ai_off" | "ai_limit" | "ai_unavailable" | null;
export type ReadResult = { read: string[]; failed: number; left: number; stopped: Stopped };

/** Waiting calls first, newest first. Then the ones that failed in the last few nights, if they are due again. */
const DUE = `FROM calls c WHERE c.consent_confirmed = 1 AND EXISTS (SELECT 1 FROM utterances u WHERE u.call_id = c.id)`;
const WAITING = `${DUE} AND c.read_state = 'waiting'`;
export const countWaiting = (env: Pick<Env, "DB">): Promise<number> => env.DB.prepare(`SELECT count(*) AS n ${WAITING}`).first<number>("n").then((n) => n!);

/**
 * From when on a failed call is tried again. Nights that didn't run, or that the
 * AI stopped, were no tries, so after a missed week it counts from the last
 * night that worked: a call that failed then, or the night before, is still due.
 */
export const tryAgainFrom = (now: Date, worked: number | null): number =>
  Math.min(now.getTime() - TRY_AGAIN_DAYS * DAY_MS, (worked ?? now.getTime()) - (TRY_AGAIN_DAYS - 1.5) * DAY_MS);
/** When reading last ran without the AI stopping it. */
export const lastWorked = (env: Pick<Env, "DB">): Promise<number | null> => env.DB.prepare("SELECT last_ok_at AS at FROM jobs WHERE name = ?1").bind(LOCK).first<number>("at");

/**
 * Reads calls until `most` are done, the time is up or the AI stops. One at a
 * time runs, so nobody pays twice for a call. `again` includes calls that failed.
 */
export async function readCalls(ctx: ReadContext, { most, seconds, again }: { most: number; seconds: number; again: boolean }): Promise<ReadResult> {
  const { env, db, now } = ctx;
  const token = newId();
  const began = Date.now();
  const worked = await lastWorked(env);
  if (!(await takeLock(db, LOCK, token, now, LOCK_MINUTES))) throw new AppError("reading_already");
  const result: ReadResult = { read: [], failed: 0, left: 0, stopped: null };
  try {
    const { results } = await env.DB.prepare(`SELECT id FROM (SELECT c.id, 0 AS turn, c.started_at ${WAITING}
      UNION ALL SELECT c.id, 1, c.started_at ${DUE} AND c.read_state = 'failed' AND ?2 AND c.read_at > ?3) ORDER BY turn, started_at DESC, id LIMIT ?1`)
      .bind(most, again ? 1 : 0, tryAgainFrom(now, worked)).all<{ id: string }>();
    const queue = results.map(({ id }) => id);
    let silent = 0;
    while (queue.length > 0 && !result.stopped && Date.now() - began < seconds * 1000) {
      if (!(await keepLock(db, LOCK, token, new Date(now.getTime() + Date.now() - began), LOCK_MINUTES))) break;
      await Promise.all(queue.splice(0, AT_ONCE).map(async (id) => {
        try {
          await readCall(ctx, id);
          result.read.push(id);
          silent = 0;
        } catch (error) {
          const code = codeOf(error);
          if (code === "ai_off" || code === "ai_limit") { result.stopped = code; return; }
          if (code === "ai_unavailable" && ++silent >= AT_ONCE) result.stopped = code;
          result.failed++;
          await recordError(db, code, "voices:read", id);
          // The time of the first failure stays, so that the tries come to an end. A call without a state has lost its transcript meanwhile.
          await env.DB.prepare("UPDATE calls SET read_at = CASE WHEN read_state = 'failed' THEN read_at ELSE ?2 END, read_state = 'failed', updated_at = ?2 WHERE id = ?1 AND read_state IN ('waiting', 'failed')").bind(id, now.getTime()).run();
        }
      }));
    }
    if (result.read.length > 0) await makeFindable(ctx, result.read);
    result.left = await countWaiting(env);
    return result;
  } finally {
    // Stopped by the AI isn't a night that worked, so the time of the last one stays.
    // A call that failed is on the page's own list, so the work as a whole went well.
    await finishOk(db, LOCK, token, result.stopped && worked !== null ? new Date(worked) : new Date(now.getTime() + Date.now() - began));
  }
}

/** The search by meaning can wait for the night, so trouble with it doesn't undo what was read. */
async function makeFindable({ env, db, now }: ReadContext, calls: string[]): Promise<void> {
  try {
    await addVectors({ env, db, now }, { most: 2_000, calls });
  } catch (error) {
    if (codeOf(error) !== "ai_off" && codeOf(error) !== "ai_limit") await recordError(db, codeOf(error), "voices:vectors");
  }
}

/** Puts calls that failed back in the queue, for someone who doesn't want to wait for the night. */
export const waitAgain = (db: Db) => db.run(sql`update calls set read_state = 'waiting' where read_state = 'failed' and consent_confirmed = 1`);
