// Only for tests: runs syncs without the Workflow.
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { sealSettings } from "../connectors/index.ts";
import type { ConnectionSettings } from "../connectors/types.ts";
import { sources, syncRuns } from "../db/schema.ts";
import { db } from "../ops/test-helpers.ts";
import { fakeConnector, type Script } from "./fake-connector.ts";
import { startSync, type SyncParams } from "./index.ts";
import { runSync, type Steps, type SyncResult } from "./run.ts";

/** A Tuesday, 3:00 AM in New York. */
export const TUESDAY = new Date("2027-01-12T08:00:00Z");
export const later = (days: number, minutes = 0) => new Date(TUESDAY.getTime() + days * 86_400_000 + minutes * 60_000);

export const addSource = async (id = "s1", values: Partial<typeof sources.$inferInsert> = {}, settings?: ConnectionSettings) =>
  void await db.insert(sources).values({ id, kind: "hubspot", route: "direct", label: "Our CRM", status: "connected", allowedActions: [], createdAt: later(-1), ...values, ...(settings && { secretEncrypted: await sealSettings(env, id, settings) }) });

/** An env whose Workflow only notes what it was asked to run. */
export function noted(): { env: Env; started: SyncParams[] } {
  const started: SyncParams[] = [];
  return { started, env: { ...env, SYNC: { create: async ({ params }: { params: SyncParams }) => { started.push(params); return {}; } } } as unknown as Env };
}

export type Ran = SyncResult & { runId: string; steps: string[]; results: unknown[]; slept: number[] };
/** Starts a sync and carries it out. `stopAfter` pulls the plug after that many steps, the way a crash would. */
export async function sync(script: Script | ReturnType<typeof fakeConnector>, { id = "s1", now = TUESDAY, stopAfter = Infinity, using = env as Env, twice = false, whileAsleep = async () => {}, afterStep = (_name: string): void => {}, only = undefined as SyncParams["only"] } = {}): Promise<Ran> {
  const starter = noted();
  if (!(await startSync(starter.env, db, id, now, only))) throw new Error("busy");
  const params = starter.started[0]!;
  const ran = { runId: params.runId, steps: [] as string[], results: [] as unknown[], slept: [] as number[] };
  const steps: Steps = {
    run: async (name, work) => {
      if (ran.steps.length >= stopAfter) throw new Unplugged();
      if (ran.steps.includes(name)) throw new Error(`two steps are called ${name}`);
      ran.steps.push(name);
      let result = await work();
      // As if Cloudflare lost the answer of a step that had already saved its work.
      if (twice) result = await work();
      afterStep(name);
      ran.results.push(result);
      return JSON.parse(JSON.stringify(result));
    },
    sleep: async (_name, seconds) => { ran.slept.push(seconds); await whileAsleep(); },
  };
  const open = "open" in script ? script.open : fakeConnector(script).open;
  return { ...ran, ...(await runSync(using, params, steps, open, () => now)) };
}
export class Unplugged extends Error {}
/** The same, for a run that is meant to die partway. */
export async function syncUntil(stopAfter: number, script: Parameters<typeof sync>[0], options: Parameters<typeof sync>[1] = {}): Promise<void> {
  const error = await sync(script, { ...options, stopAfter }).then(() => null, (reason: unknown) => reason);
  if (!(error instanceof Unplugged)) throw new Error("the sync ended before it was stopped", { cause: error });
}

export const runOf = async (runId: string) => (await db.select().from(syncRuns).where(eq(syncRuns.id, runId)))[0]!;
export const sourceOf = async (id = "s1") => (await db.select().from(sources).where(eq(sources.id, id)))[0]!;
export const count = async (table: string, where = "1") => (await env.DB.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).first<number>("n"))!;
export const range = <T>(n: number, make: (n: number) => T, from = 1): T[] => Array.from({ length: n }, (_, i) => make(i + from));

/** Notes the size of everything sent to D1. */
export function measured() {
  const most = { bound: 0, sqlBytes: 0, valueBytes: 0, statements: 0 };
  let queries = 0;
  const real = new WeakMap<object, D1PreparedStatement>();
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const wrapped = new Proxy(statement, { get: (target, key) => {
      if (key === "bind") return (...values: unknown[]) => {
        most.bound = Math.max(most.bound, values.length);
        for (const value of values) if (typeof value === "string") most.valueBytes = Math.max(most.valueBytes, new TextEncoder().encode(value).length);
        return wrap(target.bind(...values));
      };
      const found = Reflect.get(target, key);
      return typeof found === "function" ? (...args: unknown[]) => { queries++; return found.apply(target, args); } : found;
    } });
    real.set(wrapped, statement);
    return wrapped;
  };
  const DB = new Proxy(env.DB, { get: (target, key) => {
    if (key === "prepare") return (sql: string) => { most.sqlBytes = Math.max(most.sqlBytes, sql.length); return wrap(target.prepare(sql)); };
    if (key === "batch") return (list: D1PreparedStatement[]) => { queries++; most.statements = Math.max(most.statements, list.length); return target.batch(list.map((one) => real.get(one) ?? one)); };
    const found = Reflect.get(target, key);
    return typeof found === "function" ? found.bind(target) : found;
  } });
  return { using: { ...env, DB } as Env, most, queries: () => queries };
}
