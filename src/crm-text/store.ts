// Everything that touches the texts from a CRM: notes, meetings, calls and
// emails. All other code goes through `crmText`, so that another store, such as
// a company's own warehouse, can take its place. It would have to do all that is
// listed here, deleting above all, before anyone may be offered it.
//
// Here the texts are in the main database and their search in the SEARCH
// database. The search holds copies. What is shown always comes from the main
// database, so a deleted text can't come back through a copy.
import { dealIsThere } from "../metrics/left-out.ts";
import { matchText } from "../ask/match.ts";
import { textFlag, type TextKind } from "../connectors/types.ts";
import { newId } from "../core/ids.ts";
import { jsonChunks, ROWS_AT_ONCE } from "../db/bulk.ts";
import { addPrints, recordPrint } from "../your-data/forgotten.ts";

type Databases = Pick<Env, "DB" | "SEARCH">;
type Keys = Pick<Env, "DB" | "ENCRYPTION_SECRET">;
const DAY = 86_400_000;

/** `text` is null when an activity has none, or none that may be kept. What was saved for it then goes. */
export type TextRow = { externalId: string; text: string | null };
export type FoundText = { id: string; kind: TextKind; text: string; happenedAt: Date; companyId: string | null; company: string | null; sourceId: string };
export type Question = { phrases: readonly string[]; /** Moments, the second not included. */ from: Date | null; to: Date | null; /** Only texts about a deal, or only the others. */ deals: boolean; keepDays: number; now: Date };
/** How a forgotten person is looked for. `where` is the part that a database can do, and `names` the exact one. */
export type Person = {
  /** Their contact records, and the sources these came from. */
  personIds: readonly string[]; sourceIds: readonly string[];
  /** Conditions for a column, with its values bound from ?3 on. null: look at every text. */
  where: { sql(column: string): string; values: readonly string[] } | null;
  names(text: string): boolean;
};

export type CrmTextStore = {
  /** The statements that save the texts of one page of activity. They belong in the batch that saves the page, after its activity. Doing it twice leaves the same rows. */
  save(at: { env: Keys; sourceId: string; tool: string; keepDays: number; now: Date }, rows: readonly TextRow[]): Promise<D1PreparedStatement[]>;
  /** Best match first. `finished` is false while new texts are still being added to the search. */
  find(env: Databases, question: Question): Promise<{ texts: FoundText[]; finished: boolean }>;
  /** The texts that hold one of these words, on these deals or on their company while they were open. Newest first. Small and capital letters count as the same. */
  named(env: Pick<Env, "DB">, question: { words: readonly string[]; /** The deal, its company, and the moment it was made. */ deals: readonly (readonly [id: string, companyId: string | null, createdOn: number])[]; keepDays: number; now: Date }): Promise<{ deal: string; id: string; kind: TextKind; text: string; happenedAt: Date }[]>;
  /** Deletes some of what has run out, and of what an owner no longer wants. Returns whether there may be more. */
  drop(env: Databases, at: { keepDays: number; now: Date; sourceId?: string }): Promise<boolean>;
  /** How many texts name this person, besides those of their own activity, and which answers `forget` will delete. */
  theirs(env: Databases, person: Person): Promise<{ naming: number; answers: string[] }>;
  /**
   * Deletes both, and every other text of the CRMs that know them, with the answers that quote any: only one contact is
   * kept with an activity, so each could be about them. The next sync brings the rest again, without theirs.
   */
  forget(env: Databases & Keys, person: Person): Promise<void>;
  /** Takes out of the search what is gone, and adds what is missing. Returns false if there is more to do. */
  tidy(env: Databases): Promise<boolean>;
  /** Empties the search, some at a time. The rows go with the other tables. Returns whether there is more. */
  clear(env: Databases): Promise<boolean>;
};

/** Is the text of this kind still turned on, and does an email still belong to a deal? For `a`, a row of activities. It is part of each question, so nothing else can forget to ask it. */
const HAS_DEAL = `EXISTS (SELECT 1 FROM deals d WHERE d.id = a.deal_id AND ${dealIsThere("d")})`;
const WANTED = `(EXISTS (SELECT 1 FROM sources s JOIN json_each(s.activity_kinds) k WHERE s.id = a.source_id AND k.value = a.kind || '_text') AND (a.kind <> 'email' OR ${HAS_DEAL}))`;

/** The row in `sync_cursors` that says that all texts of a kind came in. Without it, the next sync reads the whole kind again. */
export const textsRow = (kind: TextKind): string => `activity_${kind}:text`;

async function save({ env, sourceId, tool, keepDays, now }: Parameters<CrmTextStore["save"]>[0], rows: readonly TextRow[]): Promise<D1PreparedStatement[]> {
  const { DB, ENCRYPTION_SECRET: secret } = env;
  const prints = await Promise.all(rows.map(async ({ externalId }) => [externalId, await recordPrint(secret, tool, "activity_text", externalId)]));
  return [
    ...[...jsonChunks(rows.map(({ externalId, text }) => [externalId, newId(), text]))].flatMap((chunk) => [
      DB.prepare(`DELETE FROM activity_text WHERE id IN (SELECT t.id FROM json_each(?1) j JOIN activities a ON a.source_id = ?2 AND a.external_id = j.value ->> 0 JOIN activity_text t ON t.activity_id = a.id
        WHERE t.text IS NOT (j.value ->> 2) OR NOT ${WANTED})`).bind(chunk, sourceId),
      DB.prepare(`INSERT INTO activity_text (id, created_at, updated_at, activity_id, text, expires_at)
        SELECT j.value ->> 1, ?3, ?3, a.id, j.value ->> 2, a.happened_at + ?4 FROM json_each(?1) j JOIN activities a ON a.source_id = ?2 AND a.external_id = j.value ->> 0
        WHERE j.value ->> 2 IS NOT NULL AND a.happened_at + ?4 > ?3 AND ${WANTED} ON CONFLICT (activity_id) DO NOTHING`).bind(chunk, sourceId, now.getTime(), keepDays * DAY),
    ]),
    // Someone may have been forgotten since this page was read. Then the text that named them must not come back.
    ...[...jsonChunks(prints)].map((chunk) => DB.prepare(`DELETE FROM activity_text WHERE activity_id IN (SELECT a.id FROM json_each(?1) j JOIN forgotten f ON f.fingerprint = j.value ->> 1
      JOIN activities a ON a.source_id = ?2 AND a.external_id = j.value ->> 0)`).bind(chunk, sourceId)),
  ];
}

const PAGE = 1_000;
const PAGES_PER_QUESTION = 5;
const NEWEST = 500;
/** Only pairs of a number and one of our IDs, so this stays far below the limit for one value. */
const COPIES_AT_ONCE = 5_000;
type Copy = { row: number; id: string };
const pairs = (copies: readonly Copy[]) => JSON.stringify(copies.map(({ row, id }) => [row, id]));
/** Without this setting, the words of a deleted copy stay in the index until later: https://www.sqlite.org/fts5.html#the_secure_delete_configuration_option */
const FORGET_WORDS = "INSERT INTO activity_search (activity_search, rank) VALUES ('secure-delete', 1)";

/** Those of the copies whose text is gone. */
async function staleOf({ DB }: Databases, copies: readonly Copy[]): Promise<number[]> {
  const { results } = await DB.prepare("SELECT j.value ->> 0 AS row FROM json_each(?1) j WHERE NOT EXISTS (SELECT 1 FROM activity_text t WHERE t.rowid = j.value ->> 0 AND t.id = j.value ->> 1)").bind(pairs(copies)).all<{ row: number }>();
  return results.map(({ row }) => row);
}
async function dropCopies({ SEARCH }: Databases, rows: readonly number[]): Promise<void> {
  if (rows.length > 0) await SEARCH.batch([SEARCH.prepare(FORGET_WORDS), SEARCH.prepare("DELETE FROM activity_search WHERE rowid IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(rows))]);
}

/**
 * Adds what is new. A copy has the same row number as its text, and new texts get a higher one than all others. So
 * it goes on after the newest copy whose text is still there. Returns false if there is more than fits in one go.
 */
async function update(env: Databases, pages = PAGES_PER_QUESTION): Promise<boolean> {
  const { DB, SEARCH } = env;
  const { results: newest } = await SEARCH.prepare("SELECT rowid AS row, ref AS id FROM activity_search ORDER BY rowid DESC LIMIT ?1").bind(NEWEST).all<Copy>();
  const stale = new Set(newest.length > 0 ? await staleOf(env, newest) : []);
  let place = newest.find(({ row }) => !stale.has(row))?.row ?? 0;
  if (newest.length > 0 && place === 0) await SEARCH.prepare("DELETE FROM activity_search").run();
  // Their numbers may be given to new texts.
  else await dropCopies(env, [...stale]);
  for (let page = 0; page < pages; page++) {
    const { results } = await DB.prepare("SELECT rowid AS row, id, text FROM activity_text WHERE rowid > ?1 ORDER BY rowid LIMIT ?2").bind(place, PAGE).all<Copy & { text: string }>();
    for (const chunk of jsonChunks(results.map(({ row, id, text }) => [row, id, text]))) {
      // Taken out first, so that two people asking at once can't add a text twice.
      await SEARCH.batch([
        SEARCH.prepare("DELETE FROM activity_search WHERE rowid IN (SELECT value ->> 0 FROM json_each(?1))").bind(chunk),
        SEARCH.prepare("INSERT INTO activity_search (rowid, ref, body) SELECT value ->> 0, value ->> 1, value ->> 2 FROM json_each(?1)").bind(chunk),
      ]);
    }
    if (results.length < PAGE) return true;
    place = results.at(-1)!.row;
  }
  return false;
}

async function tidy(env: Databases): Promise<boolean> {
  const { DB, SEARCH } = env;
  for (let after = 0; ;) {
    const { results } = await SEARCH.prepare("SELECT rowid AS row, ref AS id FROM activity_search WHERE rowid > ?1 ORDER BY rowid LIMIT ?2").bind(after, COPIES_AT_ONCE).all<Copy>();
    if (results.length > 0) await dropCopies(env, await staleOf(env, results));
    if (results.length < COPIES_AT_ONCE) break;
    after = results.at(-1)!.row;
  }
  if (!(await update(env, 100))) return false;
  const [here, there] = await Promise.all([SEARCH.prepare("SELECT count(*) AS n FROM activity_search").first<number>("n"), DB.prepare("SELECT count(*) AS n FROM activity_text").first<number>("n")]);
  if (here === there) return true;
  // One is missing in the middle, which only a stop at the wrong moment can do.
  await SEARCH.prepare("DELETE FROM activity_search").run();
  return update(env, 100);
}

const MOST = 1_000;
async function find(env: Databases, { phrases, from, to, deals, keepDays, now }: Question): Promise<{ texts: FoundText[]; finished: boolean }> {
  const match = matchText(phrases);
  if (!match) return { texts: [], finished: true };
  const finished = await update(env);
  const { results: refs } = await env.SEARCH.prepare("SELECT ref FROM activity_search WHERE activity_search MATCH ?1 ORDER BY rank, ref LIMIT ?2").bind(match, MOST).all<{ ref: string }>();
  if (refs.length === 0) return { texts: [], finished };
  const { results } = await env.DB.prepare(`SELECT t.id, a.kind, t.text, a.happened_at AS happenedAt, c.id AS companyId, c.name AS company, a.source_id AS sourceId
    FROM json_each(?1) j JOIN activity_text t ON t.id = j.value JOIN activities a ON a.id = t.activity_id
    LEFT JOIN companies c ON c.id = coalesce(a.company_id, (SELECT o.company_id FROM deals o WHERE o.id = a.deal_id))
    WHERE ${WANTED} AND ${deals ? "" : "NOT "}${HAS_DEAL} AND a.happened_at + ?2 > ?3 AND a.happened_at >= ?4 AND a.happened_at < ?5 ORDER BY j.key LIMIT 100`)
    .bind(JSON.stringify(refs.map(({ ref }) => ref)), keepDays * DAY, now.getTime(), from?.getTime() ?? 0, to?.getTime() ?? Number.MAX_SAFE_INTEGER).all<Omit<FoundText, "happenedAt"> & { happenedAt: number }>();
  return { texts: results.map((row) => ({ ...row, happenedAt: new Date(row.happenedAt) })), finished };
}

async function named({ DB }: Pick<Env, "DB">, { words, deals, keepDays, now }: Parameters<CrmTextStore["named"]>[1]): ReturnType<CrmTextStore["named"]> {
  const on = (join: string) => `SELECT j.value ->> 0 AS deal, t.id, a.kind, t.text, a.happened_at AS happenedAt FROM json_each(?1) j JOIN activities a ON ${join} JOIN activity_text t ON t.activity_id = a.id
    WHERE ${WANTED} AND a.happened_at + ?3 > ?4 AND a.happened_at <= ?4 AND EXISTS (SELECT 1 FROM json_each(?2) w WHERE instr(lower(t.text), w.value) > 0)`;
  const { results } = await DB.prepare(`${on("a.deal_id = j.value ->> 0")} UNION ALL ${on("a.company_id = j.value ->> 1 AND a.deal_id IS NULL AND a.happened_at >= j.value ->> 2")} ORDER BY 5 DESC, 2 LIMIT ${MOST}`)
    .bind(JSON.stringify(deals), JSON.stringify(words.map((word) => word.toLowerCase())), keepDays * DAY, now.getTime()).all<{ deal: string; id: string; kind: TextKind; text: string; happenedAt: number }>();
  return results.map((row) => ({ ...row, happenedAt: new Date(row.happenedAt) }));
}

const ROUNDS = 20;
async function drop({ DB }: Databases, { keepDays, now, sourceId }: Parameters<CrmTextStore["drop"]>[1]): Promise<boolean> {
  // An owner may have changed how long texts are kept. The nights see to that.
  if (sourceId === undefined) await DB.prepare("UPDATE activity_text SET expires_at = (SELECT a.happened_at + ?1 FROM activities a WHERE a.id = activity_text.activity_id) WHERE expires_at IS NOT (SELECT a.happened_at + ?1 FROM activities a WHERE a.id = activity_text.activity_id)").bind(keepDays * DAY).run();
  for (let round = 0; round < ROUNDS; round++) {
    const { meta } = await DB.prepare(`DELETE FROM activity_text WHERE id IN (SELECT t.id FROM activity_text t JOIN activities a ON a.id = t.activity_id
      WHERE (?1 IS NULL OR a.source_id = ?1) AND (t.expires_at <= ?2 OR NOT ${WANTED}) LIMIT ${ROWS_AT_ONCE})`).bind(sourceId ?? null, now.getTime()).run();
    if (meta.changes < ROWS_AT_ONCE) return false;
  }
  return true;
}

/** For whole texts, which are long. */
const TEXTS_AT_ONCE = 250;
type NamedRow = { row: number; id: string; externalId: string; tool: string; text: string };
async function* naming({ DB }: Pick<Env, "DB">, { where, names }: Person): AsyncGenerator<NamedRow[]> {
  for (let after = 0; ;) {
    const { results } = await DB.prepare(`SELECT t.rowid AS row, t.id, a.external_id AS externalId, s.kind AS tool, t.text FROM activity_text t JOIN activities a ON a.id = t.activity_id JOIN sources s ON s.id = a.source_id
      WHERE t.rowid > ?1 AND ${where ? where.sql("t.text") : "1"} ORDER BY t.rowid LIMIT ?2`).bind(after, TEXTS_AT_ONCE, ...(where?.values ?? [])).all<NamedRow>();
    yield results.filter(({ text }) => names(text));
    if (results.length < TEXTS_AT_ONCE) return;
    after = results.at(-1)!.row;
  }
}

/** Answers in chats, and saved ones, that quote a text of these CRMs. `where` gets the mark in `j.value`. */
const ANSWERS = [
  { table: "chat_turns", quotes: (where: string) => `EXISTS (SELECT 1 FROM json_each(answer_json, '$.sources') j WHERE j.value ->> '$.crm' IS NOT NULL AND ${where})` },
  { table: "outputs", quotes: (where: string) => `module = 'ask' AND kind = 'answer' AND EXISTS (SELECT 1 FROM json_each(sources_json) j WHERE j.value ->> '$.crm' IS NOT NULL AND ${where})` },
];
const FROM_THESE = "EXISTS (SELECT 1 FROM json_each(?1) one WHERE instr(j.value ->> '$.crm', one.value || ':') = 1)";

async function theirs({ DB }: Databases, person: Person): Promise<{ naming: number; answers: string[] }> {
  const { results } = await DB.prepare("SELECT t.id FROM activity_text t JOIN activities a ON a.id = t.activity_id WHERE a.person_id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(person.personIds)).all<{ id: string }>();
  const own = new Set(results.map(({ id }) => id));
  let others = 0;
  for await (const rows of naming({ DB }, person)) others += rows.filter(({ id }) => !own.has(id)).length;
  const answers = await DB.batch<{ id: string }>(ANSWERS.map(({ table, quotes }) => DB.prepare(`SELECT id FROM ${table} WHERE ${quotes(FROM_THESE)}`).bind(JSON.stringify(person.sourceIds))));
  return { naming: others, answers: answers.flatMap((one) => one.results.map(({ id }) => id)) };
}

async function forget(env: Databases & Keys, person: Person): Promise<void> {
  const { DB, ENCRYPTION_SECRET: secret } = env;
  for await (const rows of naming(env, person)) {
    if (rows.length === 0) continue;
    await DB.batch([
      ...addPrints(DB, await Promise.all(rows.map((row) => recordPrint(secret, row.tool, "activity_text", row.externalId)))),
      DB.prepare("DELETE FROM activity_text WHERE id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(rows.map(({ id }) => id))),
    ]);
  }
  const sources = JSON.stringify(person.sourceIds);
  await DB.batch(ANSWERS.map(({ table, quotes }) => DB.prepare(`DELETE FROM ${table} WHERE ${quotes(FROM_THESE)}`).bind(sources)));
  const readAgain = DB.prepare("DELETE FROM sync_cursors WHERE object GLOB 'activity_*:text' AND source_id IN (SELECT value FROM json_each(?1))").bind(sources);
  // Before and after: a stop, or a sync at this moment, can't leave a gap that nothing fills.
  await readAgain.run();
  for (let changes = ROWS_AT_ONCE; changes === ROWS_AT_ONCE;) {
    ({ meta: { changes } } = await DB.prepare(`DELETE FROM activity_text WHERE id IN (SELECT t.id FROM activity_text t JOIN activities a ON a.id = t.activity_id WHERE a.source_id IN (SELECT value FROM json_each(?1)) LIMIT ${ROWS_AT_ONCE})`).bind(sources).run());
  }
  await readAgain.run();
  await tidy(env);
}

async function clear({ SEARCH }: Databases): Promise<boolean> {
  const { results } = await SEARCH.prepare("SELECT rowid AS row FROM activity_search LIMIT ?1").bind(PAGE).all<{ row: number }>();
  if (results.length === 0) return false;
  await SEARCH.prepare("DELETE FROM activity_search WHERE rowid IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(results.map(({ row }) => row))).run();
  return true;
}

export const crmText: CrmTextStore = { save, find, named, drop, theirs, forget, tidy, clear };

/** Is the text of any kind turned on, in any CRM? */
export const textsAreOn = async ({ DB }: Pick<Env, "DB">): Promise<boolean> =>
  (await DB.prepare("SELECT EXISTS (SELECT 1 FROM sources s JOIN json_each(s.activity_kinds) k WHERE k.value GLOB '*_text') AS yes").first<number>("yes")) === 1;

/** What an answer says about where its words came from, in the `crm` of a source. */
export const crmMark = (sourceId: string, kind: TextKind): string => `${sourceId}:${textFlag(kind)}`;
const TURNED_ON = "SELECT s.id || ':' || k.value FROM sources s JOIN json_each(s.activity_kinds) k";
/** Answers in chats, and saved ones, that quote a text whose kind was turned off or whose CRM was deleted. */
export const DROP_ANSWERS = ANSWERS.map(({ table, quotes }) => `DELETE FROM ${table} WHERE ${quotes(`j.value ->> '$.crm' NOT IN (${TURNED_ON})`)}`);
export const dropAnswers = ({ DB }: Pick<Env, "DB">): D1PreparedStatement[] => DROP_ANSWERS.map((one) => DB.prepare(one));
export const marksAreOn = async ({ DB }: Pick<Env, "DB">, marks: readonly string[]): Promise<boolean> =>
  marks.length === 0 || (await DB.prepare(`SELECT NOT EXISTS (SELECT 1 FROM json_each(?1) j WHERE j.value NOT IN (${TURNED_ON})) AS yes`).bind(JSON.stringify(marks)).first<number>("yes")) === 1;
