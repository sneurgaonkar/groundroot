// Every night: transcripts that are older than the owner wants to keep them go,
// and so does what was written in the CRM that long ago.
import { AppError, defineErrors } from "../core/errors.ts";
import { crmText, dropAnswers } from "../crm-text/store.ts";
import type { Workspace } from "../core/module.ts";
import { removeTranscripts } from "./remove.ts";
import { oldest } from "./save.ts";
import { FILE_SOURCE } from "./upload.ts";

defineErrors({ calls_not_all_deleted: { status: 500, what: "There were more old transcripts, or more old text from your CRM, than one night can delete.", next: "Nothing to do. The next night goes on." } });

const CALLS_AT_ONCE = 200;
/** D1 answers 1,000 questions in one run, and each round takes about ten. */
const ROUNDS = 60;
const DAY = 86_400_000;

/** Calls that still hold words. The sample company never ages: its days are made up. */
const OLD = `FROM calls c WHERE c.started_at < ?1 AND (c.read_state IS NOT NULL OR c.file_key IS NOT NULL OR EXISTS (SELECT 1 FROM utterances u WHERE u.call_id = c.id))
  AND NOT EXISTS (SELECT 1 FROM sources s WHERE s.id = c.source_id AND s.route = 'sample')`;

export const countOld = async ({ DB }: Pick<Env, "DB">, keepDays: number, now: Date): Promise<number> =>
  (await DB.prepare(`SELECT count(*) AS n ${OLD}`).bind(oldest(keepDays, now).getTime()).first<number>("n"))!;

export async function expireCalls({ env, now, workspace }: { env: Env; now: Date; workspace: Workspace }): Promise<void> {
  const before = oldest(workspace.transcriptDays, now).getTime();
  for (let round = 0; ; round++) {
    const { results } = await env.DB.prepare(`SELECT c.id ${OLD} ORDER BY c.started_at LIMIT ${CALLS_AT_ONCE}`).bind(before).all<{ id: string }>();
    if (results.length === 0) break;
    if (round === ROUNDS) throw new AppError("calls_not_all_deleted");
    await removeTranscripts(env, results.map(({ id }) => id), { keepApproved: true, zone: workspace.timeZone, now });
  }
  await dropLostFiles(env, now);
}

/** The same days count for the texts from a CRM. What an owner turned off goes too, if a sync didn't get to it. */
export async function expireCrmTexts({ env, now, workspace }: { env: Env; now: Date; workspace: Workspace }): Promise<void> {
  await env.DB.batch(dropAnswers(env));
  for (let round = 0; await crmText.drop(env, { keepDays: workspace.transcriptDays, now }); round++) if (round === ROUNDS / 2) throw new AppError("calls_not_all_deleted");
  await crmText.tidy(env);
}

/** An upload that stopped between its file and its row leaves a file that nothing points to. */
async function dropLostFiles({ DB, FILES }: Env, now: Date): Promise<void> {
  const source = await DB.prepare("SELECT id FROM sources WHERE kind = ?1").bind(FILE_SOURCE).first<string>("id");
  if (!source) return;
  let cursor: string | undefined;
  do {
    const list = await FILES.list({ prefix: `uploads/${source}/calls/`, cursor });
    // One from the last day may belong to an upload that is still going on.
    const keys = list.objects.filter(({ uploaded }) => now.getTime() - uploaded.getTime() > DAY).map(({ key }) => key);
    const { results } = await DB.prepare("SELECT file_key AS key FROM calls WHERE source_id = ?1 AND file_key IN (SELECT value FROM json_each(?2))").bind(source, JSON.stringify(keys)).all<{ key: string }>();
    const known = new Set(results.map(({ key }) => key));
    const lost = keys.filter((key) => !known.has(key));
    if (lost.length > 0) await FILES.delete(lost);
    cursor = list.truncated ? list.cursor : undefined;
  } while (cursor);
}
