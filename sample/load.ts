// Puts the sample into the database and takes it out again. Each of the two is
// one batch(), which D1 saves whole or not at all. So the row "smp_source"
// exists only when the whole sample does, and stopping halfway leaves nothing.
import { getTableColumns, getTableName } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import type { z } from "zod";
import { auditInsert } from "../src/core/audit.ts";
import type { sampleView } from "../src/core/contract.ts";
import { emailFingerprint, encryptText } from "../src/core/crypto.ts";
import { openDb } from "../src/db/index.ts";
import { keptDays } from "../src/events/store.ts";
import * as schema from "../src/db/schema.ts";
import { forgetOrphans } from "../src/voices/vectors.ts";
import { customerRows } from "./customers.ts";
import { localDay } from "./dates.ts";
import { generateSample, SOURCE_ID } from "./generate.ts";

type SampleEnv = Pick<Env, "DB" | "SEARCH" | "ENCRYPTION_SECRET">;
/** Who asked, for the audit log. Left out, the log shows that no person did. */
export type By = { actorId: string; ipHash?: string };

/** Raise it when the sample's words or numbers change, so that an old copy is replaced. */
const VERSION = 17;
const ROWS_AT_ONCE = 1_000;
const OURS = `GLOB '${schema.SAMPLE_PREFIX}*'`;

/** Every table that can hold sample rows. A table comes after the ones it points to. */
const TABLES = ["sources", "syncCursors", "syncRuns", "owners", "companies", "accountLists", "accountListCompanies", "companyNews", "subscriptions", "revenueMonths", "people", "campaigns", "eventPeople", "emailResults", "optOuts", "leads", "pipelines", "stages", "forms", "deals", "dealEvents", "dealPeople", "routingRules", "activities", "dailyMetrics", "searchRows", "sitePages", "pageGroups", "settingsSnapshots", "metricSnapshots", "calls", "utterances", "meetings", "tickets", "changes", "watchedPages", "facts", "factSources", "aiQuestions", "aiAnswers", "linkSuggestions", "proposedChanges", "documents", "quotes", "decisions", "moduleRuns", "outputs", "findings", "reasons", "proposals"] as const;
const COUNTED = ["companies", "people", "leads", "deals", "calls", "meetings", "campaigns", "facts", "documents", "quotes"] as const;

/** One bound value, however many rows: D1 allows about 100 values and a string of 2 MB in one statement. */
function insertRows(db: D1Database, table: SQLiteTable, rows: readonly object[]): D1PreparedStatement[] {
  if (rows.length === 0) return [];
  const columns = Object.entries(getTableColumns(table) as Record<string, SQLiteColumn>).filter(([key]) => key in rows[0]!);
  const names = columns.map(([, column]) => `"${column.name}"`).join(", ");
  const values = columns.map((_, i) => `value ->> ${i}`).join(", ");
  const sql = `INSERT INTO "${getTableName(table)}" (${names}) SELECT ${values} FROM json_each(?1)`;
  const plain = rows.map((row) => columns.map(([key, column]) => {
    const value = (row as Record<string, unknown>)[key] ?? null;
    return value === null ? null : column.mapToDriverValue(value);
  }));
  return Array.from({ length: Math.ceil(plain.length / ROWS_AT_ONCE) }, (_, i) => db.prepare(sql).bind(JSON.stringify(plain.slice(i * ROWS_AT_ONCE, (i + 1) * ROWS_AT_ONCE))));
}

/** Deletes sample rows only. A row someone made themselves stays, and loses its link to a sample company or deal. */
function removeRows(db: D1Database): D1PreparedStatement[] {
  const links = [["quotes", "company_id"], ["people", "company_id"], ["leads", "company_id"], ["meetings", "company_id"], ["calls", "company_id"], ["calls", "deal_id"], ["deals", "company_id"], ["tickets", "company_id"], ["subscriptions", "company_id"], ["revenue_months", "company_id"]];
  return [
    ...links.map(([table, column]) => `UPDATE "${table}" SET "${column}" = NULL WHERE "${column}" ${OURS} AND id NOT ${OURS}`),
    // A sync record belongs to the sample source whatever its own id is.
    ...["sync_cursors", "sync_runs"].map((table) => `DELETE FROM "${table}" WHERE source_id = '${SOURCE_ID}'`),
    // The reports were counted with these rows.
    "DELETE FROM report_cache",
    ...TABLES.toReversed().map((name) => `DELETE FROM "${getTableName(schema[name])}" WHERE id ${OURS}`),
  ].map((sql) => db.prepare(sql));
}

function audit(env: SampleEnv, action: string, by: By | undefined): D1PreparedStatement {
  const { sql, params } = auditInsert(openDb(env), { actorId: by?.actorId ?? null, action, targetKind: "source", targetId: SOURCE_ID, result: "ok", ipHash: by?.ipHash }).toSQL();
  return env.DB.prepare(sql).bind(...params);
}

export async function readSample(env: Pick<Env, "DB">): Promise<z.infer<typeof sampleView>> {
  const parts = COUNTED.map((name) => `(SELECT count(*) FROM "${name}" WHERE id ${OURS}) AS "${name}"`).join(", ");
  const row = await env.DB.prepare(`SELECT EXISTS(SELECT 1 FROM sources WHERE id = '${SOURCE_ID}') AS loaded, ${parts}`).first<Record<string, number>>();
  const { loaded, ...counts } = row!;
  return { loaded: loaded === 1, counts };
}

/**
 * Loads the sample as of `now`. Loading again on the same day changes nothing.
 * On a later day it replaces the sample, so that it ends with last week again.
 */
export async function loadSample(env: SampleEnv, workspace: { timeZone: string }, now: Date, by?: By) {
  const today = localDay(now, workspace.timeZone);
  const position = `${VERSION}|${today}|${workspace.timeZone}`;
  const saved = await env.DB.prepare("SELECT position FROM sync_cursors WHERE id = 'smp_cursor'").first<string>("position");
  if (saved === position) return readSample(env);

  const { people, emailResults, eventPeople, meetings, facts, documents, sources, owners, ...rest } = generateSample(today, workspace.timeZone), older = customerRows(today, workspace.timeZone, SOURCE_ID);
  const secret = env.ENCRYPTION_SECRET;
  const hashes = new Map(await Promise.all(people.map(async ({ email }) => [email, await emailFingerprint(secret, email)] as const)));
  const sealed = await Promise.all(people.map(async ({ email, ...person }) => ({ ...person, emailHash: hashes.get(email)!, emailEncrypted: await encryptText(secret, `person:${person.id}`, email) })));

  const eventDays = await keptDays(openDb(env));
  // Only one approved fact may hold a key. If someone approved their own, theirs stands and ours comes in as a draft.
  const { results } = await env.DB.prepare(`SELECT key FROM facts WHERE status = 'approved' AND id NOT ${OURS}`).all<{ key: string }>();
  const taken = new Set(results.map((row) => row.key));
  // The same for a document that someone edited or imported: theirs stands, and ours stays out.
  const { results: papers } = await env.DB.prepare(`SELECT DISTINCT slug FROM documents WHERE id NOT ${OURS}`).all<{ slug: string }>();
  const kept = new Set(papers.map((row) => row.slug));

  const rows: Partial<Record<(typeof TABLES)[number], readonly object[]>> = {
    ...rest, activities: [...rest.activities, ...older.activities], // Rows are saved with the columns of the first one, so each needs the day.
    quotes: [...rest.quotes.map((quote) => ({ ...quote, saidOn: null })), ...older.quotes],
    sources: sources.map((source) => ({ ...source, lastOkAt: now })),
    syncCursors: [{ id: "smp_cursor", sourceId: SOURCE_ID, object: "sample", position, updatedThrough: now }],
    people: sealed,
    // Kept for as long as an owner set for real ones. Loading the sample again brings them back.
    eventPeople: await Promise.all(eventPeople.map(async ({ email, name, ...person }) => ({
      ...person, emailHash: hashes.get(email) ?? await emailFingerprint(secret, email), emailEncrypted: await encryptText(secret, `event-email:${person.id}`, email), nameEncrypted: name && await encryptText(secret, `event-name:${person.id}`, name), expiresAt: new Date(now.getTime() + eventDays * 86_400_000),
    }))),
    emailResults: emailResults.map(({ email, ...result }) => ({ ...result, emailHash: hashes.get(email)!, personId: people.findLast((one) => one.email === email)!.id })),
    // Only those who said so in reply to an email. The CRM knows the others.
    optOuts: emailResults.filter(({ event }) => event === "opted_out").map(({ email, happenedOn }, i) => ({ id: `smp_optout_${i + 1}`, emailHash: hashes.get(email)!, origin: "results", optedOutAt: new Date(`${happenedOn}T12:00:00Z`) })),
    owners: owners.map(({ email, ...owner }) => ({ ...owner, emailHash: hashes.get(email)! })),
    meetings: meetings.map(({ guests, ...meeting }) => ({ ...meeting, guestsHashJson: guests.map((email) => hashes.get(email)!) })),
    documents: documents.filter((document) => !kept.has(document.slug)),
    facts: facts.map((fact) => (taken.has(fact.key) ? { ...fact, status: "draft", approvedBy: null, approvedAt: null } : fact)),
  };
  await env.DB.batch([...removeRows(env.DB), ...TABLES.flatMap((name) => insertRows(env.DB, schema[name], rows[name] ?? [])), audit(env, "sample.load", by)]);
  return readSample(env);
}

/** Removes every sample row and nothing else. Doing it twice is fine. */
export async function removeSample(env: SampleEnv, by?: By) {
  const before = await readSample(env);
  if (!before.loaded) return before;
  await env.DB.batch([...removeRows(env.DB), audit(env, "sample.remove", by)]);
  await forgetOrphans(env);
  return readSample(env);
}
