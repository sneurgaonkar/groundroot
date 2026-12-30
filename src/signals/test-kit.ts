// Only for tests: a made-up website whose pages can change, and the real routes.
import { env } from "cloudflare:workers";
import { vi } from "vitest";
import type { AskModel } from "../ai/index.ts";
import type { Fetch } from "../brain/website.ts";
import { AppError } from "../core/errors.ts";
import type { Role } from "../core/http.ts";
import { user } from "../db/schema.ts";
import { addWorkspace, db, freshInstall, request } from "../ops/test-helpers.ts";
import { buildSignalsRoutes } from "./routes.ts";
import type { Tools } from "./watch.ts";

export const PAGE = "https://brindlecrew.example/pricing";
export const page = (...lines: string[]) => new Response(`<html><head><title>Brindlecrew pricing</title></head><body>${lines.map((line) => `<p>${line}</p>`).join("")}</body></html>`, { headers: { "content-type": "text/html" } });
export const OLD = ["Prices for clinics of every size", "One plan at $12 per person per month"];
export const NEW = ["Prices for clinics of every size", "One plan at $14 per person per month"];

export function website(first: Record<string, () => Response> = { [PAGE]: () => page(...OLD) }) {
  const pages = { ...first };
  const fetcher = vi.fn<Fetch>(async (url) => (pages[url] ?? (() => new Response("", { status: 404 })))());
  return { pages, fetcher, asked: () => fetcher.mock.calls.map(([url]) => url) };
}
export const aiOff: AskModel = async () => { throw new AppError("ai_off"); };
export const toolsOf = (site: { fetcher: Fetch }, more: Partial<Tools> = {}): Tools => ({ env, db, ask: aiOff, fetcher: site.fetcher, recipe: "Tell it.", ...more });

export async function seed(): Promise<void> {
  await freshInstall();
  await addWorkspace({ timeZone: "America/New_York" });
  await db.insert(user).values((["owner", "editor", "reader"] as const).map((role) => ({ id: `person-${role}`, name: { owner: "Maya Ortiz", editor: "Dev Kowalczyk", reader: "Priya Nair" }[role], email: `${role}@quillmere.example`, role })));
}
export async function send(method: string, path: string, body: object | undefined, site: { fetcher: Fetch }, role: Role | null = "editor", ask = aiOff, using: Env = env) {
  const response = await request(method, path, role, { ...(body && { body: JSON.stringify(body) }), headers: { "content-type": "application/json" } }, using, buildSignalsRoutes({ ask, fetcher: site.fetcher }));
  return { status: response.status, body: (await response.json()) as any };
}
