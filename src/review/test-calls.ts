// Only for tests: calls a review route as one person, the way a browser does.
import { postNote } from "../connectors/index.ts";
import type { Role } from "../core/http.ts";
import { request } from "../ops/test-helpers.ts";
import { buildReviewRoutes } from "./routes.ts";
import { noted } from "./test-kit.ts";

export async function makeCall(role: Role | null, api: { method: string; path: string }, params: Record<string, string> = {}, body?: unknown, post: typeof postNote = postNote, using: Env = noted().env) {
  const path = api.path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(params[name] ?? "x"));
  const init: RequestInit = body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } };
  const response = await request(api.method, path, role, init, using, buildReviewRoutes(post));
  return { status: response.status, body: (await response.json()) as any };
}
