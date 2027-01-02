// What a backup holds, read from the database itself and not from the code. So
// a new table is included without anyone remembering to, and code that was
// rolled back to an older version still saves columns it doesn't know.

/**
 * Not in a backup:
 * - session, verification: sign-ins and short-lived codes. Everyone signs in
 *   again after a restore.
 * - attempts: counts of recent tries, worth nothing after 15 minutes.
 * - oauth_tokens, oauth_consents, oauth_clients: assistants that are connected.
 *   One that was ended since would work again, so everyone connects again.
 * - deal_histories, deal_steps: put together from the deals, and made again
 *   within 15 minutes. They go with their source, by the database itself.
 * - jobs' lock columns, which belong to runs that are going on right now.
 * Files (call transcripts and uploads, in R2) and the SEARCH database, which is
 * rebuilt from this one, are not in it either.
 */
/** Left out, and pointing to people: they go first when the tables are emptied. */
export const SIGNED_IN = ["session", "verification", "oauth_tokens", "oauth_consents", "oauth_clients"];
const LEFT_OUT = new Set([...SIGNED_IN, "attempts", "deal_histories", "deal_steps"]);
const LEFT_OUT_COLUMNS: Record<string, string[]> = { jobs: ["locked_until", "lock_token"] };
/** Kept by SQLite, Cloudflare and the migrations. */
const INTERNAL = /^(sqlite_|_cf_|d1_)/;

export type Table = { name: string; columns: string[]; /** The columns that hold text. */ texts: string[]; parents: { column: string; table: string; required: boolean }[] };

export const quote = (name: string): string => {
  if (!/^\w+$/.test(name)) throw new Error("unexpected_table_name");
  return `"${name}"`;
};

/** Every table to save, with a table always after the ones it points to, and `workspace` last. */
export async function readTables(db: D1Database): Promise<Table[]> {
  const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all<{ name: string }>();
  const names = results.map(({ name }) => name).filter((name) => !INTERNAL.test(name) && !LEFT_OUT.has(name));
  const answers = await db.batch<Record<string, string | number>>(names.flatMap((name) => [
    db.prepare(`PRAGMA table_info(${quote(name)})`),
    db.prepare(`PRAGMA foreign_key_list(${quote(name)})`),
  ]));
  const waiting = names.map((name, i): Table => {
    const columns = answers[2 * i]!.results.filter((column) => !LEFT_OUT_COLUMNS[name]?.includes(String(column.name)));
    const parents = answers[2 * i + 1]!.results.map((key) => ({
      column: String(key.from),
      table: String(key.table),
      required: columns.some((column) => column.name === key.from && column.notnull === 1),
    }));
    return { name, columns: columns.map((column) => String(column.name)), texts: columns.filter((column) => column.type === "TEXT" || column.type === "text").map((column) => String(column.name)), parents };
  });

  const ordered: Table[] = [];
  // Stable, so a table keeps its place in the alphabet unless it has to wait.
  while (waiting.length > 0) {
    const next = waiting.findIndex((table) => (table.name !== "workspace" || waiting.length === 1) && !table.parents.some((parent) => waiting.some((other) => other !== table && other.name === parent.table)));
    if (next === -1) throw new Error("tables_point_in_a_circle");
    ordered.push(...waiting.splice(next, 1));
  }
  return ordered;
}

/** For a batch that also holds statements written by hand. */
export const asStatement = (env: Env, query: { toSQL(): { sql: string; params: unknown[] } }): D1PreparedStatement => {
  const { sql: text, params } = query.toSQL();
  return env.DB.prepare(text).bind(...params);
};
