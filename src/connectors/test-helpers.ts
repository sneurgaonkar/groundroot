// Stand-ins for the tools, so that no test ever reaches the outside.
import { env } from "cloudflare:workers";
import { vi } from "vitest";
import { newId } from "../core/ids.ts";
import { openDb } from "../db/index.ts";
import { workspace } from "../db/schema.ts";
import { savePlatformKey } from "./index.ts";
import { routeInDatabase, sealSettings } from "./settings.ts";
import type { ConnectionSettings, RouteName, SourceRow, ToolKind } from "./types.ts";

export const db = openDb(env);
export const context = { env, db };
export const PLATFORM_KEY = "ck_cloud_testproject.made-up-secret-0001";
export const PLATFORM_URL = "https://api.corsair.cloud/envtest/api/corsair";
export const TENANT = "0123456789abcdef0123456789abcdef";

export type Sent = { method: string; url: URL; path: string; headers: Headers; body: any; init: RequestInit };
export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response => Response.json(body, { status, headers });

/** Answers every request that tries to leave. Returns the list of what was sent. */
export function answerWith(handler: (sent: Sent) => Response | Promise<Response>): Sent[] {
  const all: Sent[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init = {}) => {
    const url = new URL(String(input));
    const sent = { method: init.method ?? "GET", url, path: url.pathname, headers: new Headers(init.headers), body: init.body ? JSON.parse(String(init.body)) : undefined, init };
    all.push(sent);
    return handler(sent);
  });
  return all;
}

export const timeOut = (): never => {
  throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
};
export const missing = () => json({ error: { type: "not_found", code: "resource_missing", message: "none", retryable: false } }, 404);

export async function addWorkspace(values: Partial<typeof workspace.$inferInsert> = {}): Promise<void> {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane", timeZone: "America/New_York", ...values }).onConflictDoNothing();
}

/** A source as the database would hold it. */
export async function source(kind: ToolKind, route: RouteName, settings: ConnectionSettings, id = newId()): Promise<SourceRow> {
  const now = new Date();
  return { id, kind, route: routeInDatabase(route), label: "Test", status: "connected", secretEncrypted: await sealSettings(env, id, settings), allowedActions: [], lastOkAt: null, createdAt: now, updatedAt: now };
}

/** The platform with its key saved, as if a tool was set up before. Tool calls go to `tool`. */
export async function onPlatform(tool: (operation: string, args: any, sent: Sent) => Response | Promise<Response>, connection: "connected" | "expired" | "none" = "connected"): Promise<Sent[]> {
  const sent = answerWith((request) => {
    if (request.url.href.startsWith(`${PLATFORM_URL}/`)) {
      const [, tenant, plugin, , operation] = request.path.slice(new URL(PLATFORM_URL).pathname.length).split("/");
      return tenant === TENANT && plugin ? tool(operation!, request.body.args, request) : json({ error: "unknown_tenant" }, 404);
    }
    if (request.path.endsWith("/instances/groundroot")) return json({ instance_key: "groundroot", writable: true, url: PLATFORM_URL });
    if (request.path.endsWith("/connections")) {
      const data = connection === "none" ? [] : ["hubspot", "googleanalytics", "googlesearchconsole", "slack"].map((integration) => ({ integration, tenant: TENANT, status: connection }));
      return json({ object: "list", data, has_more: false, next_cursor: null });
    }
    if (request.method === "DELETE") return missing();
    throw new Error(`No stand-in for ${request.method} ${request.path}`);
  });
  await savePlatformKey(context, PLATFORM_KEY);
  sent.length = 0;
  return sent;
}
