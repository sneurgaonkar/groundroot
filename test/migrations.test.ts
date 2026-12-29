import { applyD1Migrations, reset } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import removedColumns from "./removed-columns.json";

// An install can skip versions and sit on real rows for months. So before each
// migration every table is filled with rows in the shape of the version before,
// and afterwards those rows, and that version's own writes, must still work.
type Migrations = Parameters<typeof applyD1Migrations>[1];
type Removed = { table: string; column?: string }[];
const all = env as Env & { TEST_MIGRATIONS: Migrations; TEST_MIGRATIONS_SEARCH: Migrations };

type Column = { name: string; type: string; notnull: number; dflt_value: string | null };
type Shape = Map<string, Column[]>;

async function readShape(db: D1Database): Promise<Shape> {
  const { results } = await db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table'").all<{ name: string; sql: string | null }>();
  const virtual = results.filter(({ sql }) => /^create virtual/i.test(sql ?? "")).map(({ name }) => name);
  const shape: Shape = new Map();
  for (const { name } of results) {
    // Tables of D1 itself, and the ones a search table keeps for its own use.
    if (/^(sqlite_|_cf_|d1_migrations$)/.test(name) || virtual.some((table) => name.startsWith(`${table}_`))) continue;
    shape.set(name, (await db.prepare(`PRAGMA table_info("${name}")`).all<Column>()).results);
  }
  return shape;
}

const type = (column: Column) => column.type.toLowerCase();
// Every text is the same in one round, so a link to another table's id always fits.
const value = (column: Column, round: number) => (type(column) === "integer" ? round : type(column) === "real" ? round + 0.5 : `row-${round}`);

/** One full row in every table, and one with only what the shape demands. */
async function fill(db: D1Database, shape: Shape, round: number): Promise<void> {
  const inserts = [...shape].flatMap(([table, columns]) => {
    const insert = (used: Column[], number: number) =>
      db.prepare(`INSERT INTO "${table}" (${used.map(({ name }) => `"${name}"`).join(", ")}) VALUES (${used.map(() => "?").join(", ")})`).bind(...used.map((column) => value(column, number)));
    const needed = columns.filter((column) => column.name === "id" || (column.notnull && column.dflt_value === null));
    return [insert(columns, round), ...(needed.length > 0 ? [insert(needed, round + 1)] : [])];
  });
  await db.batch([db.prepare("PRAGMA defer_foreign_keys = ON"), ...inserts]);
}

/** Leaves out what may be removed, because no version still in use reads or writes it. */
const without = (shape: Shape, removed: Removed): Shape =>
  new Map([...shape].flatMap(([table, columns]) => {
    if (removed.some((item) => item.table === table && !item.column)) return [];
    return [[table, columns.filter(({ name }) => !removed.some((item) => item.table === table && item.column === name))] as const];
  }));

async function readRows(db: D1Database, shape: Shape) {
  const rows = new Map<string, unknown[]>();
  for (const [table, columns] of shape) {
    // With the table's name in front, SQLite can't take a missing column for a piece of text.
    const names = columns.map(({ name }) => `"${table}"."${name}"`).join(", ");
    rows.set(table, (await db.prepare(`SELECT ${names} FROM "${table}" ORDER BY ${names}`).all()).results);
  }
  return rows;
}

async function upgrade(db: D1Database, migrations: Migrations, removed: Removed) {
  let shape: Shape = new Map();
  for (const [i, migration] of migrations.entries()) {
    const inUse = without(shape, removed);
    const before = await readRows(db, inUse);
    await applyD1Migrations(db, [migration]);
    for (const [table, rows] of await readRows(db, inUse)) {
      expect(rows, `${migration.name} changed or lost rows in ${table}`).toEqual(before.get(table));
    }
    // The version before keeps running until the new one is live, and again after a rollback.
    await fill(db, inUse, i * 10 + 5).catch((error: Error) => {
      throw new Error(`After ${migration.name}, the version before it can't save rows any more: ${error.message}`);
    });
    shape = await readShape(db);
    await fill(db, shape, i * 10 + 10);
  }
  expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
  return shape;
}

test("every migration of the main database works on a filled one", async () => {
  await reset();
  const shape = await upgrade(all.DB, all.TEST_MIGRATIONS, removedColumns);
  expect(shape.size).toBeGreaterThan(30);
  for (const [table] of shape) {
    expect((await all.DB.prepare(`SELECT count(*) AS n FROM "${table}"`).first<{ n: number }>())!.n, table).toBeGreaterThan(1);
  }
});

test("every migration of the search database works on a filled one", async () => {
  await reset();
  expect((await upgrade(all.SEARCH, all.TEST_MIGRATIONS_SEARCH, [])).has("search_text")).toBe(true);
});

const planted = async (sql: string[], removed: Removed = []) => {
  await reset();
  const first = { name: "0000_first.sql", queries: ["CREATE TABLE a (id text PRIMARY KEY, note text, n integer NOT NULL)"] };
  await upgrade(all.DB, [first, { name: "0001_planted.sql", queries: sql }], removed);
};

test("adding is fine", async () => {
  await planted(["ALTER TABLE a ADD COLUMN extra text", "CREATE TABLE b (id text PRIMARY KEY, a_id text NOT NULL REFERENCES a(id))"]);
});

test("removing, renaming and losing are caught", async () => {
  await expect(planted(["ALTER TABLE a DROP COLUMN note"])).rejects.toThrow(/note/);
  await expect(planted(["ALTER TABLE a RENAME COLUMN note TO text"])).rejects.toThrow(/note/);
  await expect(planted(["DROP TABLE a"])).rejects.toThrow(/no such table/);
  await expect(planted(["ALTER TABLE a RENAME TO b"])).rejects.toThrow(/no such table/);
  await expect(planted(["DELETE FROM a WHERE n = 10"])).rejects.toThrow(/0001_planted\.sql changed or lost rows in a/);
  await expect(planted(["UPDATE a SET note = 'x'"])).rejects.toThrow(/changed or lost rows/);
});

test("a rule the version before doesn't know about is caught", async () => {
  await expect(planted([
    "CREATE TABLE new_a (id text PRIMARY KEY, note text, n integer NOT NULL, extra text NOT NULL)",
    "INSERT INTO new_a SELECT id, note, n, 'x' FROM a", "DROP TABLE a", "ALTER TABLE new_a RENAME TO a",
  ])).rejects.toThrow(/version before it can't save rows/);
});

test("a listed removal is allowed, and nothing else", async () => {
  await planted(["ALTER TABLE a DROP COLUMN note"], [{ table: "a", column: "note" }]);
  await expect(planted(["ALTER TABLE a DROP COLUMN note"], [{ table: "a", column: "other" }])).rejects.toThrow(/note/);
});
