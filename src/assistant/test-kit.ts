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

// --- A program that signs in, with made-up addresses ---

export const PROGRAM = "https://assistant.example/oauth/client.json";
export const BACK = "https://assistant.example/callback";
export const RESOURCE = `${ORIGIN}/mcp`;
/** The pair from RFC 7636, appendix B. */
export const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
export const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

export const description = (more: object = {}, clientId = PROGRAM) => ({ client_id: clientId, client_name: "Helper", redirect_uris: [BACK], token_endpoint_auth_method: "none", ...more });
/** Answers as the program's own website. What was asked of it is in `calls`. */
export function website(answer: (url: string, init: RequestInit) => Response | Promise<Response> = (url) => Response.json(description({}, url))) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = async (url: unknown, init: RequestInit = {}) => { calls.push({ url: String(url), init }); return answer(String(url), init); };
  return { calls, fetcher };
}

export const asks = (more: Record<string, string | undefined> = {}) => {
  const fields = { response_type: "code", client_id: PROGRAM, redirect_uri: BACK, code_challenge: CHALLENGE, code_challenge_method: "S256", state: "s-1", scope: "read", resource: RESOURCE, ...more };
  return new URLSearchParams(Object.entries(fields).filter((one): one is [string, string] => one[1] !== undefined)).toString();
};
export const look = (browser: Browser, more: Record<string, string | undefined> = {}) => click(browser, "POST", "/api/assistant/request", { asked: asks(more) });
export const allow = (browser: Browser, more: Record<string, string | undefined> = {}, answer: object = { allow: true }) => click(browser, "POST", "/api/assistant/allow", { asked: asks(more), ...answer });
/** Presses Allow and answers with the code that the program gets. */
export async function codeOf(browser: Browser, more: Record<string, string | undefined> = {}): Promise<string> {
  const answer = await allow(browser, more);
  if (answer.status !== 200) throw new Error(`allow: ${answer.code}`);
  return new URL(answer.body.to).searchParams.get("code")!;
}
export const form = (path: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
  send("POST", path, { "content-type": "application/x-www-form-urlencoded", ...headers }, new URLSearchParams(fields).toString());
export const trade = (code: string, more: Record<string, string> = {}) =>
  form("/api/assistant/token", { grant_type: "authorization_code", client_id: PROGRAM, redirect_uri: BACK, code_verifier: VERIFIER, resource: RESOURCE, code, ...more });
export const renew = (refresh: string, more: Record<string, string> = {}) =>
  form("/api/assistant/token", { grant_type: "refresh_token", client_id: PROGRAM, refresh_token: refresh, ...more });
export async function connect(browser: Browser): Promise<{ access: string; refresh: string }> {
  const { status, text, body } = await trade(await codeOf(browser));
  if (status !== 200) throw new Error(`trade: ${text}`);
  return { access: body.access_token, refresh: body.refresh_token };
}
