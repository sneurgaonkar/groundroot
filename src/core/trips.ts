// What stands between one request and the databases. On Cloudflare each trip
// there has a distance, and a request may have six on their way at most. So:
// - The trips are counted. One that starts before another has come back costs no
//   extra time, so the number that had to wait for the one before is counted too.
// - While a page is read, all questions that are ready at the same moment travel
//   together. The parts of a page can each ask for what they need, in their own file.
// - The same question is asked once. Many parts need the same settings and facts.

export type Trips = {
  count: number;
  /** The longest chain: how many had to wait for the one before. */
  inRow: number;
  /** Milliseconds with at least one trip on its way. */
  ms: number;
};
type Answer = D1Result<Record<string, unknown>>;
type Waiting = { list: D1PreparedStatement[]; done: (answers: Answer[]) => void; failed: (error: unknown) => void };
type State = Trips & { open: number; since: number; /** Null when every question makes its own trip. */ known: Map<string, Promise<unknown>> | null };
/** What we know about a statement of ours. */
type Own = { real: D1PreparedStatement; sql: string; values: readonly unknown[]; reads: boolean };

/**
 * The same surroundings, with both databases counted. `together` is for a request
 * that only reads. After any statement that isn't a plain read, everything is asked
 * afresh. Call `end` when the answer is ready, so that work which goes on
 * afterwards always sees what is saved.
 */
export function countTrips<E extends Pick<Env, "DB" | "SEARCH">>(env: E, together = false): { env: E; trips: Trips; end: () => void } {
  const state: State = { count: 0, inRow: 0, ms: 0, open: 0, since: 0, known: together ? new Map() : null };
  return { env: { ...env, DB: counted(env.DB, state, "main"), SEARCH: counted(env.SEARCH, state, "search") }, trips: state, end: () => { state.known = null; } };
}

async function trip<T>(state: State, go: () => Promise<T>): Promise<T> {
  const place = state.inRow + 1;
  state.count++;
  if (state.open++ === 0) state.since = Date.now();
  try {
    return await go();
  } finally {
    state.inRow = Math.max(state.inRow, place);
    if (--state.open === 0) state.ms += Date.now() - state.since;
  }
}

const TRAVELS = new Set<PropertyKey>(["first", "run", "all", "raw", "exec", "dump"]);
/** A longer answer is shared only with whoever asks while it is on its way. */
const MOST_ROWS = 1_000;
/** Kept from the start, because a test can stop the clock. */
const soon = setTimeout;

const withoutText = (sql: string) => sql.replace(/--[^\n]*/g, " ").replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"/g, " ");
/** Only what is surely a read, and gives the same answer each time. Anything else counts as a change. */
export const isPlainRead = (sql: string): boolean => /^\s*(select|with)\b/i.test(sql) && !/\b(insert|update|delete|replace\s+into|random|randomblob|returning|pragma)\b/i.test(withoutText(sql));

/**
 * Answers that travel together come back by column name, and two columns with one
 * name would become one. So a question that wants plain lists gets a name of its
 * own for each column. Null when in doubt: then it makes its own trip, unchanged.
 */
export function withOwnNames(sql: string): string | null {
  const start = /^\s*select\s+(distinct\s+)?/i.exec(sql)?.[0].length;
  if (start === undefined || /\b(union|intersect|except)\b/i.test(withoutText(sql))) return null;
  const columns: string[] = [];
  let depth = 0, quote = "", from = start, end = sql.length;
  for (let i = start; i < sql.length; i++) {
    const letter = sql[i]!;
    if (quote) { if (letter === quote) quote = ""; }
    else if (letter === "'" || letter === '"') quote = letter;
    else if (letter === "(") depth++;
    else if (letter === ")") depth--;
    else if (depth === 0 && letter === ",") { columns.push(sql.slice(from, i)); from = i + 1; }
    else if (depth === 0 && /^\sfrom\s/i.test(sql.slice(i, i + 6))) { end = i; break; }
  }
  columns.push(sql.slice(from, end));
  if (columns.some((one) => one.trim() === "" || one.trim().endsWith("*") || one.includes("--"))) return null;
  const named = (column: string) => / as ("[^"]+"|\w+)\s*$/i.exec(column)?.[1];
  const aliases = columns.flatMap((one) => named(one) ?? []);
  if (new Set(aliases).size !== aliases.length || aliases.some((one) => /^"?c\d+"?$/i.test(one))) return null;
  return sql.slice(0, start) + columns.map((one, i) => (named(one) ? one : `${one} as "c${i}"`)).join(",") + sql.slice(end);
}

function counted(db: D1Database, state: State, name: string): D1Database {
  /** A batch only takes the database's own statements. */
  const owned = new WeakMap<object, Own>();
  let waiting: Waiting[] = [];

  async function leave(): Promise<void> {
    const all = waiting;
    waiting = [];
    const go = async ({ list, done, failed }: Waiting) => { try { done(await trip(state, () => db.batch<Record<string, unknown>>(list))); } catch (error) { failed(error); } };
    if (all.length === 1) return go(all[0]!);
    const answers = await trip(state, () => db.batch<Record<string, unknown>>(all.flatMap((one) => one.list))).catch(() => null);
    // One of them can't be answered. Alone, each gets its own answer or its own error.
    if (!answers) return void await Promise.all(all.map(go));
    for (const { list, done } of all) done(answers.splice(0, list.length));
  }
  /** Leaves once everything that can run now has run, so that whatever else is ready comes along. */
  const join = (list: D1PreparedStatement[]) => new Promise<Answer[]>((done, failed) => {
    if (waiting.push({ list, done, failed }) === 1) soon(() => void leave(), 0);
  });

  /** `size` is the number of rows. Whoever asks gets an answer that others hold too, so nobody may change it. */
  function once<T>(key: string | null, go: () => Promise<T>, size: (answer: T) => number): Promise<T> {
    const { known } = state;
    if (!known || key === null) return go();
    const before = known.get(key) as Promise<T> | undefined;
    if (before) return before;
    const asking = go();
    known.set(key, asking);
    const forget = () => { if (known.get(key) === asking) known.delete(key); };
    // A question that failed is asked again, and a long answer doesn't stay in memory.
    asking.then((answer) => { if (size(answer) > MOST_ROWS) forget(); }, forget);
    return asking;
  }
  async function read({ real, sql, values }: Own, method: string, args: readonly unknown[]): Promise<unknown> {
    const keyFor = (how: string) => (values.every((one) => one === null || typeof one !== "object") ? JSON.stringify([name, how, sql, values]) : null);
    const named = method === "raw" && args.length === 0 ? withOwnNames(sql) : null;
    if (method === "raw" && !named) {
      const rows = await once(keyFor(`raw ${JSON.stringify(args)}`), () => trip(state, () => real.raw(...args as [])) as Promise<unknown[][]>, (list) => list.length);
      return rows.map((row) => [...row]);
    }
    const { results, ...more } = await once(keyFor(named ? "list" : "all"), async () => (await join([named ? db.prepare(named).bind(...values) : real]))[0]!, (answer) => answer.results.length);
    if (named) return results.map((row) => Object.values(row));
    if (method !== "first") return { ...more, results: results.map((row) => ({ ...row })) };
    const row = results[0];
    return row === undefined ? null : args.length > 0 ? row[args[0] as string] : { ...row };
  }
  /** Whatever was known may have changed by the time this is done. */
  async function change<T>(go: () => Promise<T>): Promise<T> {
    state.known?.clear();
    try { return await trip(state, go); } finally { state.known?.clear(); }
  }

  const statement = (own: Own): D1PreparedStatement => {
    const shown = new Proxy(own.real, {
      get: (real, method) => {
        if (method === "bind") return (...values: unknown[]) => statement({ ...own, real: real.bind(...values), values });
        const value = Reflect.get(real, method) as unknown;
        if (typeof value !== "function") return value;
        const call = async (args: unknown[]) => (value as (...args: unknown[]) => unknown).apply(real, args);
        if (!TRAVELS.has(method)) return (...args: unknown[]) => (value as (...args: unknown[]) => unknown).apply(real, args);
        return (...args: unknown[]) => (!own.reads ? change(() => call(args)) : state.known ? read(own, method as string, args) : trip(state, () => call(args)));
      },
    });
    owned.set(shown, own);
    return shown;
  };
  return new Proxy(db, {
    get: (_, method) => {
      if (method === "prepare") return (sql: string) => statement({ real: db.prepare(sql), sql, values: [], reads: isPlainRead(sql) });
      if (method === "batch") {
        return (list: D1PreparedStatement[]) => {
          const real = list.map((one) => owned.get(one)?.real ?? one);
          if (!list.every((one) => owned.get(one)?.reads)) return change(() => db.batch(real));
          return state.known && real.length > 0 ? join(real) : trip(state, () => db.batch(real));
        };
      }
      const value = Reflect.get(db, method) as unknown;
      if (typeof value !== "function") return value;
      const call = (args: unknown[]) => (value as (...args: unknown[]) => unknown).apply(db, args);
      return TRAVELS.has(method) ? (...args: unknown[]) => change(async () => call(args)) : (...args: unknown[]) => call(args);
    },
  });
}
