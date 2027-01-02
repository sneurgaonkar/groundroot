// Removes a source and every row and file that came from it, a few hundred rows
// at a time. What belongs to a source is read from the database itself, so a
// new table can't be forgotten. Stopping and starting again is safe.
import { and, eq, inArray, isNull, notLike, sql } from "drizzle-orm";
import { forgetIndex } from "../groups/check.ts";
import { removeTranscripts } from "../calls/remove.ts";
import { AppError } from "../core/errors.ts";
import { dropUnfounded } from "../current/messages.ts";
import { forgetWeeks } from "../metrics/snapshots.ts";
import { forgetReports } from "../reports/saved.ts";
import { openDb } from "../db/index.ts";
import { crmText, DROP_ANSWERS } from "../crm-text/store.ts";
import { ROWS_AT_ONCE } from "../db/bulk.ts";
import { aiAnswers, alerts, auditEvents, jobs, outputs, proposals, SAMPLE_PREFIX, sitePages, sources } from "../db/schema.ts";
import { REPLACED } from "../ops/alerts.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { keepLock } from "../ops/locks.ts";
import { quote, readTables } from "../ops/tables.ts";
import { forgetOrphans } from "../voices/vectors.ts";
import { deleteLock, LOCK_MINUTES, syncLock, type SyncParams } from "./locks.ts";
import type { Steps, SyncResult } from "./run.ts";

const ROUNDS_PER_STEP = 20;
const CALLS_PER_STEP = 100;

export async function runDelete(env: Env, { sourceId, runId }: SyncParams, steps: Steps, now: () => Date): Promise<SyncResult> {
  const db = openDb(env);
  const stillMine = async () => {
    if (!(await keepLock(db, deleteLock(sourceId), runId, now(), LOCK_MINUTES))) throw new AppError("sync_lost_lock");
  };
  try {
    // What was said on its calls first: the word search holds copies, and it is told apart only by the lines themselves.
    let after: string | null = "";
    for (let n = 1; after !== null; n++) {
      const at: string = after;
      after = await steps.run(`calls ${n}`, async () => { await stillMine(); return removeCalls(env, sourceId, at, now()); });
    }
    for (let n = 1, more = true; more; n++) more = await steps.run(`files ${n}`, async () => { await stillMine(); return removeFiles(env, sourceId); });
    let from: number | null = 0;
    for (let n = 1; from !== null; n++) {
      const at: number = from;
      from = await steps.run(`rows ${n}`, async () => { await stillMine(); return removeRows(env.DB, sourceId, at); });
    }
    // What was written in this CRM went with its activity. The search for it holds copies.
    await steps.run("texts search", async () => { await stillMine(); await crmText.tidy(env); return true; });
    // Whatever the rows took along: the search by meaning goes by what is left. If it doesn't answer, the night does it.
    await steps.run("meaning", async () => { await stillMine(); await forgetOrphans(env); return true; });
    await steps.run("source", async () => {
      const [source] = await db.select({ id: sources.id, kind: sources.kind }).from(sources).where(eq(sources.id, sourceId));
      if (!source) return true; // this step was saved before, and is being repeated
      await stillMine();
      await db.batch([
        db.delete(proposals).where(eq(proposals.connectionId, sourceId)),
        // What an automation asked about a deal has its name, and the deal's ID in "automation:<trigger>:<ID>:...". All its deals are gone by now.
        db.run(sql`delete from decisions where kind = 'automation' and evidence_json ->> '$.about' like 'automation:deal_%' and not exists (select 1 from deals where deals.id = ('["' || replace(evidence_json ->> '$.about', ':', '","') || '"]') ->> '$[2]')`),
        // A note that waits can name a deal or a company. It goes when the record that it is about has gone.
        db.run(sql`delete from notes_waiting where status = 'waiting' and case substr(subject_ref, 1, instr(subject_ref, ':') - 1)
          when 'deal' then not exists (select 1 from deals where deals.id = substr(subject_ref, 6)) when 'lead' then not exists (select 1 from leads where leads.id = substr(subject_ref, 6))
          when 'email' then not exists (select 1 from activities where activities.id = substr(subject_ref, 7)) when 'owner' then not exists (select 1 from owners where owners.id = substr(subject_ref, 7))
          when 'call' then not exists (select 1 from calls where calls.id = substr(subject_ref, 6))
          when 'meeting' then not exists (select 1 from activities where activities.id = substr(subject_ref, 9)) and not exists (select 1 from meetings where meetings.id = substr(subject_ref, 9)) else 0 end`),
        db.run(sql`delete from automation_waits where status = 'waiting' and subject_ref like 'deal:%' and not exists (select 1 from deals where deals.id = substr(subject_ref, 6))`),
        // Suggestions for the Brain that stand on a stage, pipeline or form of this tool. Those that stand on its calls went with them.
        db.run(sql`delete from proposed_changes where exists (select 1 from json_each(evidence_json) e where e.type = 'object' and case when e.type = 'object' then e.value ->> 'row' end not in (select id from stages union all select id from pipelines union all select id from forms))`),
        ...dropUnfounded(db, { decided: true }),
        // The note on a draft that an automation started names the deal. The draft stays, because someone may have worked on it.
        db.run(sql`update outputs set body_json = json_set(body_json, '$.notes', json('["An automation started this for a deal that was deleted since."]')) where module = 'write' and body_json ->> '$.notes[0]' like 'An automation started this:%The deal is "%'`),
        // The counts from this file stand on our own pages, which have no source.
        ...(source.kind === "seo_files" ? [db.update(sitePages).set({ linksIn: null, linksOn: null, updatedAt: sql`${sitePages.updatedAt}` }).where(sql`${sitePages.linksIn} is not null and ${sitePages.id} not glob ${`${SAMPLE_PREFIX}*`}`)] : []),
        ...(source.kind === "search_console" ? forgetIndex(db) : []),
        // What an AI model answered is kept by the name of its company, not by a source.
        db.delete(aiAnswers).where(and(eq(aiAnswers.provider, source.kind), notLike(aiAnswers.id, `${SAMPLE_PREFIX}%`))),
        db.delete(sources).where(eq(sources.id, sourceId)),
        // After the source: these are the answers that quote what was written in a CRM that isn't there any more.
        ...DROP_ANSWERS.map((text) => db.run(sql.raw(text))),
        forgetWeeks(db, sourceId),
        forgetReports(db),
        // A brief holds names, deals and quotes of several sources at once. The ones that are still due are made again.
        db.delete(outputs).where(and(eq(outputs.module, "accounts"), eq(outputs.kind, "brief"))),
        db.update(alerts).set({ closedAt: now(), sentTo: REPLACED }).where(and(eq(alerts.subject, sourceId), isNull(alerts.closedAt))),
        db.delete(jobs).where(inArray(jobs.name, [syncLock(sourceId), deleteLock(sourceId)])),
        db.insert(auditEvents).values({ id: `${runId}-delete`, happenedAt: now(), actorId: null, action: "source.delete", targetKind: "source", targetId: sourceId, result: "ok" }),
      ]);
      return true;
    });
  } catch (error) {
    const code = codeOf(error);
    if (code === "sync_lost_lock") return { status: "stopped" };
    // The lock runs out within the hour, and then the scheduler starts it again.
    await steps.run("record failure", async () => { await recordError(db, code, "job:source_delete", runId); return true; });
    throw error;
  }
  return { status: "deleted" };
}

/** Returns whether there may be more. */
async function removeFiles(env: Env, sourceId: string): Promise<boolean> {
  const { objects, truncated } = await env.FILES.list({ prefix: `uploads/${sourceId}/` });
  if (objects.length > 0) await env.FILES.delete(objects.map(({ key }) => key));
  return truncated;
}

/** Some calls' transcripts, files, quotes and copies. Returns the last call it did, or null at the end. */
async function removeCalls(env: Env, sourceId: string, after: string, now: Date): Promise<string | null> {
  const { results } = await env.DB.prepare(`SELECT id FROM calls WHERE source_id = ?1 AND id > ?2 ORDER BY id LIMIT ${CALLS_PER_STEP}`).bind(sourceId, after).all<{ id: string }>();
  // The day matters only for quotes that stay, and here none does.
  if (results.length > 0) await removeTranscripts(env, results.map(({ id }) => id), { keepApproved: false, zone: "UTC", now });
  return results.length === CALLS_PER_STEP ? results.at(-1)!.id : null;
}

/** Goes through the list of statements from number `from`. Returns where to go on, or null at the end. */
async function removeRows(db: D1Database, sourceId: string, from: number): Promise<number | null> {
  const list = await statements(db);
  let at = from;
  for (let round = 0; round < ROUNDS_PER_STEP && at < list.length; round++) {
    const { meta } = await db.prepare(list[at]!).bind(sourceId).run();
    if (meta.changes === 0) at++;
  }
  return at < list.length ? at : null;
}

/** Each is repeated until it changes nothing. Rows that point to others go first. */
async function statements(db: D1Database): Promise<string[]> {
  const tables = (await readTables(db)).filter(({ name }) => name !== "sources");
  const owned = new Set(tables.filter(({ columns }) => columns.includes("source_id")).map(({ name }) => name));
  const list: string[] = [];
  for (const { name, parents } of tables.toReversed()) {
    const table = quote(name);
    for (const parent of parents.filter((one) => owned.has(one.table))) {
      const column = quote(parent.column);
      const others = owned.has(name) && !parent.required ? " AND t.source_id <> ?1" : "";
      const linked = `(SELECT t.id FROM ${table} t JOIN ${quote(parent.table)} p ON p.id = t.${column} WHERE p.source_id = ?1${others} LIMIT ${ROWS_AT_ONCE})`;
      list.push(parent.required ? `DELETE FROM ${table} WHERE id IN ${linked}` : `UPDATE ${table} SET ${column} = NULL WHERE id IN ${linked}`);
    }
    if (owned.has(name)) list.push(`DELETE FROM ${table} WHERE id IN (SELECT id FROM ${table} WHERE source_id = ?1 LIMIT ${ROWS_AT_ONCE})`);
  }
  return list;
}
