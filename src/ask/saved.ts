// Saved answers. Nothing about a question is stored until the person saves it.
import { and, desc, eq } from "drizzle-orm";
import { auditInsert } from "../core/audit.ts";
import { answerView } from "../core/contract.ts";
import { fingerprint, sameText } from "../core/crypto.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Actor } from "../core/http.ts";
import { openPages } from "../core/modules.ts";
import { isOpen, withoutClosed } from "../core/page-list.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { outputs, type Json } from "../db/schema.ts";
import { countForgotten } from "../your-data/forgotten.ts";
import type { Answer } from "./answer.ts";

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
  const text = JSON.stringify(answer);
  return `${await sign(env.ENCRYPTION_SECRET, actorId, forgotten, text)}.${text}`;
}

/** Saving twice keeps one copy: the ID comes from the signature. */
export async function saveAnswer(env: Env, db: Db, actor: Actor, ipHash: string, sealed: string): Promise<string> {
  const dot = sealed.indexOf(".");
  const text = sealed.slice(dot + 1);
  const signature = await sign(env.ENCRYPTION_SECRET, actor.id, await countForgotten(env), text);
  if (dot < 1 || !(await sameText(env.ENCRYPTION_SECRET, sealed.slice(0, dot), signature))) throw new AppError("answer_changed");
  const { sources, ...body } = answerView.parse(JSON.parse(text));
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
  if (rows.length === 0) return [];
  const pages = await pagesOf(db, actor.role);
  const seesCalls = actor.role !== "reader" || workspace.readersSeeTranscripts;
  return rows.flatMap((row) => {
    const parsed = answerView.safeParse({ ...(row.bodyJson as object), sources: row.sourcesJson });
    if (!parsed.success) return [];
    const { page, ...answer } = parsed.data;
    // A page can have been closed to them since, or their role changed.
    const closed = new Set(answer.sources.filter((source) => source.kind === "page" && !(source.link !== null && isOpen(pages, source.link))).map((source) => source.id));
    if (closed.size > 0) {
      answer.lines = answer.lines.map((line) => (line.some((part) => part.source !== null && closed.has(part.source)) ? [{ kind: "text" as const, text: "[Your role no longer sees this page]", source: null }] : line));
      answer.sources = answer.sources.filter((source) => !closed.has(source.id));
    }
    answer.sources = withoutClosed(pages, answer.sources);
    // Someone who has become a reader since keeps the answer, without the customers' words.
    if (!seesCalls) {
      answer.lines = answer.lines.map((line) => line.map((part) => (part.kind === "quote" ? { kind: "text" as const, text: "[Your role no longer sees this quote]", source: null } : part)));
      answer.sources = answer.sources.filter((source) => source.kind !== "quote");
      const left = new Set(answer.sources.map((source) => source.id));
      answer.lines = answer.lines.map((line) => line.map((part) => (part.source && !left.has(part.source) ? { ...part, source: null } : part)));
    }
    return [{ id: row.id, answer: { ...answer, ...(page && isOpen(pages, page.link) && { page }) } }];
  });
}

export async function deleteAnswer(db: Db, actor: Actor, ipHash: string, id: string): Promise<void> {
  const [row] = await db.select({ id: outputs.id }).from(outputs).where(and(mine(actor.id), eq(outputs.id, id))).limit(1);
  if (!row) throw new AppError("not_found");
  await db.batch([
    db.delete(outputs).where(and(mine(actor.id), eq(outputs.id, id))),
    auditInsert(db, { actorId: actor.id, action: "answer.delete", targetKind: "output", targetId: row.id, result: "ok", ipHash }),
  ]);
}
