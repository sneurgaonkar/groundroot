// Makes a week's review in the background: freeze the numbers, put the review
// together, let the AI write around them. After the second step the review is
// complete, so whatever goes wrong later, there is something to read.
import { and, eq } from "drizzle-orm";
import { askModel, type AskModel } from "../ai/index.ts";
import { auditInsert } from "../core/audit.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { Workspace } from "../core/module.ts";
import { openDb, type Db } from "../db/index.ts";
import { jobs, outputs, workspace } from "../db/schema.ts";
import { finishedWeeks } from "../metrics/index.ts";
import { saveWeeks } from "../metrics/snapshots.ts";
import type { RunStep } from "../ops/backup.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { finishFailed, finishOk, keepLock, takeLock } from "../ops/locks.ts";
import { subjectOf } from "./body.ts";
import { makeDraft } from "./draft.ts";
import { isReview, loadReview, nextVersion, saveDraft, saveWriting } from "./store.ts";
import { needsWriting, writeReview } from "./write.ts";

defineErrors({
  review_running: { status: 409, what: "A review is being made right now.", next: "Wait a minute. It shows up here by itself." },
  review_not_started: { status: 503, what: "The review couldn't be started.", next: "Try again in a few minutes." },
  review_week: { status: 400, what: "There can't be a review of that week.", next: "Choose one of the finished weeks in the list." },
  review_lost_lock: { status: 500, what: "The review took too long and was stopped.", next: "Make it again." },
});

const LOCK = "weekly_review";
const LOCK_MINUTES = 30;
export type ReviewWork = { work: "review"; week: string; by: string | null };

export async function startReview(env: Env, db: Db, settings: Workspace, input: { week: string; replace: boolean }, by: { id: string; ipHash: string } | null, now: Date): Promise<string> {
  if (!finishedWeeks({ now, workspace: settings }).some((week) => week.from === input.week)) throw new AppError("review_week");
  const [draft] = await db.select({ id: outputs.id }).from(outputs).where(and(isReview, eq(outputs.subjectRef, subjectOf(input.week)), eq(outputs.status, "draft"))).limit(1);
  if (draft && !input.replace) throw new AppError("review_has_draft");
  const id = `review-${newId()}`;
  if (!(await takeLock(db, LOCK, id, now, LOCK_MINUTES))) throw new AppError("review_running");
  try {
    await auditInsert(db, { actorId: by?.id ?? null, action: "review.make", targetKind: "review", targetId: id, result: "ok", ipHash: by?.ipHash ?? null });
    await env.BACKUP.create({ id, params: { work: "review", week: input.week, by: by?.id ?? null } });
  } catch (error) {
    await fail(db, id, codeOf(error));
    throw new AppError("review_not_started");
  }
  return id;
}

async function fail(db: Db, id: string, code: string): Promise<void> {
  await recordError(db, code, "job:weekly_review");
  await finishFailed(db, LOCK, id, code);
}

/** Every step can run twice: each finds what the first try left and adds nothing. */
export async function runReview(env: Env, id: string, { week, by }: ReviewWork, step: RunStep, ask: AskModel = askModel, now = () => new Date()): Promise<{ bytes: number }> {
  const db = openDb(env);
  const settings = async (): Promise<Workspace> => {
    if (!(await keepLock(db, LOCK, id, now(), LOCK_MINUTES))) throw new AppError("review_lost_lock");
    const [row] = await db.select().from(workspace).limit(1);
    if (!row) throw new AppError("not_found");
    return row;
  };
  try {
    await step("freeze", async () => { await saveWeeks({ db, now: now(), workspace: await settings() }); return true; });
    const made = await step("draft", async () => {
      const draft = await makeDraft({ db, workspace: await settings(), now: now() }, id, week, await nextVersion(db, week));
      try {
        await saveDraft(db, draft, by, now());
      } catch (error) {
        // While this one was put together, someone started on the draft that is there. Theirs counts.
        if (by === null && codeOf(error) === "review_has_draft") return null;
        throw error;
      }
      return draft.id;
    });
    if (made !== null) await step("write", async () => {
      await settings();
      const review = await loadReview(db, made);
      // Someone approved, changed or replaced it meanwhile. Theirs counts.
      if (!review || review.status !== "draft" || review.body.rev > 0 || !needsWriting(review)) return "kept";
      try {
        await saveWriting(db, made, await writeReview({ env, db, now: now() }, ask, review));
        return "ai";
      } catch (error) {
        const code = codeOf(error);
        if (!code.startsWith("ai_")) throw error;
        // The plain text is already there, and the page says why it is plain.
        await saveWriting(db, made, { code });
        return code;
      }
    });
    await step("finish", async () => { await finishOk(db, LOCK, id, now()); return true; });
    return { bytes: 0 };
  } catch (error) {
    const code = codeOf(error);
    await step("record failure", async () => { await fail(db, id, code); return true; });
    throw error;
  }
}

/** Is one being made, and if the last try failed: what to do now. */
export async function readMaking(db: Db, now: Date): Promise<{ running: boolean; error: { what: string; next: string } | null }> {
  const [row] = await db.select().from(jobs).where(eq(jobs.name, LOCK)).limit(1);
  const running = row?.lockedUntil !== null && row?.lockedUntil !== undefined && row.lockedUntil > now;
  if (running || !row) return { running, error: null };
  // A lock that ran out was never given back, so that run died partway.
  const code = row.lockToken ? "review_lost_lock" : row.lastErrorCode;
  if (!code) return { running: false, error: null };
  return { running: false, error: { what: "The last review couldn't be finished.", next: "Make it again. If it keeps failing, look at Health for the reason." } };
}
