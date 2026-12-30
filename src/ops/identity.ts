// Who a scheduled job is to the databases: a name, and the tables it works with.
// Each statement is checked before it goes out, so a mistake in one job, or a
// line someone slipped into it, can't read or change what isn't its business.
// The lists stand next to the jobs, in scheduler.ts and in each module's job.ts.
import { AppError, defineErrors } from "../core/errors.ts";
import { log } from "../core/log.ts";
import { openDb, type Db } from "../db/index.ts";
import { tablesUsed } from "../db/tables-used.ts";

defineErrors({
  job_table_refused: { status: 500, what: "A scheduled job asked for data that isn't on its list, so it was stopped.", next: "Report it with this code and the job's name. Whoever wrote the job has to add the table to its list, or stop asking for it." },
  job_sql_unreadable: { status: 500, what: "A scheduled job asked the database something that we couldn't check, so it was stopped.", next: "Report it with this code and the job's name. Whoever wrote the job has to write that question in a simpler way." },
});

/** Any job may note its own errors. */
const ALWAYS = ["app_errors"];

/** A job asks the same things again and again. What a statement reads never changes, so each is read once. */
const MOST_KNOWN = 1_000;
const known = new Map<string, ReadonlySet<string> | null>();
function tablesOf(sql: string): ReadonlySet<string> | null {
  const before = known.get(sql);
  if (before !== undefined) return before;
  if (known.size >= MOST_KNOWN) known.clear();
  const tables = tablesUsed(sql);
  known.set(sql, tables);
  return tables;
}

function narrowDatabase(database: D1Database, job: string, allowed: ReadonlySet<string>): D1Database {
  // Never the statement itself: it can hold values.
  const refuse = (code: string, table?: string): never => { log("error", code, { route: `job:${job}`, ...(table && { id: table }) }); throw new AppError(code); };
  const prepare = (on: Pick<D1Database, "prepare">) => (sql: string): D1PreparedStatement => {
    const tables = tablesOf(sql);
    if (!tables) return refuse("job_sql_unreadable");
    for (const table of tables) if (!allowed.has(table)) return refuse("job_table_refused", table);
    return on.prepare(sql);
  };
  return {
    prepare: prepare(database),
    // Its statements were all checked when they were prepared.
    batch: (statements) => database.batch(statements),
    withSession: (start) => {
      const session = database.withSession(start as D1SessionConstraint);
      return { prepare: prepare(session), batch: (statements) => session.batch(statements), getBookmark: () => session.getBookmark() };
    },
    // Neither takes a prepared statement, so there is nothing to check.
    exec: async () => refuse("job_sql_unreadable"),
    dump: async () => refuse("job_sql_unreadable"),
  };
}

/** The same databases, for this job's tables only. Without a list, there is none it may touch. */
export function asJob<T extends { env: Env; db: Db }>(context: T, job: string, tables: readonly string[] = []): T {
  const allowed = new Set([...ALWAYS, ...tables]);
  const env = { ...context.env, DB: narrowDatabase(context.env.DB, job, allowed), SEARCH: narrowDatabase(context.env.SEARCH, job, allowed) };
  return { ...context, env, db: openDb(env) };
}
