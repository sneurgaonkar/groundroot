// What people change: the questions, whether a company is asked, and what they
// say about a sentence that doesn't fit a fact.
import { and, eq, sql } from "drizzle-orm";
import { mayEdit, type Person } from "../brain/person.ts";
import type { AnswerKind } from "../connectors/index.ts";
import { MOST_QUESTIONS } from "../core/api/answers.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { aiAnswers, aiQuestions, SAMPLE_PREFIX, sources } from "../db/schema.ts";
import { answerSources, ASK, namesUs } from "./ask.ts";
import { companiesOf } from "./names.ts";
import { claims, type Claims } from "./store.ts";

defineErrors({
  answers_names_us: { status: 400, what: "A question names your own company, so the answer would always be about you.", next: "Ask it the way a buyer does who hasn't heard of you, such as: What is the best tool for planning shifts in a clinic?" },
  answers_private: { status: 400, what: "A question holds an email address, a web address or a phone number. It would be sent to another company.", next: "Take it out, then add the question." },
  questions_full: { status: 409, what: `Your list holds at most ${MOST_QUESTIONS} questions.`, next: "Delete one you don't need, then add this one." },
  answers_not_ready: { status: 409, what: "This company can't be asked yet.", next: "Connect it with a key under Connections first." },
  answers_no_questions: { status: 409, what: "There is no question to ask yet, so there is no cost to show.", next: "Add the questions your buyers ask, then switch it on." },
});

const PRIVATE = /\S@\S|https?:|www\.|(?:\+?\d[\s().-]*){9,}/i;
const note = (db: Db, by: Person, action: string, targetKind: string, targetId: string) => auditInsert(db, { actorId: by.id, action, targetKind, targetId, result: "ok", ipHash: by.ipHash });
const real = sql.raw(`id not glob '${SAMPLE_PREFIX}*'`);

/** Returns how many were new. One that is there already isn't added again. */
export async function addQuestions(db: Db, by: Person, typed: readonly string[]): Promise<{ added: number }> {
  const companies = await companiesOf(db);
  const list = [...new Map(typed.map((one) => one.replace(/\s+/g, " ").trim()).map((one) => [one.toLowerCase(), one])).values()];
  if (list.some((one) => namesUs(one, companies))) throw new AppError("answers_names_us");
  if (list.some((one) => PRIVATE.test(one))) throw new AppError("answers_private");
  // The sample's questions stand in the same table, and `question` is unique there.
  const known = new Set((await db.select({ question: aiQuestions.question }).from(aiQuestions)).map(({ question }) => question.toLowerCase()));
  const fresh = list.filter((one) => !known.has(one.toLowerCase()));
  if (fresh.length === 0) return { added: 0 };
  const start = Date.now();
  await changeIf(db, { no_access: mayEdit(db, by), questions_full: sql`(select count(*) from ai_questions where ${real}) + ${fresh.length} <= ${MOST_QUESTIONS}` }, fresh.flatMap((question, i) => {
    const id = newId();
    return [db.insert(aiQuestions).values({ id, question, createdBy: by.id, createdAt: new Date(start + i) }).onConflictDoNothing(), note(db, by, "answers.question_add", "ai_question", id)];
  }));
  return { added: fresh.length };
}

const isThere = (id: string) => sql`exists (select 1 from ai_questions where id = ${id})`;
export async function switchQuestion(db: Db, by: Person, id: string, on: boolean): Promise<void> {
  await changeIf(db, { no_access: mayEdit(db, by), not_found: isThere(id) }, [db.update(aiQuestions).set({ isActive: on }).where(eq(aiQuestions.id, id)), note(db, by, "answers.question_switch", "ai_question", id)]);
}
export async function removeQuestion(db: Db, by: Person, id: string): Promise<void> {
  await changeIf(db, { no_access: mayEdit(db, by), not_found: isThere(id) }, [db.delete(aiAnswers).where(eq(aiAnswers.questionId, id)), db.delete(aiQuestions).where(eq(aiQuestions.id, id)), note(db, by, "answers.question_remove", "ai_question", id)]);
}

export async function switchAsking(db: Db, by: Person, kind: AnswerKind, on: boolean): Promise<void> {
  const source = (await answerSources(db)).find((one) => one.kind === kind);
  if (!source || (on && source.status !== "connected")) throw new AppError("answers_not_ready");
  const actions = [...source.allowedActions.filter((action) => action !== ASK), ...(on ? [ASK] : [])];
  await changeIf(db, {
    no_access: isOwner(db, by.id),
    ...(on && { answers_not_ready: sql`exists (select 1 from sources where id = ${source.id} and status = 'connected')`, answers_no_questions: sql`exists (select 1 from ai_questions where is_active = 1 and ${real})` }),
  }, [db.update(sources).set({ allowedActions: actions }).where(eq(sources.id, source.id)), note(db, by, "answers.asking", "source", source.id)]);
}

export async function decideClaim(db: Db, by: Person, id: string, claim: string, to: Claims["found"][number]["state"], now = new Date()): Promise<void> {
  const [row] = await db.select({ claims: aiAnswers.claimsJson }).from(aiAnswers).where(eq(aiAnswers.id, id)).limit(1);
  const found = row ? claims.parse(row.claims).found : [];
  const at = found.findIndex((one) => one.id === claim);
  if (at < 0) throw new AppError("not_found");
  if (found[at]!.state === to) return; // pressed twice
  const path = `$.found[${at}]`, open = to === "open";
  // Only this one, so that two people deciding about two sentences at once both count.
  await changeIf(db, { no_access: mayEdit(db, by), not_found: sql`exists (select 1 from ai_answers where id = ${id} and claims_json ->> ${`${path}.id`} = ${claim})` }, [
    db.update(aiAnswers).set({ claimsJson: sql`json_set(claims_json, ${`${path}.state`}, ${to}, ${`${path}.by`}, ${open ? null : by.id}, ${`${path}.at`}, ${open ? null : now.toISOString()})` }).where(and(eq(aiAnswers.id, id))),
    note(db, by, "answers.claim", "ai_answer", id),
  ]);
}
