// Forgetting one person. One walk through everything does both jobs: without
// `apply` it only counts, so the owner sees beforehand exactly what will go.
//
// It goes through the tables as the database lists them, not as this file knows
// them, so a new table is covered by itself. docs/privacy.md says, table by
// table, what goes, what loses its link and what stays.
import { is } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { matchText } from "../ask/match.ts";
import { dropFromIndex, FORGET_WORDS } from "../ask/words.ts";
import { cleanUploads } from "../connectors/csv/forget.ts";
import { decryptText, emailFingerprint } from "../core/crypto.ts";
import { instantOf, localDay } from "../core/dates.ts";
import { newId } from "../core/ids.ts";
import { crmText, type Person } from "../crm-text/store.ts";
import { jsonChunks } from "../db/bulk.ts";
import * as schema from "../db/schema.ts";
import { signupsOf } from "../signups/save.ts";
import { messagesOf } from "../current/messages.ts";
import { quote, readTables } from "../ops/tables.ts";
import { cleanLists } from "../lists/store.ts";
import { cleanWatched } from "../signals/store.ts";
import { forgetVectors } from "../voices/vectors.ts";
import { cleanColumn, cleaner, isFullName, mayHold, type Cleaner } from "./clean.ts";
import { addPrints, emailPrint, NAME_OF, NAME_REMOVED, onTheList, recordPrint, WORDS_OF, type Nameless, type Wordy } from "./forgotten.ts";

/** What the owner typed and ticked. */
export type Who = { email: string; name: string; picked: readonly string[] };
export type Record_ = { id: string; sourceId: string; externalId: string; tool: string; source: string; name: string | null; company: string | null; hasEmail: boolean; sure: boolean };
export type Counts = { records: number; leads: number; activities: number; meetings: number; lines: number; quotes: number; mentions: number; answers: number; uploads: number };
export type Target = { records: Record_[]; emails: string[]; names: string[] };

const LISTED = 50;
const PAGE = 1_000;
/** For rows with more text, such as saved answers. */
const TEXT_PAGE = 250;
/** Never more in a row than a line of a call or a few short fields, so as many as usual are read at once: each question waits its turn behind everyone else's. */
const SHORT_ROWS = new Set(["quotes", "proposals", "link_suggestions", "chats", "site_pages"]);
/** Documents can be very long, so only a few are held at once. */
const DOCUMENT_PAGE = 50;

const RECORD = `SELECT p.id, p.source_id AS sourceId, p.external_id AS externalId, s.kind AS tool, s.label AS source, p.name, c.name AS company, p.email_encrypted AS email, p.email_hash AS hash
  FROM people p JOIN sources s ON s.id = p.source_id LEFT JOIN companies c ON c.id = p.company_id`;
type Found = Omit<Record_, "hasEmail" | "sure"> & { email: string | null; hash: string | null };

/** The records that may be this person: all with the email, and up to 50 with the name. */
export async function candidates({ DB, ENCRYPTION_SECRET: secret }: Env, { email, name }: Who): Promise<Record_[]> {
  const hash = email && (await emailFingerprint(secret, email));
  const byEmail = hash ? (await DB.prepare(`${RECORD} WHERE p.email_hash = ?1 ORDER BY p.id`).bind(hash).all<Found>()).results : [];
  const names = [...new Set([name, ...byEmail.map((one) => one.name ?? "")])].filter(isFullName);
  const { where, values } = mayHold(names, [], 1);
  const alike = names.length > 0 ? (await DB.prepare(`${RECORD} WHERE ${where("p.name")} ORDER BY p.id LIMIT 1000`).bind(...values).all<Found>()).results : [];
  const { text } = cleaner({ names });
  const byName = alike.filter((one) => (hash === "" || one.hash !== hash) && text(one.name ?? "").named).slice(0, LISTED);
  return [...byEmail, ...byName].map(({ email: sealed, hash: _hash, ...one }) => ({ ...one, hasEmail: sealed !== null, sure: _hash === hash && hash !== "" }));
}

/** Everything we go by: the records that are theirs, every email on them, and their full names. `found` saves looking for the records again. */
export async function targetOf(env: Env, who: Who, found?: readonly Record_[]): Promise<Target> {
  const picked = new Set(who.picked);
  const chosen = (found ?? await candidates(env, who)).filter((one) => one.sure || picked.has(one.id));
  const { results } = await env.DB.prepare("SELECT id, email_encrypted AS sealed FROM people WHERE email_encrypted IS NOT NULL AND id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(chosen.map(({ id }) => id))).all<{ id: string; sealed: string }>();
  const emails = await Promise.all(results.map(({ id, sealed }) => decryptText(env.ENCRYPTION_SECRET, `person:${id}`, sealed)));
  const all = [...new Set([who.email, ...emails].map((email) => email.trim().toLowerCase()).filter(Boolean))];
  // An own colleague may be no contact, and still own deals under their name.
  const owners = await env.DB.prepare("SELECT name FROM owners WHERE email_hash IN (SELECT value FROM json_each(?1))").bind(await hashesOf(env, all)).all<{ name: string | null }>();
  return {
    records: chosen, emails: all,
    names: [...new Set([who.name, ...[...chosen, ...owners.results].map((one) => one.name ?? "")].map((name) => name.trim()))].filter(isFullName),
  };
}

const hashesOf = async ({ ENCRYPTION_SECRET: secret }: Env, emails: readonly string[]): Promise<string> => JSON.stringify(await Promise.all(emails.map((email) => emailFingerprint(secret, email))));

/** For rows that come in whole and not one by one, such as the sample: takes out whoever is on the list, right after. */
export async function forgetAgain(env: Env, sourceId: string, zone: string): Promise<void> {
  const { ENCRYPTION_SECRET: secret, DB } = env;
  const { results } = await DB.prepare(`${RECORD} WHERE p.source_id = ?1`).bind(sourceId).all<Found>();
  const people = await Promise.all(results.map(async ({ email: sealed, hash: _hash, ...one }) => {
    const email = sealed && await decryptText(secret, `person:${one.id}`, sealed);
    return { record: { ...one, hasEmail: email !== null, sure: true }, email, prints: [await recordPrint(secret, one.tool, "contacts", one.externalId), ...(email ? [await emailPrint(secret, email)] : [])] };
  }));
  const listed = await onTheList(DB, people.flatMap(({ prints }) => prints));
  const theirs = people.filter(({ prints }) => prints.some((print) => listed.has(print)));
  if (theirs.length === 0) return;
  const names = [...new Set(theirs.map(({ record }) => record.name ?? ""))].filter(isFullName);
  await sweep(env, { records: theirs.map(({ record }) => record), emails: theirs.flatMap(({ email }) => (email ? [email.toLowerCase()] : [])), names }, zone, true);
}

export async function printsOf({ ENCRYPTION_SECRET: secret }: Env, { records, emails }: Target): Promise<string[]> {
  return Promise.all([...emails.map((email) => emailPrint(secret, email)), ...records.map((one) => recordPrint(secret, one.tool, "contacts", one.externalId))]);
}

/** Tables that are not gone through for names in text. */
const NOT_SEARCHED = new Set([
  "people", // their own rows are deleted, and someone else may have the same name. For job titles see cleanTitles
  "user", "account", "two_factor", "invites", "workspace", // the team's own, see "People"
  "owners", // see cleanOwners
  "activity_text", // see src/crm-text: one that names them goes whole
  "forgotten", "audit_events", "attempts", // only fingerprints, codes and IDs
]);
/** No sentence can end up here, so these are not read for copied words. A table that isn't named is. */
const NO_SENTENCES = new Set(["utterances", "metric_snapshots", "module_runs", "module_settings", "automation_runs", "ai_runs", "app_errors", "jobs", "alerts", "sources"]);
/** Rows that make no sense without the words they quote, or say them again in other words. So does a question that the nightly look opened. */
const GOES_WITH_QUOTE = new Set(["outputs", "chat_turns", "reasons", "quotes", "fact_sources", "proposals", "proposed_changes"]);
/**
 * What can't hold a name, so that a look through a large table is shorter: a column that takes only words from our own
 * list, and what a daily number says twice. src/sync/save.ts makes its external_id from its other columns.
 */
const OUR_WORDS: ReadonlyMap<string, ReadonlySet<string>> = new Map((Object.values(schema) as unknown[]).filter((one) => is(one, SQLiteTable)).map((one) => {
  const { name, columns } = getTableConfig(one);
  return [name, new Set([...columns.filter(({ enumValues }) => enumValues && enumValues.length > 0).map((column) => column.name), ...(name === "daily_metrics" ? ["external_id", "day", "metric"] : [])])];
}));
/** A row whose short name is the person is about the person. */
const SHORT_NAMES: Record<string, string> = { facts: "key", documents: "slug", watched_pages: "url", site_pages: "url", search_rows: "query" };

type Run = (statements: D1PreparedStatement[]) => Promise<void>;

/**
 * Walks through both databases, the uploads and the watched pages. Their contact records go last:
 * they hold the name and the links that a second try needs if this one stops.
 */
export async function sweep(env: Env, target: Target, zone: string, apply: boolean): Promise<Counts> {
  const { DB } = env;
  const { records, emails, names } = target;
  const counts: Counts = { records: records.length, leads: 0, activities: 0, meetings: 0, lines: 0, quotes: 0, mentions: 0, answers: 0, uploads: 0 };
  /** Lines and quotes that go or lose some of their words. The search by meaning was made from what they said before. */
  const reworded = new Set<string>();
  const run: Run = async (statements) => {
    for (let at = 0; apply && at < statements.length; at += 100) await DB.batch(statements.slice(at, at + 100));
  };
  const byIds = (sql: string, ids: Iterable<string>) => [...jsonChunks([...ids])].map((chunk) => DB.prepare(sql).bind(chunk));

  // What they said themselves, and the quotes taken from it.
  const { lines, mentions } = await linesOf(DB, target);
  const quotes = (await Promise.all(byIds("SELECT id FROM quotes WHERE utterance_id IN (SELECT value FROM json_each(?1))", lines.keys()).map((one) => one.all<{ id: string }>()))).flatMap(({ results }) => results.map(({ id }) => id));
  counts.lines = lines.size;
  const activities = (await Promise.all(byIds("SELECT id FROM activities WHERE person_id IN (SELECT value FROM json_each(?1))", records.map(({ id }) => id)).map((one) => one.all<{ id: string }>()))).flatMap(({ results }) => results.map(({ id }) => id));
  counts.activities = activities.length;
  // What they wrote in the team chat, and what others wrote there about them.
  const chat = await messagesOf(env, target);
  counts.lines += chat.own.size;
  counts.mentions += chat.ids.length - chat.own.size;
  // What was written about them in the CRM, or by them.
  const { where, values } = mayHold(names, emails, 3);
  const called = cleaner({ names, emails, said: [...lines.values()].map(({ text }) => text) });
  const inCrm: Person = {
    personIds: records.map(({ id }) => id), sourceIds: [...new Set(records.map(({ sourceId }) => sourceId))],
    where: lines.size > 0 ? null : { sql: where, values }, names: (text) => { const { named, quoted } = called.text(text); return named || quoted; },
  };
  const written = await crmText.theirs(env, inCrm);
  counts.mentions += written.naming;
  const signedUp = await signupsOf(env, emails);
  counts.records += signedUp.ids.length;
  const byEmail = await rowsByEmail(env, emails);
  counts.records += byEmail.count;
  const goneIds = new Set([...signedUp.ids, ...chat.ids, ...records.map(({ id }) => id), ...lines.keys(), ...quotes, ...activities, ...written.answers]);
  const clean = cleaner({ names, emails, said: [...[...lines.values()].map(({ text }) => text), ...chat.own.values()] });
  /** Calls whose stored transcript would still hold what we take out. */
  const calls = new Set([...lines.values()].map(({ callId }) => callId));

  counts.meetings = await cleanGuests(env, emails, run);
  const dropped = new Set<string>();
  const searched = async () => cleanTables(env, { names, emails, clean, goneIds, quotes: new Set(quotes), dropped, lines: new Map([...lines, ...[...chat.own].map(([id, text]): [string, Line] => [id, { text, callId: "" }])]), mentions: apply ? null : mentions, calls, reworded, run });
  const found = await searched();
  counts.quotes = found.quotes;
  counts.mentions += found.mentions;
  counts.answers = found.answers + written.answers.length;

  const wanted = JSON.stringify([...calls]);
  const { results: files } = await DB.prepare("SELECT id, file_key AS key FROM calls WHERE file_key IS NOT NULL AND id IN (SELECT value FROM json_each(?1))").bind(wanted).all<{ id: string; key: string }>();
  counts.uploads += files.length;
  if (apply && files.length > 0) {
    await env.FILES.delete(files.map(({ key }) => key));
    await run(byIds("UPDATE calls SET file_key = NULL WHERE id IN (SELECT value FROM json_each(?1))", files.map(({ id }) => id)));
  }
  await run([
    ...signedUp.forget, ...chat.forget, ...byEmail.forget,
    ...byIds("DELETE FROM quotes WHERE id IN (SELECT value FROM json_each(?1))", quotes),
    ...byIds("DELETE FROM utterances WHERE id IN (SELECT value FROM json_each(?1))", lines.keys()),
  ]);

  const { results: sources } = await DB.prepare("SELECT id FROM sources").all<{ id: string }>();
  for (const { id } of sources) {
    const externalIds = new Set(records.filter((one) => one.sourceId === id).map((one) => one.externalId));
    counts.uploads += await cleanUploads(env, id, { emails: new Set(emails), externalIds, clean }, apply);
  }
  counts.uploads += await cleanWatched(env, clean, apply);
  counts.uploads += await cleanLists(env, { emails: new Set(emails), clean }, apply);

  // A sync, or someone's edit, may have added a row behind us. The word search is cleaned after
  // its lines are gone, so that a search at this moment can't copy one into it again.
  if (apply) await searched();
  if (apply) await cleanSearch(env, { names, emails, clean, goneIds: new Set([...goneIds, ...dropped]) });
  // It keeps a list of its own, so if it doesn't answer now, the night goes on with it.
  if (apply) await forgetVectors(env, [...lines.keys(), ...quotes, ...dropped, ...reworded]);
  counts.leads = await cutLeads(DB, records, zone, run);
  // A clean-up proposal holds no name, only the IDs of the two contacts that look the same.
  await run(byIds("DELETE FROM proposals WHERE record_kind = 'contact' AND EXISTS (SELECT 1 FROM json_each(?1) WHERE instr(' ' || record_ref || ' ', ' ' || value || ' ') > 0)", records.map(({ id }) => id)));
  counts.mentions += await cleanTitles(env, target, run);
  // Like the contact records, an owner's name leads a second try to the rest, so it goes last.
  counts.mentions += await cleanOwners(env, target, run);
  if (apply) await crmText.forget(env, inCrm);
  await run(byIds("DELETE FROM activities WHERE id IN (SELECT value FROM json_each(?1))", activities));
  await run(byIds("DELETE FROM people WHERE id IN (SELECT value FROM json_each(?1))", records.map(({ id }) => id)));
  // A copy of a report holds no name, but it was counted with them in it.
  await run([
    DB.prepare("DELETE FROM report_cache"),
    // The kept history of deals holds only numbers and days. If a tool sent words in place of a day, those rows go, and it is made again.
    DB.prepare("DELETE FROM deal_histories"),
    DB.prepare("DELETE FROM deal_steps WHERE coalesce(close_before, '') GLOB '*[^-0-9]*' OR coalesce(close_after, '') GLOB '*[^-0-9]*'"),
  ]);
  return counts;
}

/**
 * For a call that is deleted: takes out what copies its words, and what points
 * to it or to its quotes. The call's own lines are left to src/calls/remove.ts.
 */
export async function dropWords(env: Env, { said, quoteIds, callId }: { said: readonly { id: string; text: string }[]; quoteIds: readonly string[]; callId: string }): Promise<void> {
  if (said.length === 0) return;
  const search = { names: [], emails: [], clean: cleaner({ said: said.map(({ text }) => text) }), goneIds: new Set([callId, ...said.map(({ id }) => id)]) };
  const dropped = new Set<string>(), reworded = new Set<string>();
  const run: Run = async (statements) => { for (let at = 0; at < statements.length; at += 100) await env.DB.batch(statements.slice(at, at + 100)); };
  await cleanTables(env, {
    ...search, quotes: new Set(quoteIds), dropped,
    lines: new Map(said.map(({ id, text }) => [id, { text, callId }])), mentions: null, calls: new Set(), reworded, run,
  });
  await cleanSearch(env, { ...search, goneIds: dropped });
  await forgetVectors(env, [...dropped, ...reworded]);
}

type Line = { text: string; callId: string };
type TextRow = Record<string, string | null> & { "row number": number };
/**
 * A line is theirs if its speaker is one of their records, or carries their name or email. `mentions` are the
 * other lines that may hold them, from the same look through all calls, which is the slow part of a look-up.
 */
async function linesOf(db: D1Database, { records, emails, names }: Target): Promise<{ lines: Map<string, Line>; mentions: TextRow[] }> {
  const ids = new Set(records.map(({ id }) => id));
  const { where, values } = mayHold(names, emails, 4);
  const { text } = cleaner({ names, emails });
  const lines = new Map<string, Line>();
  const mentions: TextRow[] = [];
  for (let after = 0; ;) {
    const { results } = await db.prepare(`SELECT rowid AS "row number", id, call_id, speaker_ref, text FROM utterances
      WHERE rowid > ?1 AND (speaker_ref IN (SELECT value FROM json_each(?2)) OR ${where("speaker_ref")} OR ${where("text")}) ORDER BY rowid LIMIT ?3`)
      .bind(after, JSON.stringify([...ids]), PAGE, ...values).all<TextRow>();
    for (const row of results) {
      if (ids.has(row.speaker_ref!) || text(row.speaker_ref!).named) lines.set(row.id!, { text: row.text!, callId: row.call_id! });
      else mentions.push(row);
    }
    if (results.length < PAGE) return { lines, mentions };
    after = results.at(-1)!["row number"];
  }
}

/** Tables that know someone by the fingerprint of their email: who was on an event's list, what happened to an email, and who doesn't want any. The list of forgotten people keeps them out of the next one. */
const BY_EMAIL = ["event_people", "email_results", "opt_outs"] as const;
async function rowsByEmail(env: Env, emails: string[]): Promise<{ count: number; forget: D1PreparedStatement[] }> {
  const hashes = await hashesOf(env, emails);
  const theirs = (name: string) => `FROM ${name} WHERE email_hash IN (SELECT value FROM json_each(?1))`;
  const found = await env.DB.batch<{ n: number }>(BY_EMAIL.map((name) => env.DB.prepare(`SELECT count(*) AS n ${theirs(name)}`).bind(hashes)));
  return { count: found.reduce((sum, { results }) => sum + results[0]!.n, 0), forget: BY_EMAIL.map((name) => env.DB.prepare(`DELETE ${theirs(name)}`).bind(hashes)) };
}

/** Meetings keep their time and company, and lose the guest. */
async function cleanGuests(env: Env, emails: string[], run: Run): Promise<number> {
  const { DB } = env;
  const hashes = await hashesOf(env, emails);
  const theirs = "EXISTS (SELECT 1 FROM json_each(meetings.guests_hash_json) g WHERE g.value IN (SELECT value FROM json_each(?1)))";
  const count = await DB.prepare(`SELECT count(*) AS n FROM meetings WHERE ${theirs}`).bind(hashes).first<number>("n");
  await run([DB.prepare(`UPDATE meetings SET guests_hash_json = (SELECT json_group_array(g.value) FROM json_each(meetings.guests_hash_json) g WHERE g.value NOT IN (SELECT value FROM json_each(?1))) WHERE ${theirs}`).bind(hashes)]);
  return count!;
}

/** Someone else's job title can name them, as in "Assistant to" and a name. */
async function cleanTitles(env: Env, { names, emails }: Target, run: Run): Promise<number> {
  const { DB, ENCRYPTION_SECRET: secret } = env;
  const { text } = cleaner({ names, emails });
  const { results } = await DB.prepare("SELECT p.id, p.external_id AS externalId, p.job_title AS title, s.kind AS tool FROM people p JOIN sources s ON s.id = p.source_id WHERE p.job_title LIKE '% %'").all<{ id: string; externalId: string; title: string; tool: string }>();
  const naming = results.filter((one) => text(one.title).named);
  await run([
    ...addPrints(DB, await Promise.all(naming.map((one) => recordPrint(secret, one.tool, "people_words", one.externalId)))),
    ...[...jsonChunks(naming.map(({ id }) => id))].map((chunk) => DB.prepare("UPDATE people SET job_title = NULL WHERE id IN (SELECT value FROM json_each(?1))").bind(chunk)),
  ]);
  return naming.length;
}

/** An owner in the CRM who is this person stays as one, because deals and activity count by owner, but without a name or an email. */
async function cleanOwners(env: Env, { names, emails }: Target, run: Run): Promise<number> {
  const { DB, ENCRYPTION_SECRET: secret } = env;
  const { text } = cleaner({ names, emails });
  const { results } = await DB.prepare("SELECT o.id, o.external_id AS externalId, o.name, s.kind AS tool, o.email_hash IS NOT NULL AND o.email_hash IN (SELECT value FROM json_each(?1)) AS same FROM owners o JOIN sources s ON s.id = o.source_id")
    .bind(await hashesOf(env, emails)).all<{ id: string; externalId: string; name: string | null; tool: string; same: number }>();
  const theirs = results.filter((one) => one.same === 1 || text(one.name ?? "").named || text(one.externalId).named);
  await run([
    ...addPrints(DB, await Promise.all(theirs.map((one) => recordPrint(secret, one.tool, "owners", one.externalId)))),
    ...[...jsonChunks(theirs.map(({ id, externalId }) => [id, text(externalId).named ? `removed-${newId()}` : externalId]))].map((chunk) =>
      DB.prepare("UPDATE owners SET name = ?2, email_hash = NULL, external_id = j.value ->> 1 FROM json_each(?1) j WHERE owners.id = j.value ->> 0").bind(chunk, NAME_REMOVED)),
  ]);
  return theirs.length;
}

type Search = { names: string[]; emails: string[]; clean: Cleaner; goneIds: ReadonlySet<string> };
type TableSearch = Search & { quotes: ReadonlySet<string>; lines: ReadonlyMap<string, Line>; /** Other quotes of the same words that were deleted. Their copies in the word search have to go too. */ dropped: Set<string>; /** The lines to go through, if they were just read. */ mentions: readonly TextRow[] | null; calls: Set<string>; reworded: Set<string>; run: Run };

async function cleanTables(env: Env, { names, emails, clean, goneIds, quotes, dropped, lines, mentions, calls, reworded, run }: TableSearch): Promise<{ mentions: number; quotes: number; answers: number }> {
  const { DB, ENCRYPTION_SECRET: secret } = env;
  const counts = { mentions: 0, quotes: quotes.size, answers: 0 };
  const tools = new Map((await DB.prepare("SELECT id, kind FROM sources").all<{ id: string; kind: string }>()).results.map(({ id, kind }) => [id, kind]));
  const { where, values } = mayHold(names, emails, 3);
  const gone = goneOf(goneIds);
  const onlyNames = cleaner({ names, emails });
  for (const { name: table, columns, texts, parents } of (await readTables(DB)).filter(({ name }) => !NOT_SEARCHED.has(name))) {
    const synced = columns.includes("source_id");
    // The words themselves can't be searched for in the database, so tables that could quote them are read whole.
    const whole = lines.size > 0 && !synced && !NO_SENTENCES.has(table);
    if (!whole && names.length + emails.length === 0) continue;
    // Our own IDs are random or a one-way hash, so no name is ever in one, and looking through them all would be
    // half of the work. A tool's own ID, external_id, can hold one and is searched.
    const wordy = texts.filter((column) => column !== "id" && !OUR_WORDS.get(table)?.has(column) && !parents.some((parent) => parent.column === column));
    if (!whole && wordy.length === 0) continue;
    const size = table === "documents" ? DOCUMENT_PAGE : whole && !SHORT_ROWS.has(table) ? TEXT_PAGE : PAGE;
    const select = `SELECT rowid AS "row number", ${texts.map(quote).join(", ")} FROM ${quote(table)} WHERE rowid > ?1 AND ${whole ? "1" : `(${wordy.map((column) => where(quote(column))).join(" OR ")})`} ORDER BY rowid LIMIT ?2`;
    for (let after = 0; ;) {
      const ready = table === "utterances" ? mentions : null;
      const results: readonly TextRow[] = ready ?? (await DB.prepare(select).bind(after, size, ...(whole ? [] : values)).all<TextRow>()).results;
      const statements: D1PreparedStatement[] = [];
      for (const { "row number": rowNumber, ...row } of results) {
        const id = row.id!;
        if (goneIds.has(id)) continue; // deleted as a whole
        // Two customers can say the same thing. A quote that knows its line belongs to whoever said that one.
        const looking = table === "quotes" && row.utterance_id ? onlyNames : clean;
        const cleaned = Object.entries(row).flatMap(([column, value]) => (value === null ? [] : [{ column, before: value, ...cleanColumn(looking, value) }])).filter((one) => one.named || one.quoted);
        if ((GOES_WITH_QUOTE.has(table) || (table === "decisions" && row.kind === "current")) && (cleaned.some((one) => one.quoted) || (goneIds.size > 0 && pointsTo(row, gone)))) {
          if (table === "quotes") reworded.add(id);
          counts[table === "quotes" ? "quotes" : ["outputs", "chat_turns"].includes(table) ? "answers" : "mentions"]++;
          if (table === "quotes") dropped.add(id);
          statements.push(DB.prepare(`DELETE FROM ${quote(table)} WHERE id = ?1`).bind(id));
          continue;
        }
        if (cleaned.length === 0) continue;
        counts.mentions++;
        if (cleaned.some(({ column }) => column === SHORT_NAMES[table])) {
          // The tool still has that search, and would bring it back tonight.
          if (table === "search_rows") statements.push(...addPrints(DB, [await recordPrint(secret, tools.get(row.source_id!)!, "searches", row.query!)]));
          statements.push(DB.prepare(`DELETE FROM ${quote(table)} WHERE id = ?1`).bind(id));
          continue;
        }
        if (table === "utterances" || table === "quotes") reworded.add(id);
        if (table === "calls") calls.add(id);
        if (table === "utterances") calls.add(row.call_id!);
        if (Object.hasOwn(NAME_OF, table) && cleaned.some(({ column }) => column === NAME_OF[table as Nameless])) {
          // Its name comes from the tool, and would come back with the next sync.
          statements.push(...addPrints(DB, [await recordPrint(secret, tools.get(row.source_id!)!, table as Nameless, row.external_id!)]));
        }
        if (Object.hasOwn(WORDS_OF, table) && cleaned.some(({ column }) => (WORDS_OF[table as Wordy] as readonly string[]).includes(column))) {
          statements.push(...addPrints(DB, [await recordPrint(secret, tools.get(row.source_id!)!, `${table as Wordy}_words`, row.external_id!)]));
        }
        // A file's address is needed to delete the file. The address goes with it.
        const changes = cleaned.filter(({ column }) => !(table === "calls" && column === "file_key")) /* the file itself is dealt with above */.map(({ column, value }) => ({ column, value: column === "external_id" ? `removed-${newId()}` : value }));
        // "OR REPLACE": two rows that differed only in the name become one.
        if (changes.length > 0) statements.push(DB.prepare(`UPDATE OR REPLACE ${quote(table)} SET ${changes.map(({ column }, i) => `${quote(column)} = ?${i + 2}`).join(", ")} WHERE id = ?1`).bind(id, ...changes.map(({ value }) => value)));
      }
      await run(statements);
      if (ready || results.length < size) break;
      after = results.at(-1)!["row number"];
    }
  }
  return counts;
}

/** True if the row names one of these rows, alone in a column, in a list or in a link. */
export const pointsTo = (row: Record<string, string | null>, { ids, starts }: Gone): boolean =>
  Object.values(row).some((value) => value !== null && (ids.has(value) || (mayHoldId(value, starts) && (value.match(/[\w-]{8,64}/g) ?? []).some((word) => ids.has(word)))));

/** `starts` is the first four letters of each, as a number. */
type Gone = { ids: ReadonlySet<string>; starts: ReadonlySet<number> };
const startOf = (text: string, at: number) => ((text.charCodeAt(at) * 31 + text.charCodeAt(at + 1)) * 31 + text.charCodeAt(at + 2)) * 31 + text.charCodeAt(at + 3);
export const goneOf = (ids: ReadonlySet<string>): Gone => ({ ids, starts: new Set([...ids].filter((id) => id.length >= 8).map((id) => startOf(id, 0))) });
const inWord = (code: number) => (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || code === 95 || code === 45;
/** Is there a word that begins like one of them? Taking every word out of a long text to look it up takes many times as long. */
function mayHoldId(text: string, starts: ReadonlySet<number>): boolean {
  for (let i = 0; i + 8 <= text.length; i++) {
    if (!inWord(text.charCodeAt(i))) continue;
    if (starts.has(startOf(text, i))) return true;
    const from = i;
    while (i < text.length && inWord(text.charCodeAt(i))) i++;
    // Past 64 letters the next word begins within the same run, so the slow way has to look.
    if (i - from > 64) return true;
  }
  return false;
}

/** The word search holds copies of lines and quotes. They go at once, not with the next tidy-up. */
async function cleanSearch(env: Env, { names, emails, clean, goneIds }: Search): Promise<void> {
  const { SEARCH } = env;
  await dropFromIndex(env, [...goneIds]);
  const match = matchText([...names, ...emails]);
  if (!match) return;
  for (let after = 0; ;) {
    const { results } = await SEARCH.prepare("SELECT rowid AS r, kind, ref, body FROM search_text WHERE search_text MATCH ?1 AND rowid > ?2 ORDER BY rowid LIMIT ?3").bind(match, after, PAGE).all<{ r: number; kind: string; ref: string; body: string }>();
    const dirty = results.flatMap((row) => { const { value, named, quoted } = clean.text(row.body); return named || quoted ? [{ ...row, body: value }] : []; });
    for (const chunk of jsonChunks(dirty.map(({ r, kind, ref, body }) => [r, kind, ref, body]))) {
      await SEARCH.batch([
        SEARCH.prepare(FORGET_WORDS),
        SEARCH.prepare("DELETE FROM search_text WHERE rowid IN (SELECT value ->> 0 FROM json_each(?1))").bind(chunk),
        SEARCH.prepare("INSERT INTO search_text (kind, ref, body) SELECT value ->> 1, value ->> 2, value ->> 3 FROM json_each(?1)").bind(chunk),
      ]);
    }
    if (results.length < PAGE) return;
    after = results.at(-1)!.r;
  }
}

/**
 * Their leads stay as one of the number in a week and channel: without the
 * tool's ID, without a company, and with the day in place of the exact time.
 * So past numbers and saved weeks don't change, and nothing leads to the person.
 */
async function cutLeads(db: D1Database, records: Record_[], zone: string, run: Run): Promise<number> {
  const { results } = await db.prepare(`SELECT l.id, l.created_on AS created, l.qualified_on AS qualified FROM leads l
    JOIN json_each(?1) j ON l.source_id = j.value ->> 0 AND l.external_id = j.value ->> 1`).bind(JSON.stringify(records.map((one) => [one.sourceId, one.externalId]))).all<{ id: string; created: number; qualified: number | null }>();
  const day = (at: number) => instantOf(localDay(new Date(at), zone), "00:00", zone).getTime();
  await run(results.map(({ id, created, qualified }) =>
    db.prepare("UPDATE leads SET external_id = ?2, company_id = NULL, created_on = ?3, qualified_on = ?4 WHERE id = ?1").bind(id, `removed-${newId()}`, day(created), qualified && day(qualified))));
  return results.length;
}
