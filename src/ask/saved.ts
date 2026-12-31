// Saved answers: single ones that a person keeps for good. Their chats are in chats.ts.
import { and, desc, eq } from "drizzle-orm";
import { auditInsert } from "../core/audit.ts";
import { answerView } from "../core/contract.ts";
import { fingerprint, sameText } from "../core/crypto.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Actor } from "../core/http.ts";
import { openPages } from "../core/modules.ts";
import type { Workspace } from "../core/module.ts";
import { marksAreOn } from "../crm-text/store.ts";
import type { Db } from "../db/index.ts";
import { outputs, type Json } from "../db/schema.ts";
import { countForgotten } from "../your-data/forgotten.ts";
import type { Answer } from "./answer.ts";
import { seenNow } from "./seen.ts";

defineErrors({
  answer_changed: { status: 400, what: "That answer is out of date or isn't one we gave you, so it wasn't saved.", next: "Ask the question again, then save the new answer." },
  answers_full: { status: 409, what: "You already have 200 saved answers, which is the most we keep for one person.", next: "Delete a few, then save this one again." },
});

const MODULE = "ask";
const MOST = 200;
/** Whose answer it is. The table has no column for that, so it goes in subject_ref. */
const mine = (actorId: string) => and(eq(outputs.module, MODULE), eq(outputs.kind, "answer"), eq(outputs.subjectRef, `user:${actorId}`));
/**
 * How many were forgotten before the answer was made is part of it. An answer still open
 * on a screen may quote someone forgotten since, so it can't be saved any more.
 */
const sign = (secret: string, actorId: string, forgotten: number, text: string) => fingerprint(secret, "ask.answer", `${actorId}|${forgotten}|${text}`);


/** The answer with our signature, so that only what we checked can be saved, and only by who asked. */
export async function seal(env: Env, actorId: string, answer: Answer, forgotten: number): Promise<string> {
  // Always in the order of the form, so that the same answer read back from a chat gets the same signature.
  const text = JSON.stringify(answerView.parse(answer));
  return `${await sign(env.ENCRYPTION_SECRET, actorId, forgotten, text)}.${text}`;
}

/** Saving twice keeps one copy: the ID comes from the signature. */
export async function saveAnswer(env: Env, db: Db, actor: Actor, ipHash: string, sealed: string): Promise<string> {
  const dot = sealed.indexOf(".");
  const text = sealed.slice(dot + 1);
  const signature = await sign(env.ENCRYPTION_SECRET, actor.id, await countForgotten(env), text);
  if (dot < 1 || !(await sameText(env.ENCRYPTION_SECRET, sealed.slice(0, dot), signature))) throw new AppError("answer_changed");
  const { sources, ...body } = answerView.parse(JSON.parse(text));
  // It was still open on a screen when an owner turned that text off.
  if (!(await marksAreOn(env, sources.flatMap(({ crm }) => crm ?? [])))) throw new AppError("answer_changed");
  const id = (await fingerprint(env.ENCRYPTION_SECRET, "ask.id", signature)).replace(/[^A-Za-z0-9]/g, "").slice(0, 32);
  const kept = await db.select({ id: outputs.id }).from(outputs).where(mine(actor.id)).limit(MOST);
  if (kept.some((row) => row.id === id)) return id;
  if (kept.length >= MOST) throw new AppError("answers_full");
  await db.batch([
    db.insert(outputs).values({ id, module: MODULE, kind: "answer", subjectRef: `user:${actor.id}`, bodyJson: body as Json, sourcesJson: sources as Json, status: "draft" }).onConflictDoNothing(),
    auditInsert(db, { actorId: actor.id, action: "answer.save", targetKind: "output", targetId: id, result: "ok", ipHash }),
  ]);
  return id;
}

export async function listAnswers(db: Db, actor: Actor, workspace: Workspace, pagesOf: typeof openPages = openPages): Promise<{ id: string; answer: Answer }[]> {
  const rows = await db.select().from(outputs).where(mine(actor.id)).orderBy(desc(outputs.createdAt), desc(outputs.id)).limit(MOST);
  const kept = rows.flatMap((row) => {
    const parsed = answerView.safeParse({ ...(row.bodyJson as object), sources: row.sourcesJson });
    // It wasn't saved who could read calls then, so it is taken as if they could.
    return parsed.success ? [{ id: row.id, answer: parsed.data, sawCalls: true }] : [];
  });
  if (kept.length === 0) return [];
  const seen = await seenNow(db, actor.role, workspace, await pagesOf(db, actor.role), kept);
  return kept.map(({ id }, i) => ({ id, answer: seen[i]! }));
}

export async function deleteAnswer(db: Db, actor: Actor, ipHash: string, id: string): Promise<void> {
  const [row] = await db.select({ id: outputs.id }).from(outputs).where(and(mine(actor.id), eq(outputs.id, id))).limit(1);
  if (!row) throw new AppError("not_found");
  await db.batch([
    db.delete(outputs).where(and(mine(actor.id), eq(outputs.id, id))),
    auditInsert(db, { actorId: actor.id, action: "answer.delete", targetKind: "output", targetId: row.id, result: "ok", ipHash }),
  ]);
}
