// What the page "AI answers" shows. Counts come from src/metrics/answers.ts.
import { and, count, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { ANSWER_KINDS, isAnswerKind, TOOLS } from "../connectors/index.ts";
import { MOST_CALLS } from "../core/api/answers.ts";
import { instantOf } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import type { ReadContext } from "../core/module.ts";
import { aiAnswers, aiQuestions, aiRuns, SAMPLE_PREFIX, user } from "../db/schema.ts";
import { countAnswers, countNames, type AnswerRow } from "../metrics/answers.ts";
import type { AnswersBody } from "../modules/signals/output.ts";
import { lastSyncErrors } from "../sync/index.ts";
import { answerSources, ASK, askedKind, monthOf, namesUs } from "./ask.ts";
import { wordsOfFacts } from "./against.ts";
import { likelyCost, PRICES_FROM } from "./cost.ts";
import { companiesOf } from "./names.ts";
import { cited, claims, counts, named } from "./store.ts";

const MONTHS = 13;
const titleOf = (provider: string): string => (isAnswerKind(provider) ? TOOLS[provider].title : provider);
export const earlier = (month: string): string => { const [y, m] = month.split("-").map(Number) as [number, number]; return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; };

export async function readAnswers({ db, now, workspace, role, query = {} }: ReadContext): Promise<AnswersBody> {
  const canEdit = role !== "reader", month = monthOf(now, workspace.timeZone);
  const since = instantOf(`${month}-01`, "00:00", workspace.timeZone);
  const [questions, monthRows, companies, sources, calls, answers] = await Promise.all([
    db.select().from(aiQuestions).where(counts(aiQuestions.id)).orderBy(aiQuestions.createdAt, aiQuestions.id).limit(100),
    db.selectDistinct({ month: aiAnswers.month }).from(aiAnswers).where(counts(aiAnswers.questionId)).orderBy(desc(aiAnswers.month)).limit(MONTHS),
    companiesOf(db), answerSources(db),
    db.select({ module: aiRuns.module, times: count() }).from(aiRuns).where(and(gte(aiRuns.createdAt, since), inArray(aiRuns.module, ANSWER_KINDS.map(askedKind)))).groupBy(aiRuns.module),
    db.select({ provider: aiAnswers.provider, times: count() }).from(aiAnswers).innerJoin(aiQuestions, eq(aiQuestions.id, aiAnswers.questionId)).where(and(eq(aiAnswers.month, month), eq(aiQuestions.isActive, true), sql.raw(`ai_questions.id not glob '${SAMPLE_PREFIX}*'`))).groupBy(aiAnswers.provider),
  ]);
  const used = new Map(calls.map((row) => [row.module, row.times]));
  const got = new Map(answers.map((row) => [row.provider, row.times]));
  const months = monthRows.map((row) => row.month);
  const shown = months.includes(query.month ?? "") ? query.month! : months[0] ?? null;
  const rows = shown === null ? [] : await db.select().from(aiAnswers).where(and(counts(aiAnswers.questionId), inArray(aiAnswers.month, [shown, earlier(shown)]))).orderBy(aiAnswers.provider, aiAnswers.id);
  const all = rows.map((row) => ({ ...row, named: named.parse(row.namedJson), cited: cited.parse(row.citedJson), claims: claims.parse(row.claimsJson) }));
  const current = all.filter((row) => row.month === shown);
  const forCount = (of: typeof all): AnswerRow[] => of.map((row) => ({ provider: row.provider, questionId: row.questionId, named: row.named, citesUs: row.cited.some((page) => page.own) }));

  const found = current.flatMap((row) => row.claims.found.map((claim) => ({ ...claim, answer: row })));
  const deciders = [...new Set(found.flatMap((one) => (one.by ? [one.by] : [])))].slice(0, 90);
  const [words, people, errors] = await Promise.all([
    wordsOfFacts(db, found.map((one) => one.factId)),
    deciders.length === 0 ? [] : db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, deciders)),
    lastSyncErrors(db, sources.map((source) => source.id)),
  ]);
  const names = new Map(people.map((one) => [one.id, one.name]));
  const asked = new Map(questions.map((one) => [one.id, one.question]));

  const real = questions.filter((one) => !one.id.startsWith(SAMPLE_PREFIX));
  const willAsk = real.filter((one) => one.isActive && !namesUs(one.question, companies)).length;

  const why = (id: string) => { const { what, next } = new AppError(errors.get(id) ?? "internal"); return { what, next }; };

  return {
    page: "answers", canEdit, isOwner: role === "owner", sample: questions.length > 0 && real.length === 0,
    month: shown, months, thisMonth: month,
    us: current.flatMap((row) => row.named).find((one) => one.own)?.name ?? workspace.name,
    counts: countAnswers(forCount(current), forCount(all.filter((row) => row.month !== shown))).map((one) => ({ ...one, title: titleOf(one.provider) })),
    names: countNames(forCount(current), current.flatMap((row) => row.named).find((one) => one.own)?.name ?? workspace.name),
    claims: found.flatMap(({ answer, factId, id, sentence, state, by, at }) => {
      const fact = words.get(factId);
      // A fact that changed since then no longer says why this was flagged.
      return fact ? [{ id, answerId: answer.id, sentence, fact: fact.statement, factKey: fact.key, state, by: (by && names.get(by)) ?? null, at, title: titleOf(answer.provider), question: asked.get(answer.questionId) ?? "" }] : [];
    }),
    unchecked: current.filter((row) => !row.claims.checked).length, skipped: current.reduce((sum, row) => sum + row.claims.skipped, 0),
    questions: questions.map((one) => ({
      id: one.id, question: one.question, on: one.isActive, namesUs: !one.id.startsWith(SAMPLE_PREFIX) && namesUs(one.question, companies),
      answers: current.filter((row) => row.questionId === one.id).map((row) => ({ id: row.id, title: titleOf(row.provider), model: row.model, askedAt: row.askedAt.toISOString(), text: row.answer, named: row.named.map(({ name }) => name), cited: row.cited })),
    })),
    companies: ANSWER_KINDS.map((kind) => {
      const source = sources.find((one) => one.kind === kind), module = askedKind(kind);
      const on = source?.allowedActions.includes(ASK) ?? false;
      return { kind, title: TOOLS[kind].title, state: !source || source.status === "disconnected" ? "none" as const : source.status === "needs_attention" ? "stopped" as const : on ? "on" as const : "off" as const, why: source?.status === "needs_attention" ? why(source.id) : null, calls: used.get(module) ?? 0, answers: got.get(kind) ?? 0 };
    }),
    willAsk, mostCalls: MOST_CALLS, cost: { ...likelyCost(willAsk), pricesFrom: PRICES_FROM },
  };
}
