// The search by meaning. Vectorize holds one list of numbers per customer line
// and per quote, under the row's own ID, and no text at all. The SEARCH database
// keeps the list of those IDs. An install without the index, without AI or with
// its AI limit used up loses nothing but this: the word search does the work.
import { numbersFor } from "../ai/meaning.ts";
import { MEANING } from "../ai/models.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { jsonChunks } from "../db/bulk.ts";
import { openDb, type Db } from "../db/index.ts";
import { codeOf, recordError } from "../ops/errors.ts";

defineErrors({
  meaning_unavailable: { status: 503, what: "The search by meaning didn't answer.", next: "The word search still works. It is tried again at the next search." },
});

/** How many texts go to the AI at once. */
const AT_ONCE = 100;
const PAGE = 5_000;
/** Vectorize takes up to 1,000 at a time when saving. The same is used for taking out. */
const IDS_AT_ONCE = 1_000;
/** The most it gives back without extra details. */
const NEAREST = 100;
const TABLES = ["quotes", "utterances"] as const;
/** What belongs in the index. What our own side said does not. */
const WANTED = { quotes: "t.topic <> 'promise'", utterances: "t.is_customer = 1" } as const;
/** So that numbers made in different ways never meet in one search. */
const SPACE = `v${MEANING.version}`;

/** The connection to Vectorize. The deploy leaves it out when the index can't be made. */
export const vectorIndex = (env: object): Vectorize | null => (env as { VECTORS?: Vectorize }).VECTORS ?? null;
/** Without this, one can only search by word. A local run has the connection, but nothing behind it. */
const isLocal = (error: unknown): boolean => error instanceof Error && /needs to be run remotely|not supported (?:in|for) local/i.test(error.message);

type Search = Pick<Env, "SEARCH">;
type Both = Pick<Env, "DB" | "SEARCH">;

async function mark(env: Search, ids: readonly string[], version: number): Promise<void> {
  for (const chunk of jsonChunks(ids)) await env.SEARCH.prepare("INSERT INTO vectors (ref, version) SELECT value, ?2 FROM json_each(?1) WHERE true ON CONFLICT (ref) DO UPDATE SET version = ?2").bind(chunk, version).run();
}

/**
 * Takes rows out of the search by meaning. IDs that aren't in it do no harm.
 * It never stops the work around it: if Vectorize doesn't answer, the rows stay
 * on the list and the nightly tidy-up tries again. Until then they are only
 * numbers under an ID that leads nowhere. Returns whether all are gone.
 */
export async function forgetVectors(env: Both, ids: Iterable<string>): Promise<boolean> {
  const known: string[] = [];
  for (const chunk of jsonChunks([...ids])) {
    const { results } = await env.SEARCH.prepare("UPDATE vectors SET version = 0 WHERE ref IN (SELECT value FROM json_each(?1)) RETURNING ref").bind(chunk).all<{ ref: string }>();
    known.push(...results.map(({ ref }) => ref));
  }
  const index = vectorIndex(env);
  // Without the connection nothing can be taken out now. The list remembers it, for when the connection is back.
  if (!index) return known.length === 0;
  try {
    for (let at = 0; at < known.length; at += IDS_AT_ONCE) {
      const some = known.slice(at, at + IDS_AT_ONCE);
      await index.deleteByIds(some);
      for (const chunk of jsonChunks(some)) await env.SEARCH.prepare("DELETE FROM vectors WHERE version = 0 AND ref IN (SELECT value FROM json_each(?1))").bind(chunk).run();
    }
    return true;
  } catch (error) {
    if (!isLocal(error)) await recordError(openDb(env), "meaning_unavailable", "voices:forget");
    return false;
  }
}

/** One round of taking out everything. Returns whether there is more to do. When Vectorize doesn't answer, it stops and keeps the list. */
export async function forgetAllVectors(env: Both): Promise<boolean> {
  const { results } = await env.SEARCH.prepare("SELECT ref FROM vectors ORDER BY ref LIMIT ?1").bind(PAGE).all<{ ref: string }>();
  return results.length > 0 && (await forgetVectors(env, results.map(({ ref }) => ref)));
}

/** Takes out what no longer has a row, whoever deleted it: a source, the sample, an old transcript. */
export async function forgetOrphans(env: Both): Promise<boolean> {
  let all = true;
  for (let after = ""; ;) {
    const { results } = await env.SEARCH.prepare("SELECT ref FROM vectors WHERE ref > ?1 ORDER BY ref LIMIT ?2").bind(after, PAGE).all<{ ref: string }>();
    if (results.length === 0) return all;
    after = results.at(-1)!.ref;
    const { results: gone } = await env.DB.prepare(`SELECT j.value AS id FROM json_each(?1) j WHERE ${TABLES.map((table) => `NOT EXISTS (SELECT 1 FROM ${table} t WHERE t.id = j.value AND ${WANTED[table]})`).join(" AND ")}`)
      .bind(JSON.stringify(results.map(({ ref }) => ref))).all<{ id: string }>();
    if (gone.length > 0) all = (await forgetVectors(env, gone.map(({ id }) => id))) && all;
  }
}

type Work = { env: Env; db: Db; now?: Date };

/**
 * Adds what is missing, up to `most` texts, and does again what was made with
 * another version. `calls` limits it to a few calls. Safe to repeat: the same ID
 * is written over. Returns whether everything is in.
 */
export async function addVectors({ env, db, now }: Work, { most, calls }: { most: number; calls?: readonly string[] }): Promise<boolean> {
  const index = vectorIndex(env);
  if (!index) return true;
  let left = most;
  const only = calls && JSON.stringify(calls);
  for (const table of TABLES) {
    for (let after = 0; ;) {
      const { results: rows } = await env.DB.prepare(`SELECT t.rowid AS row, t.id FROM ${table} t WHERE t.rowid > ?1 AND ${WANTED[table]}${only ? " AND t.call_id IN (SELECT value FROM json_each(?3))" : ""} ORDER BY t.rowid LIMIT ?2`)
        .bind(after, PAGE, ...(only ? [only] : [])).all<{ row: number; id: string }>();
      if (rows.length === 0) break;
      after = rows.at(-1)!.row;
      const { results: missing } = await env.SEARCH.prepare("SELECT j.value AS id FROM json_each(?1) j LEFT JOIN vectors v ON v.ref = j.value WHERE v.version IS NOT ?2").bind(JSON.stringify(rows.map(({ id }) => id)), MEANING.version).all<{ id: string }>();
      for (let at = 0; at < missing.length; at += AT_ONCE) {
        const batch = missing.slice(at, at + AT_ONCE);
        const some = batch.slice(0, left);
        left -= some.length;
        if (some.length > 0) await add({ env, db, now }, index, table, some.map(({ id }) => id));
        if (some.length < batch.length) return false;
      }
      if (rows.length < PAGE) break;
    }
  }
  return true;
}

async function add({ env, db, now }: Work, index: Vectorize, table: (typeof TABLES)[number], ids: string[]): Promise<void> {
  const { results: rows } = await env.DB.prepare(`SELECT t.id, t.text FROM ${table} t WHERE t.id IN (SELECT value FROM json_each(?1)) AND trim(t.text) <> ''`).bind(JSON.stringify(ids)).all<{ id: string; text: string }>();
  if (rows.length === 0) return;
  const numbers = await numbersFor({ env, db, now }, "answer", rows.map(({ text }) => text));
  const done = rows.map(({ id }) => id);
  // On the list first, so that nothing can ever be in the index without us knowing.
  await mark(env, done, 0);
  try {
    await index.upsert(rows.map(({ id }, i) => ({ id, values: numbers[i]!, namespace: SPACE })));
  } catch (error) {
    throw new AppError(isLocal(error) ? "ai_off" : "meaning_unavailable");
  }
  await mark(env, done, MEANING.version);
}

/**
 * The nightly work, after new calls were read. An install where the AI is off
 * or used up has nothing to do, and that is no failure.
 */
export async function tidyVectors(work: Work, most = 5_000): Promise<{ finished: boolean }> {
  if (!vectorIndex(work.env)) return { finished: true };
  const gone = await forgetOrphans(work.env);
  try {
    return { finished: (await addVectors(work, { most })) && gone };
  } catch (error) {
    if (["ai_off", "ai_limit"].includes(codeOf(error))) return { finished: false };
    throw error;
  }
}

export type Near = { ids: string[]; state: "used" | "off" | "failed" };
/** While someone waits. The word search is ready by then. */
const PATIENCE_MS = 1_500;

/** The rows closest in meaning, best first. Whatever goes wrong here, the word search still answers. */
export async function nearest({ env, db, now }: Work, question: string): Promise<Near> {
  const index = vectorIndex(env);
  if (!index || question.trim() === "") return { ids: [], state: "off" };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const find = async () => {
      const [numbers] = await numbersFor({ env, db, now, timeoutMs: PATIENCE_MS }, "question", [question]);
      return index.query(numbers!, { topK: NEAREST, namespace: SPACE });
    };
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), PATIENCE_MS); });
    const found = await Promise.race([find(), late]);
    if (!found) throw new AppError("meaning_unavailable");
    return { ids: found.matches.filter(({ score }) => score >= MEANING.closeEnough).map(({ id }) => id), state: "used" };
  } catch (error) {
    if (isLocal(error) || ["ai_off", "ai_limit"].includes(codeOf(error))) return { ids: [], state: "off" };
    await recordError(db, "meaning_unavailable", "voices:search");
    return { ids: [], state: "failed" };
  } finally {
    clearTimeout(timer);
  }
}
