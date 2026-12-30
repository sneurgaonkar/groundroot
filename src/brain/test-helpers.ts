// For tests only: a workspace with three people, and the real routes.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { API, type Api } from "../core/contract.ts";
import { buildApp, type Role } from "../core/http.ts";
import { openDb } from "../db/index.ts";
import { facts, user, workspace } from "../db/schema.ts";
import { buildBrainRoutes } from "./routes.ts";

export const ORIGIN = "https://hub.example";
export const db = openDb(env);
export const all = async <T = Record<string, any>>(sql: string) => (await env.DB.prepare(sql).all<T>()).results;
export const audit = async () => (await all("select action, actor_id, target_id from audit_events order by happened_at, rowid")).map((row) => `${row.action} ${row.actor_id}`);
export const NAMES = { owner: "Maya Ortiz", editor: "Dev Kowalczyk", reader: "Priya Nair" };

export async function seedPeople(): Promise<void> {
  await db.batch([
    db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software" }),
    ...(["owner", "editor", "reader"] as const).map((role) => db.insert(user).values({ id: role, name: NAMES[role], email: `${role}@harborlane.example`, role })),
  ]);
}
export const approved = (key: string, statement: string, more: Partial<typeof facts.$inferInsert> = {}) =>
  db.insert(facts).values({ id: `id-${key}`, key, type: key.split(".")[0] as "price", statement, status: "approved", approvedBy: "owner", approvedAt: new Date(0), reviewBy: "2099-01-01", ...more });

type Key = "saveFact" | "approveFact" | "retireFact" | "confirmFact" | "acceptChange" | "rejectChange" | "shareCalculator" | "factHistory" | "answerDecision" | "document" | "saveDocument" | "exportBrain" | "previewImport" | "importBrain" | "suggestFacts";
export const BRAIN_KEYS: Key[] = ["saveFact", "approveFact", "retireFact", "confirmFact", "acceptChange", "rejectChange", "shareCalculator", "factHistory", "answerDecision", "document", "saveDocument", "exportBrain", "previewImport", "importBrain", "suggestFacts"];
const nothing: Parameters<typeof buildBrainRoutes>[0] = { ask: () => { throw new Error("no AI here"); }, fetcher: () => { throw new Error("no network here"); } };

/** `as` is a role, which is also the person's id. */
export async function call(key: Key, input: { as?: Role | null; id?: string; body?: unknown; raw?: BodyInit; query?: string } = {}, parts = nothing) {
  const { as = "owner", id = "none", body, raw, query = "" } = input;
  const { method, path } = API[key] as Api[Key];
  const app = buildApp(buildBrainRoutes(parts), { getActor: async () => as && { id: as, name: NAMES[as], email: `${as}@harborlane.example`, role: as, sessionId: "s1", twoStep: true } });
  const ctx = createExecutionContext();
  const response = await app.fetch(new Request(ORIGIN + path.replace(/:\w+/, encodeURIComponent(id)) + query, {
    method, headers: { origin: ORIGIN, "content-type": raw ? "application/octet-stream" : "application/json" }, ...(method !== "GET" && { body: raw ?? JSON.stringify(body ?? {}) }),
  }), env, ctx);
  const isFile = response.headers.get("content-type") === "application/zip";
  const answer = isFile ? new Uint8Array(await response.arrayBuffer()) : (await response.json()) as any;
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: answer, code: (isFile ? "ok" : answer.error?.code ?? "ok") as string };
}
export const FACT: { [key: string]: unknown; key: string; type: "price"; statement: string; value: { cents: number }; ownerId: string | null; reviewBy: null; basedOn: string | null; seen: string | null; approve: boolean } = { key: "price.standard", type: "price", statement: "The Standard plan is $9 per person per month.", value: { cents: 900 }, ownerId: null, reviewBy: null, basedOn: null, seen: null, approve: false };
