// The one place where a transcript goes: when its time is over, when someone
// deletes a call, and when a source is removed with its data. Anything new that
// is made from transcripts, such as a second kind of search, is cleaned in
// removeTranscripts, and then it is clean in all three.
import { dropFromIndex } from "../ask/words.ts";
import { auditInsert } from "../core/audit.ts";
import { localDay } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import type { Actor } from "../core/http.ts";
import type { Db } from "../db/index.ts";
import { forgetVectors } from "../voices/vectors.ts";
import { dropWords } from "../your-data/person.ts";
import { WRITE_UPS_OF } from "./write-ups.ts";
import { addPrints, recordPrint } from "../your-data/forgotten.ts";

type Row = { id: string; startedAt: number; fileKey: string | null };

/**
 * Deletes what was said on these calls: the lines, the files, their copies in
 * the word search, the quotes, the write-up, and suggestions and questions for the Brain that stand on them. With `keepApproved`, quotes that a person
 * approved stay, and keep their call and its day. The calls themselves stay.
 * Safe to repeat after a stop at any point.
 */
export async function removeTranscripts(env: Pick<Env, "DB" | "SEARCH" | "FILES">, callIds: readonly string[], { keepApproved, zone, now }: { keepApproved: boolean; zone: string; now: Date }): Promise<void> {
  const { DB, FILES } = env;
  const ids = JSON.stringify(callIds);
  const these = "(SELECT value FROM json_each(?1))";
  const quotes = `quotes WHERE (call_id IN ${these} OR utterance_id IN (SELECT id FROM utterances WHERE call_id IN ${these}))${keepApproved ? " AND approved_for_use = 0" : ""}`;
  const [calls, lines, gone] = await DB.batch<Row>([
    DB.prepare(`SELECT id, started_at AS startedAt, file_key AS fileKey FROM calls WHERE id IN ${these}`).bind(ids),
    DB.prepare(`SELECT id FROM utterances WHERE is_customer = 1 AND call_id IN ${these}`).bind(ids),
    DB.prepare(`SELECT id FROM ${quotes}`).bind(ids),
  ]);
  const files = calls!.results.flatMap(({ fileKey }) => fileKey ?? []);
  // The address of a file is forgotten only after the file is gone, so a stop in between can't leave one that nothing points to.
  if (files.length > 0) await FILES.delete(files);
  const days = JSON.stringify(calls!.results.map(({ id, startedAt }) => [id, localDay(new Date(startedAt), zone)]));
  await DB.batch([
    // A write-up says again what was said, so it has no longer life than the words.
    DB.prepare(`${WRITE_UPS_OF} ${these}`).bind(ids),
    ...(keepApproved ? [DB.prepare(`UPDATE quotes SET call_id = d.call, said_on = coalesce(said_on, d.day)
      FROM (SELECT value ->> 0 AS call, value ->> 1 AS day FROM json_each(?1)) d
      WHERE approved_for_use = 1 AND (quotes.call_id = d.call OR quotes.utterance_id IN (SELECT id FROM utterances WHERE call_id = d.call))`).bind(days)] : []),
    DB.prepare(`DELETE FROM ${quotes}`).bind(ids),
    // A suggestion for the Brain stands on what was said. One that was turned down stays while the call does, so that the idea doesn't come back from another call.
    DB.prepare(`DELETE FROM proposed_changes WHERE ${keepApproved ? "status = 'open' AND " : ""}EXISTS (SELECT 1 FROM json_each(evidence_json) e WHERE CASE WHEN e.type = 'object' THEN e.value ->> 'line' END IN (SELECT id FROM utterances WHERE call_id IN ${these}))`).bind(ids),
    DB.prepare(`DELETE FROM decisions WHERE kind = 'current' AND ${keepApproved ? "status = 'open' AND " : ""}EXISTS (SELECT 1 FROM json_each(evidence_json, '$.items') e WHERE CASE WHEN e.type = 'object' THEN e.value ->> 'line' END IN (SELECT id FROM utterances WHERE call_id IN ${these}))`).bind(ids),
    DB.prepare(`DELETE FROM utterances WHERE call_id IN ${these}`).bind(ids),
    DB.prepare(`UPDATE calls SET file_key = NULL, read_state = NULL, transcript_deleted_at = coalesce(transcript_deleted_at, ?2), updated_at = ?2 WHERE id IN ${these}`).bind(ids, now.getTime()),
  ]);
  // Last, so that a search at this very moment can't copy a line into it again. If this part
  // stops, the nightly tidy-up finds more copies than lines and builds the word search anew.
  const removed = [...lines!.results, ...gone!.results].map(({ id }) => id);
  await dropFromIndex(env, removed);
  await forgetVectors(env, removed);
}

/** Deletes one call and everything taken from it. If it stops partway, the call is still listed, and deleting it again finishes the work. */
export async function deleteCall({ env, db, actor, ipHash }: { env: Env; db: Db; actor: Actor; ipHash: string }, id: string, zone: string, now: Date): Promise<void> {
  const { DB } = env;
  const call = await DB.prepare("SELECT c.external_id AS externalId, s.kind AS tool FROM calls c JOIN sources s ON s.id = c.source_id WHERE c.id = ?1").bind(id).first<{ externalId: string; tool: string }>();
  if (!call) throw new AppError("not_found");
  const [lines, quotes] = await DB.batch<{ id: string; text: string }>([
    // Only the customers' words are looked for elsewhere. What your own team says may come from your own documents.
    DB.prepare("SELECT id, text FROM utterances WHERE call_id = ?1 AND is_customer = 1").bind(id),
    DB.prepare("SELECT id, text FROM quotes WHERE call_id = ?1 OR utterance_id IN (SELECT id FROM utterances WHERE call_id = ?1)").bind(id),
  ]);
  await dropWords(env, { said: [...lines!.results, ...quotes!.results], quoteIds: quotes!.results.map((one) => one.id), callId: id });
  await removeTranscripts(env, [id], { keepApproved: false, zone, now });
  const audit = auditInsert(db, { actorId: actor.id, action: "call.delete", targetKind: "call", targetId: id, result: "ok", ipHash }).toSQL();
  await DB.batch([
    // The recorder still has this call. The print keeps it from coming back, and an answer or export made before this moment can't be saved with its words.
    ...addPrints(DB, [await recordPrint(env.ENCRYPTION_SECRET, call.tool, "calls", call.externalId)]),
    DB.prepare("DELETE FROM calls WHERE id = ?1").bind(id),
    DB.prepare(audit.sql).bind(...audit.params),
  ]);
}
