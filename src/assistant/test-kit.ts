// For tests only: talks to the real Worker, as a browser with a cookie and as an assistant with a key.
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { PASSWORD, type Browser } from "../core/auth/test-client.ts";
import worker from "../worker.ts";
import { MODERN } from "./mcp.ts";

const ORIGIN = "https://hub.example";

export async function send(method: string, path: string, headers: Record<string, string> = {}, body?: unknown, using: Env = env) {
  const ctx = createExecutionContext();
  const request = new Request(ORIGIN + path, { method, headers: { "cf-connecting-ip": "192.0.2.1", ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  const response = await worker.fetch(request as never, using, ctx);
  const text = await response.text();
  await waitOnExecutionContext(ctx);
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not every answer is JSON, and `text` holds it */ }
  return { status: response.status, headers: response.headers, text, body: json, code: (json?.error?.code ?? "ok") as string };
}

/** A click on the page. */
export const click = (browser: Browser, method: string, path: string, body?: unknown) =>
  send(method, path, { origin: ORIGIN, cookie: browser.cookie, ...(method !== "GET" && { "content-type": "application/json" }) }, method === "GET" ? undefined : body ?? {});

export const switchOn = (owner: Browser) => click(owner, "PATCH", "/api/assistant", { on: true });
export async function makeKey(browser: Browser, more: object = {}): Promise<string> {
  const answer = await click(browser, "POST", "/api/assistant/keys", { label: "My laptop", days: 90, password: PASSWORD, ...more });
  if (answer.status !== 200) throw new Error(`key: ${answer.code}`);
  return answer.body.key as string;
}

const JSON_BOTH = { "content-type": "application/json", accept: "application/json, text/event-stream" };
/** As a program from before 2026-07-28 sends it. */
export const legacy = (key: string | null, method: string, params?: object, headers: Record<string, string> = {}) =>
  send("POST", "/mcp", { ...JSON_BOTH, ...(key && { authorization: `Bearer ${key}` }), "mcp-protocol-version": "2025-11-25", ...headers }, { jsonrpc: "2.0", id: 1, method, ...(params && { params }) });
/** As a program of the newest revision sends it. */
export const modern = (key: string, method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  send("POST", "/mcp", { ...JSON_BOTH, authorization: `Bearer ${key}`, "mcp-protocol-version": MODERN, "mcp-method": method, ...(typeof params.name === "string" && { "mcp-name": params.name }), ...headers },
    { jsonrpc: "2.0", id: "a1", method, params: { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientCapabilities": {}, ...(params._meta as object) } } });
/** Does this key still open anything? */
export const tryKey = async (key: string) => { const { status, body } = await legacy(key, "ping"); return status === 200 ? "ok" : (body.error.data.code as string); };
