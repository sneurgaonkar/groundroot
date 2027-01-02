// Only for tests.
import { applyD1Migrations, createExecutionContext, reset, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { getTableColumns, getTableName, is } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { buildApp, type Actor, type Role, type Route } from "../core/http.ts";
import { openDb } from "../db/index.ts";
import * as schema from "../db/schema.ts";
import { opsRoutes } from "./index.ts";
import { runBackup } from "./backup.ts";
import { takeLock } from "./locks.ts";

export const ORIGIN = "https://hub.example";
export const db = openDb(env);
export const ROLES_AND_NOBODY = ["owner", "editor", "reader", null] as const;
export const as = (role: Role | null): Actor | null => role && { id: `person-${role}`, name: "Maya", email: "maya@quillmere.example", role, sessionId: "s1", twoStep: true };

export async function request(method: string, path: string, role: Role | null, init: RequestInit = {}, using: Env = env, routes: Route[] = opsRoutes): Promise<Response> {
  const ctx = createExecutionContext();
  const app = buildApp(routes, { getActor: async () => as(role) });
  const response = await app.fetch(new Request(ORIGIN + path, { method, ...init, headers: { origin: ORIGIN, ...(init.headers as Record<string, string>) } }), using, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}
export async function call(method: string, path: string, role: Role | null, init?: RequestInit, using?: Env) {
  const response = await request(method, path, role, init, using);
  return { status: response.status, body: (await response.json()) as any };
}

/** The same as a brand-new install. */
export async function freshInstall(): Promise<void> {
  const test = env as Env & Record<"TEST_MIGRATIONS" | "TEST_MIGRATIONS_SEARCH", Parameters<typeof applyD1Migrations>[1]>;
  await reset();
  await applyD1Migrations(test.DB, test.TEST_MIGRATIONS);
  await applyD1Migrations(test.SEARCH, test.TEST_MIGRATIONS_SEARCH);
}

export const addWorkspace = (values: Partial<typeof schema.workspace.$inferInsert> = {}) =>
  db.insert(schema.workspace).values({ id: "workspace", name: "Quillmere Shifts", createdAt: new Date("2027-01-01T00:00:00Z"), ...values });

export const allTables = Object.values(schema).filter((value) => is(value, SQLiteTable)) as unknown as SQLiteTable[];

/** Puts rows in every table, made from the schema itself, so a new table can't be forgotten. */
export async function fillEveryTable(count = 3): Promise<void> {
  const waiting = [...allTables];
  const done = new Set<string>();
  while (waiting.length > 0) {
    const table = waiting.splice(waiting.findIndex((t) => getTableConfig(t).foreignKeys.every((key) => done.has(getTableName(key.reference().foreignTable)))), 1)[0]!;
    const config = getTableConfig(table);
    const name = config.name;
    const links = new Map(config.foreignKeys.map((key) => [key.reference().columns[0]!.name, getTableName(key.reference().foreignTable)]));
    const total = name === "workspace" ? 1 : count;
    for (let i = 0; i < total; i++) {
      const row: Record<string, unknown> = {};
      for (const [key, column] of Object.entries(getTableColumns(table))) {
        const parent = links.get(column.name);
        if (name === "workspace" && column.name === "id") row[key] = "workspace";
        else if (name === "workspace" && column.name === "time_zone") row[key] = "America/New_York";
        else if (parent) row[key] = `${parent}-id-${i}`;
        // Every third row leaves out what it may, so that empty values are covered too.
        else if (!column.notNull && i % 3 === 2) row[key] = null;
        else if (column.enumValues?.length) row[key] = column.enumValues[i % column.enumValues.length];
        else if (column.dataType === "date") row[key] = new Date(Date.UTC(2027, 0, 1) + i * 86_400_123);
        else if (column.dataType === "boolean") row[key] = i % 2 === 0;
        else if (column.dataType === "json") row[key] = { n: i, text: `"quoted" \n é 😀 ${i}` };
        else if (column.dataType === "number") row[key] = column.columnType === "SQLiteReal" ? i + 0.1 : i * 1_000_003;
        else row[key] = column.name === "id" ? `${name}-id-${i}` : `${column.name} ${i} "é", 'x'\r\n😀 =1+1`;
      }
      await db.insert(table).values(row as never);
    }
    done.add(name);
  }
}

/** Count and content of every table that a backup holds. `ids` limits the audit log to rows that were there before. */
export async function contents(auditIds?: string[]): Promise<Record<string, { count: number; hash: string }>> {
  const found: Record<string, { count: number; hash: string }> = {};
  for (const table of allTables) {
    const name = getTableName(table);
    if (["session", "verification", "oauth_clients", "oauth_consents", "oauth_tokens", "attempts", "deal_histories", "deal_steps"].includes(name)) continue;
    let { results } = await env.DB.prepare(`SELECT * FROM "${name}" ORDER BY id`).all();
    if (name === "jobs") results = results.map(({ locked_until: _a, lock_token: _b, ...row }) => row);
    if (name === "sources") results = results.map(({ writes_on: _on, write_secret_encrypted: _key, ...row }) => row); // a restore turns changes off
    if (name === "alerts") results = results.filter((row) => row.kind !== "backup_restored"); // the restore's own note
    if (name === "audit_events" && auditIds) results = results.filter((row) => auditIds.includes(row.id as string));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(results)));
    found[name] = { count: results.length, hash: [...new Uint8Array(digest)].map((byte) => byte.toString(16)).join("-") };
  }
  return found;
}

export const BACKUP_ID = "groundroot-2027-03-07-100000-0123abcd";
/** Makes a backup without the Workflow and returns the finished file. */
export async function makeBackup(id = BACKUP_ID, using: Env = env): Promise<Uint8Array<ArrayBuffer>> {
  await takeLock(db, "backup", id, new Date(), 60);
  await runBackup(using, id, (_name, work) => work());
  return new Uint8Array(await (await env.FILES.get(`backups/${id}.backup`))!.arrayBuffer());
}
