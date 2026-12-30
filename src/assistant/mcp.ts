// The Model Context Protocol over HTTP, by hand: one address, one JSON answer
// per message, no session and no stream. From the official specification at
// modelcontextprotocol.io, revision 2026-07-28, where each request names its
// revision. Programs that still open with "initialize" get the two before it.
import type { z } from "zod";
import type { mcpMessage } from "../core/api/assistant.ts";
import type { ShownError } from "../core/http.ts";
import { VERSION } from "../core/version.ts";

export const MODERN = "2026-07-28";
/** Newest first. Older ones allow several messages at once, which this address doesn't. */
export const LEGACY = ["2025-11-25", "2025-06-18"] as const;
const SUPPORTED = [MODERN, ...LEGACY];

/** From the specification and from JSON-RPC. Our own errors use their HTTP status, which is outside the numbers they reserve. */
export const CODE = { parse: -32700, invalid: -32600, noMethod: -32601, params: -32602, internal: -32603, header: -32020, version: -32022 } as const;

export type McpMessage = z.output<typeof mcpMessage>;
export type ToolView = { name: string; title: string; description: string; inputSchema: object; annotations: Record<string, boolean> };
export type ToolAnswer = { text: string; isError: boolean };
export type McpServer = {
  instructions: string;
  tools: readonly ToolView[];
  /** Null if there is no such tool. */
  call(name: string, input: unknown): Promise<ToolAnswer | null>;
};
/** `body` is null when the message wants no answer. */
export type McpReply = { status: number; body: unknown };

const SERVER = { name: "groundroot", title: "Groundroot", version: VERSION };
const META = "io.modelcontextprotocol/";
/** The tools change only with an update, so an assistant needn't ask again for an hour. They are the same for everyone. */
const KEEP = { ttlMs: 3_600_000, cacheScope: "public" };

const failed = (id: McpMessage["id"], status: number, code: number, message: string, data?: unknown): McpReply =>
  ({ status, body: { jsonrpc: "2.0", ...(id !== undefined && { id }), error: { code, message, ...(data !== undefined && { data }) } } });

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Headers can't hold every letter, so a program may send a name as =?base64?...?= */
function plainHeader(value: string | null): string | null {
  const coded = value && /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(value)?.[1];
  if (coded === null || coded === undefined || coded === "") return value;
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(coded), (char) => char.charCodeAt(0)));
  } catch {
    return value; // it won't match the body, which is the right answer
  }
}

export async function answerMessage({ id, method, params = {} }: McpMessage, headers: Headers, server: McpServer): Promise<McpReply> {
  const meta = isObject(params._meta) ? params._meta : {};
  const named = meta[`${META}protocolVersion`];
  const inHeader = headers.get("mcp-protocol-version");
  const version = method === "initialize" ? undefined : named ?? inHeader ?? undefined;
  const mismatch = (what: string) => failed(id, 400, CODE.header, `${what} doesn't match the message.`);

  if (version !== undefined && !SUPPORTED.some((known) => known === version)) return failed(id, 400, CODE.version, "Unsupported protocol version", { supported: SUPPORTED, requested: String(version).slice(0, 40) });
  const modern = version === MODERN;
  if (modern) {
    if (inHeader !== MODERN) return mismatch("The MCP-Protocol-Version header");
    if (headers.get("mcp-method") !== method) return mismatch("The Mcp-Method header");
    if (method === "tools/call" && plainHeader(headers.get("mcp-name")) !== params.name) return mismatch("The Mcp-Name header");
    if (id !== undefined && (named === undefined || !isObject(meta[`${META}clientCapabilities`]))) return failed(id, 400, CODE.params, `Every request needs ${META}protocolVersion and ${META}clientCapabilities in params._meta.`);
  } else if (named !== undefined && inHeader !== null && named !== inHeader) return mismatch("The MCP-Protocol-Version header");
  if (id === undefined) return { status: 202, body: null };

  const done = (result: object, keep?: typeof KEEP): McpReply =>
    ({ status: 200, body: { jsonrpc: "2.0", id, result: modern ? { resultType: "complete", ...result, ...keep, _meta: { [`${META}serverInfo`]: SERVER } } : result } });
  const about = { capabilities: { tools: {} }, instructions: server.instructions };

  switch (modern || method !== "server/discover" ? method : null) {
    case "initialize": {
      const asked = LEGACY.find((known) => known === params.protocolVersion) ?? LEGACY[0];
      return done({ protocolVersion: asked, serverInfo: SERVER, ...about });
    }
    case "server/discover": return done({ supportedVersions: SUPPORTED, ...about }, KEEP);
    case "ping": return done({});
    case "tools/list":
      // All of them fit on one page, so nobody can hold a place to go on from.
      if (params.cursor !== undefined) return failed(id, modern ? 400 : 200, CODE.params, "There is only one page of tools.");
      return done({ tools: server.tools }, KEEP);
    case "tools/call": {
      if (typeof params.name !== "string") return failed(id, modern ? 400 : 200, CODE.params, "Name a tool.");
      const answer = await server.call(params.name, params.arguments ?? {});
      if (!answer) return failed(id, 200, CODE.params, `There is no such tool. The tools here are ${server.tools.map((tool) => tool.name).join(", ")}.`);
      return done({ content: [{ type: "text", text: answer.text }], isError: answer.isError });
    }
    default: return failed(id, modern ? 404 : 200, CODE.noMethod, "This server doesn't offer that. It has tools only.");
  }
}

/** What to do next, for errors whose usual words are about a page in a browser. */
const NEXT: Record<string, string> = {
  two_step_needed: "Open Groundroot in your browser and set it up there. Then ask your assistant again.",
  not_json: "Send one JSON-RPC 2.0 message as application/json.",
  bad_input: "Send one JSON-RPC 2.0 message, not a list.",
};
/** Refusals and failures from before a message is answered, in the form that assistants read. */
export function mcpError({ status, code, what, next, ref }: ShownError, sent: unknown): unknown {
  const id = isObject(sent) && (typeof sent.id === "string" || Number.isInteger(sent.id)) ? sent.id : undefined;
  const number = code === "not_json" ? CODE.parse : code === "bad_input" ? CODE.invalid : status >= 500 ? CODE.internal : status;
  const message = `${what} ${NEXT[code] ?? next}${status >= 500 ? ` Reference code: ${ref}` : ""}`;
  return { jsonrpc: "2.0", ...(id !== undefined && { id }), error: { code: number, message, data: { code, ref } } };
}
