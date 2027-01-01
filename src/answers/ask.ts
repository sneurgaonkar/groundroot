// The monthly round: every question on the list once to every company whose key
// an owner pasted and switched on. It runs each night and asks what this month
// still lacks, so a night that stops halfway is finished by the next one, and
// nothing is asked twice. A call is written down before it is made, so the
// month's limit holds even if the call never comes back.
import { and, eq, inArray, like, not, sql } from "drizzle-orm";
import { ELSEWHERE } from "../ai/limit.ts";
import type { AskModel } from "../ai/index.ts";
import { ANSWER_KINDS, askProvider, openSettings, STOPS_ASKING, type AnswerKind, type Said, type SourceRow } from "../connectors/index.ts";
import { TryAgain } from "../connectors/types.ts";
import { MOST_CALLS, MOST_QUESTIONS } from "../core/api/answers.ts";
import { instantOf, localDay } from "../core/dates.ts";
import { idFrom, newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { aiAnswers, aiQuestions, aiRuns, jobs, SAMPLE_PREFIX, sources, workspace } from "../db/schema.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { syncLock } from "../sync/locks.ts";
import { compareWaiting } from "./against.ts";
import { atMost, MOST_FOR_ONE } from "./cost.ts";
import { companiesOf, isOwnPage, namedIn, names, ownHosts, type Company } from "./names.ts";
import { UNCHECKED } from "./store.ts";

/** In `sources.allowed_actions`, once an owner has seen the likely cost and switched it on. */
export const ASK = "ask";
const AT_ONCE = 3;
/** Cloudflare stops a scheduled call after 15 minutes, and other jobs share them. */
const START_WITHIN_MS = 5 * 60_000;
/** Then the company has a bad night, and what is left of the month's calls is kept for another. */
const MISSES = 3;

export type AskProvider = typeof askProvider;
export type Round = { env: Env; db: Db; now: Date; ask: AskModel; provider?: AskProvider; clock?: () => number };

export const monthOf = (now: Date, zone: string): string => localDay(now, zone).slice(0, 7);
export const askedKind = (kind: AnswerKind): string => `${ELSEWHERE}${kind}`;
export const answerSources = (db: Db): Promise<SourceRow[]> => db.select().from(sources).where(and(inArray(sources.kind, [...ANSWER_KINDS]), eq(sources.route, "direct")));

/** It never holds your own name: an answer to "Is Harbor Lane any good?" says nothing about who comes up by itself. */
export const namesUs = (question: string, companies: readonly Company[]): boolean => companies.some((one) => one.own && names(question.toLowerCase(), one.name.toLowerCase()));

/** Whether there was one left. Counted and written in one statement, so two rounds can't both take the last. */
async function takeCall({ db, now }: Round, kind: AnswerKind, model: string, since: Date): Promise<string | null> {
  const id = newId();
  const { meta } = await db.run(sql`insert into ai_runs (id, created_at, updated_at, module, model, tokens_in, tokens_out, cost_estimate, status)
    select ${id}, ${now.getTime()}, ${now.getTime()}, ${askedKind(kind)}, ${model}, 0, 0, ${MOST_FOR_ONE}, 'failed'
    where (select count(*) from ai_runs where module = ${askedKind(kind)} and created_at >= ${since.getTime()}) < ${MOST_CALLS}`);
  return meta.changes > 0 ? id : null;
}

async function stopAsking(db: Db, source: SourceRow, code: string): Promise<void> {
  // Unless someone has just pasted a new key. Connections reads the reason where it reads that of a sync.
  await db.batch([
    db.update(sources).set({ status: "needs_attention" }).where(and(eq(sources.id, source.id), eq(sources.secretEncrypted, source.secretEncrypted ?? ""))),
    db.insert(jobs).values({ id: newId(), name: syncLock(source.id), lastErrorCode: code }).onConflictDoUpdate({ target: jobs.name, set: { lastErrorCode: code } }),
  ]);
}

export async function monthlyRound(round: Round): Promise<{ status: "ok" | "partial"; inputIds: string[] }> {
  const { env, db, now, provider = askProvider, clock = Date.now } = round;
  const began = clock();
  const late = () => clock() - began > START_WITHIN_MS;
  const [settings] = await db.select({ zone: workspace.timeZone }).from(workspace).limit(1);
  const zone = settings?.zone ?? "UTC", month = monthOf(now, zone), since = instantOf(`${month}-01`, "00:00", zone);
  const companies = await companiesOf(db), hosts = await ownHosts(db);
  const questions = (await db.select().from(aiQuestions).where(and(eq(aiQuestions.isActive, true), not(like(aiQuestions.id, `${SAMPLE_PREFIX}%`)))).orderBy(aiQuestions.createdAt, aiQuestions.id).limit(MOST_QUESTIONS)).filter(({ question }) => !namesUs(question, companies));
  const inputIds: string[] = [];
  let failed = false;

  const askAll = async (source: SourceRow) => {
    const kind = source.kind as AnswerKind;
    const open = await openSettings(env, source).catch(async (error: unknown) => {
      const code = codeOf(error);
      failed = true;
      await recordError(db, code, "job:ai_answers");
      if (code !== "internal") await stopAsking(db, source, code);
      return null;
    });
    if (open === null) return;
    const has = new Set((await db.select({ id: aiAnswers.questionId }).from(aiAnswers).where(and(eq(aiAnswers.provider, kind), eq(aiAnswers.month, month)))).map(({ id }) => id));
    const missing = questions.filter(({ id }) => !has.has(id));
    let misses = 0, stopped = false;
    const one = async ({ id: questionId, question }: (typeof questions)[number]) => {
      const run = await takeCall(round, kind, open.choice?.id ?? kind, since);
      if (run === null) { stopped = true; return; } // the page says so
      let said: Said;
      try {
        said = await provider(kind, open, question);
      } catch (error) {
        const code = error instanceof TryAgain ? error.code : codeOf(error);
        failed = true;
        misses++;
        await recordError(db, code, "job:ai_answers");
        if (STOPS_ASKING.includes(code) && !stopped) { stopped = true; await stopAsking(db, source, code); }
        return;
      }
      const id = await idFrom("", questionId, kind, month);
      await db.batch([
        db.insert(aiAnswers).values({ id, questionId, provider: kind, model: said.model ?? open.choice?.id ?? null, month, askedAt: now, answer: said.text, namedJson: namedIn(said.text, companies), citedJson: said.cited.map((page) => ({ ...page, own: isOwnPage(page.url, companies, hosts) })), claimsJson: UNCHECKED }).onConflictDoNothing(),
        db.update(sources).set({ lastOkAt: now }).where(eq(sources.id, source.id)),
        db.update(aiRuns).set({ status: "ok", tokensIn: said.tokensIn, tokensOut: said.tokensOut, costEstimate: atMost(said) }).where(eq(aiRuns.id, run)),
      ]);
      inputIds.push(id);
    };
    for (let at = 0; at < missing.length && !stopped && misses < MISSES && !late(); at += AT_ONCE) await Promise.all(missing.slice(at, at + AT_ONCE).map(one));
  };
  const on = (await answerSources(db)).filter((source) => source.status === "connected" && source.allowedActions.includes(ASK));
  // One company's trouble must not cost the others their turn.
  for (const result of await Promise.allSettled(on.map(askAll))) if (result.status === "rejected") { failed = true; await recordError(db, codeOf(result.reason), "job:ai_answers"); }

  const compared = await compareWaiting(round, late);
  if (compared.code !== null && compared.code !== "ai_off" && compared.code !== "ai_limit") { failed = true; await recordError(db, compared.code, "job:ai_answers"); }
  return { status: failed ? "partial" : "ok", inputIds: [...new Set([...inputIds, ...compared.done])] };
}
export const ROUND_TABLES = ["ai_questions", "ai_answers", "ai_runs", "sources", "jobs", "facts", "workspace", "watched_pages"];
