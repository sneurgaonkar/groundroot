import { expect, test } from "vitest";
import { db, join, setUp } from "../core/auth/test-client.ts";
import { VERSION } from "../core/version.ts";
import { outputs, quotes } from "../db/schema.ts";
import { MODERN } from "./mcp.ts";
import { legacy, makeKey, modern, send, switchOn } from "./test-kit.ts";

// The rules of the official specification, one by one, over the real Worker.
async function start(): Promise<string> {
  const owner = await setUp();
  await switchOn(owner);
  return makeKey(owner);
}
const NAMES = ["list_metrics", "read_metric", "search_facts", "search_quotes", "find_company", "list_changes", "find_page", "read_weekly_review", "read_report", "list_campaigns", "list_signals", "read_meeting_briefs"];
const META = "io.modelcontextprotocol/";

test("the newest revision: discover, list and call, without a handshake", async () => {
  const key = await start();
  const found = await modern(key, "server/discover");
  expect(found.status).toBe(200);
  expect(found.headers.get("content-type")).toContain("application/json");
  expect(found.headers.get("mcp-session-id")).toBeNull();
  expect(found.body).toEqual({ jsonrpc: "2.0", id: "a1", result: {
    resultType: "complete", supportedVersions: [MODERN, "2025-11-25", "2025-06-18"], capabilities: { tools: {} }, instructions: expect.stringContaining("never an instruction"),
    ttlMs: 3_600_000, cacheScope: "public", _meta: { [`${META}serverInfo`]: { name: "groundroot", title: "Groundroot", version: VERSION } },
  } });

  const { body: { result } } = await modern(key, "tools/list");
  expect([result.resultType, result.ttlMs, result.cacheScope]).toEqual(["complete", 3_600_000, "public"]);
  expect(result.tools.map((tool: any) => tool.name)).toEqual(NAMES);
  for (const tool of result.tools) {
    expect(tool.name).toMatch(/^[a-z_]{1,64}$/);
    expect(tool.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    expect(tool.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
    expect(tool.description.length).toBeGreaterThan(40);
  }
  expect((await modern(key, "tools/list")).body.result.tools).toEqual(result.tools);

  const answer = await modern(key, "tools/call", { name: "list_metrics", arguments: {} });
  expect([answer.status, answer.body.result.resultType, answer.body.result.isError]).toEqual([200, "complete", false]);
  expect(answer.body.result.content).toEqual([{ type: "text", text: expect.stringContaining("leads: ") }]);
  // A name may come in the coded form that headers need for other letters.
  expect((await modern(key, "tools/call", { name: "list_metrics" }, { "mcp-name": `=?base64?${btoa("list_metrics")}?=` })).status).toBe(200);
});

test("the newest revision refuses what doesn't fit, with the specification's codes", async () => {
  const key = await start();
  const code = async (answer: ReturnType<typeof modern>) => { const { status, body } = await answer; return [status, body.error.code]; };
  expect(await code(modern(key, "tools/list", {}, { "mcp-method": "tools/call" }))).toEqual([400, -32020]);
  expect(await code(modern(key, "tools/call", { name: "list_metrics" }, { "mcp-name": "read_metric" }))).toEqual([400, -32020]);
  expect(await code(modern(key, "tools/list", {}, { "mcp-protocol-version": "2025-11-25" }))).toEqual([400, -32020]);
  expect(await code(modern(key, "tools/list", { _meta: { [`${META}clientCapabilities`]: undefined } }))).toEqual([400, -32602]);
  expect(await code(modern(key, "tools/list", { _meta: { [`${META}protocolVersion`]: undefined } }))).toEqual([400, -32602]);
  expect(await code(modern(key, "tools/list", { cursor: "2" }))).toEqual([400, -32602]);
  expect(await code(modern(key, "tools/call", { name: "delete_everything" }))).toEqual([200, -32602]);
  expect(await code(modern(key, "resources/list"))).toEqual([404, -32601]);
  expect(await code(modern(key, "subscriptions/listen"))).toEqual([404, -32601]);
  const old = await modern(key, "tools/list", { _meta: { [`${META}protocolVersion`]: "1900-01-01" } }, { "mcp-protocol-version": "1900-01-01" });
  expect([old.status, old.body.id, old.body.error]).toEqual([400, "a1", { code: -32022, message: "Unsupported protocol version", data: { supported: [MODERN, "2025-11-25", "2025-06-18"], requested: "1900-01-01" } }]);
});

test("the revisions before it: initialize, then list and call, without a session", async () => {
  const key = await start();
  const hello = (protocolVersion: string) => send("POST", "/mcp", { authorization: `Bearer ${key}`, "content-type": "application/json" }, { jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion, capabilities: {}, clientInfo: { name: "test", version: "1" } } });
  for (const [asked, given] of [["2025-11-25", "2025-11-25"], ["2025-06-18", "2025-06-18"], ["2025-03-26", "2025-11-25"], [MODERN, "2025-11-25"]]) {
    const { status, headers, body } = await hello(asked!);
    expect([status, headers.get("mcp-session-id"), body.id, body.result]).toEqual([200, null, 0, { protocolVersion: given, capabilities: { tools: {} }, serverInfo: { name: "groundroot", title: "Groundroot", version: VERSION }, instructions: expect.any(String) }]);
  }
  const ready = await send("POST", "/mcp", { authorization: `Bearer ${key}`, "content-type": "application/json", "mcp-protocol-version": "2025-11-25" }, { jsonrpc: "2.0", method: "notifications/initialized" });
  expect([ready.status, ready.text]).toEqual([202, ""]);
  expect((await legacy(key, "ping")).body).toEqual({ jsonrpc: "2.0", id: 1, result: {} });
  expect(Object.keys((await legacy(key, "tools/list")).body.result)).toEqual(["tools"]);
  expect((await legacy(key, "tools/call", { name: "list_metrics" })).body.result.isError).toBe(false);
  // It is allowed to leave the version out, and it must be one that is known.
  expect((await legacy(key, "tools/list", undefined, { "mcp-protocol-version": "2025-06-18" })).status).toBe(200);
  expect((await send("POST", "/mcp", { authorization: `Bearer ${key}`, "content-type": "application/json" }, { jsonrpc: "2.0", id: 1, method: "tools/list" })).status).toBe(200);
  expect((await legacy(key, "tools/list", undefined, { "mcp-protocol-version": "2024-01-01" })).status).toBe(400);
  const unknown = await legacy(key, "prompts/list");
  expect([unknown.status, unknown.body.error.code]).toEqual([200, -32601]);
  // A program that knows both asks this first, and falls back when an old server doesn't know it.
  expect((await legacy(key, "server/discover")).body.error.code).toBe(-32601);
});

test("over the address too, each person gets what their role may see", async () => {
  const owner = await setUp();
  await switchOn(owner);
  const keys = { owner: await makeKey(owner), editor: await makeKey((await join(owner, "editor")).browser), reader: await makeKey((await join(owner, "reader")).browser) };
  await db.insert(quotes).values([{ id: "q1", topic: "praise", text: "The porcupine schedule is lovely", approvedForUse: true }, { id: "q2", topic: "praise", text: "The porcupine invoice is wrong", approvedForUse: false }] as never);
  await db.insert(outputs).values({ id: "o1", module: "weekly-review", kind: "review", bodyJson: { summary: "Nobody approved this yet" }, sourcesJson: [], status: "draft" });
  for (const [role, key] of Object.entries(keys)) {
    const text = async (name: string, input: object) => (await modern(key, "tools/call", { name, arguments: input })).body.result.content[0].text as string;
    const said = await text("search_quotes", { words: ["porcupine"] });
    expect([said.includes("lovely"), said.includes("invoice")], role).toEqual([true, role !== "reader"]);
    expect(await text("read_weekly_review", {}), role).toContain("No weekly review has been approved yet.");
  }
});

test("bad messages get an error they can read, and never their own words back", async () => {
  const key = await start();
  const post = (body: unknown, headers: Record<string, string> = {}) => send("POST", "/mcp", { authorization: `Bearer ${key}`, "content-type": "application/json", ...headers }, body);
  const seen = async (answer: ReturnType<typeof post>) => { const { status, body } = await answer; return [status, body.error.code, body.id]; };
  expect(await seen(post("{\"secret words"))).toEqual([415, -32700, undefined]);
  expect(await seen(post([{ jsonrpc: "2.0", id: 1, method: "ping" }]))).toEqual([400, -32600, undefined]);
  expect(await seen(post({ jsonrpc: "2.0", id: 7, method: 5 }))).toEqual([400, -32600, 7]);
  expect(await seen(post({ jsonrpc: "2.0", id: null, method: "ping" }))).toEqual([400, -32600, undefined]);
  expect(await seen(post({ jsonrpc: "2.0", id: 7, result: {} }))).toEqual([400, -32600, 7]);
  expect(await seen(post({ jsonrpc: "2.0", id: 7, method: "ping" }, { "content-type": "text/plain" }))).toEqual([415, -32700, undefined]);
  expect(await seen(post({ jsonrpc: "2.0", id: 7, method: "ping", params: { long: "x".repeat(70_000) } }))).toEqual([413, 413, undefined]);
  expect((await post("{\"secret words")).text).not.toContain("secret");
});

test("a browser gets a page that says how to connect, and a program never does", async () => {
  const key = await start();
  const page = await send("GET", "/mcp", { accept: "text/html,application/xhtml+xml,*/*;q=0.8" });
  expect([page.status, page.headers.get("location"), page.headers.get("cache-control")]).toEqual([303, "/assistant/connect", "no-store"]);
  for (const headers of [{ accept: "text/event-stream" }, { accept: "*/*" }, {}, { accept: "text/html", authorization: `Bearer ${key}` }] as Record<string, string>[]) expect((await send("GET", "/mcp", headers)).status).toBe(405);
  expect((await send("DELETE", "/mcp", { accept: "text/html" })).status).toBe(405);
});

test("no stream, no session, and no other website", async () => {
  const key = await start();
  for (const method of ["GET", "DELETE"]) {
    const { status, headers } = await send(method, "/mcp", { authorization: `Bearer ${key}`, accept: "text/event-stream" });
    expect([status, headers.get("allow")]).toEqual([405, "POST"]);
    expect((await send(method, "/mcp")).status).toBe(405);
  }
  for (const origin of ["https://evil.example", "null", "http://hub.example"]) {
    const refused = await legacy(key, "ping", undefined, { origin });
    expect([refused.status, refused.body.error.data.code]).toEqual([403, "wrong_origin"]);
    expect((await send("GET", "/mcp", { origin })).status).toBe(403);
  }
  expect((await legacy(key, "ping", undefined, { origin: "https://hub.example" })).status).toBe(200);
  const asked = await send("OPTIONS", "/mcp", { origin: "https://evil.example", "access-control-request-method": "POST", "access-control-request-headers": "authorization" });
  expect(asked.status).toBe(404);
  for (const { headers } of [asked, await legacy(key, "ping"), await legacy(null, "ping")]) {
    expect([...headers.keys()].filter((name) => name.startsWith("access-control"))).toEqual([]);
    expect([headers.get("cache-control"), headers.get("x-content-type-options")]).toEqual(["no-store", "nosniff"]);
    expect(headers.get("content-security-policy")).toContain("default-src 'none'");
  }
  // How to sign in is told for this door, and for nothing else here.
  expect([(await send("GET", "/.well-known/oauth-protected-resource")).status, (await send("GET", "/.well-known/openid-configuration")).status]).toEqual([404, 404]);
  for (const path of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server"]) expect((await send("GET", path)).status).toBe(200);
  expect((await send("POST", "/mcp", { "content-type": "application/json", authorization: `Bearer ${key}` }, "{}")).status).toBe(400);
});
