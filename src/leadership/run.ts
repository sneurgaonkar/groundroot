// Makes this month's summary in the background: freeze the numbers and put the
// text together, then let the AI improve the wording. After the first step the
// summary is complete, so whatever goes wrong later, there is something to read.
import { askModel, type AskModel } from "../ai/index.ts";
import { auditInsert } from "../core/audit.ts";
import { localDay } from "../core/dates.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { Workspace } from "../core/module.ts";
import { openDb, type Db } from "../db/index.ts";
import { workspace } from "../db/schema.ts";
import type { RunStep } from "../ops/backup.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { finishFailed, finishOk, keepLock, takeLock } from "../ops/locks.ts";
import { makeBody } from "./draft.ts";
import { listSummaries, loadSummary, nextVersion, saveDraft, saveWriting } from "./store.ts";
import { needsWriting, writeSummary } from "./write.ts";

defineErrors({
  summary_running: { status: 409, what: "A summary is being made right now.", next: "Wait a minute. It shows up here by itself." },
  summary_not_started: { status: 503, what: "The summary couldn't be started.", next: "Try again in a few minutes." },
  summary_lost_lock: { status: 500, what: "The summary took too long and was stopped.", next: "Make it again." },
});

export const LOCK = "leadership_summary";
const LOCK_MINUTES = 30;
export type SummaryWork = { work: "summary"; month: string; by: string | null };
export const monthOf = (now: Date, { timeZone }: Pick<Workspace, "timeZone">): string => localDay(now, timeZone).slice(0, 7);

export async function startSummary(env: Env, db: Db, settings: Workspace, replace: boolean, by: { id: string; ipHash: string } | null, now: Date): Promise<string> {
  const month = monthOf(now, settings);
  if (!replace && (await listSummaries(db)).some((one) => one.month === month && one.status === "draft")) throw new AppError("summary_has_draft");
  const id = `summary-${newId()}`;
  if (!(await takeLock(db, LOCK, id, now, LOCK_MINUTES))) throw new AppError("summary_running");
  try {
    await auditInsert(db, { actorId: by?.id ?? null, action: "summary.make", targetKind: "summary", targetId: id, result: "ok", ipHash: by?.ipHash ?? null });
    await env.BACKUP.create({ id, params: { work: "summary", month, by: by?.id ?? null } });
  } catch (error) {
    await fail(db, id, codeOf(error));
    throw new AppError("summary_not_started");
  }
  return id;
}

async function fail(db: Db, id: string, code: string): Promise<void> {
  await recordError(db, code, "job:leadership_summary");
  await finishFailed(db, LOCK, id, code);
}

/** Every step can run twice: each finds what the first try left and adds nothing. */
export async function runSummary(env: Env, id: string, { month, by }: SummaryWork, step: RunStep, ask: AskModel = askModel, now = () => new Date()): Promise<{ bytes: number }> {
  const db = openDb(env);
  const settings = async (): Promise<Workspace> => {
    if (!(await keepLock(db, LOCK, id, now(), LOCK_MINUTES))) throw new AppError("summary_lost_lock");
    const [row] = await db.select().from(workspace).limit(1);
    if (!row) throw new AppError("not_found");
    return row;
  };
  try {
    const made = await step("draft", async () => {
      const body = await makeBody({ db, workspace: await settings(), now: now() }, month, await nextVersion(db, month));
      try {
        return await saveDraft(db, id, body, by, now());
      } catch (error) {
        // While this one was put together, an owner made one. Theirs counts.
        if (by === null && codeOf(error) === "summary_has_draft") return null;
        throw error;
      }
    });
    if (made !== null) await step("write", async () => {
      await settings();
      const summary = await loadSummary(db, made);
      // Someone approved, changed or replaced it meanwhile. Theirs counts.
      if (!summary || summary.status !== "draft" || summary.body.rev > 0 || !needsWriting(summary.body)) return "kept";
      try {
        await saveWriting(db, made, await writeSummary({ env, db, now: now() }, ask, summary.body));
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
