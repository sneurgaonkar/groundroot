// Personal keys, and the read-only address for someone's own AI assistant. Part of the agreement in ../contract.ts.
import { z } from "zod";

const instant = z.iso.datetime();
const EVERYONE = ["owner", "editor", "reader"] as const;
const ok = z.object({ ok: z.literal(true) });

/** Where assistants connect, under this Groundroot's own address. */
export const MCP_PATH = "/mcp";
/** How long a key may live, in days. The first is what the form proposes. */
export const KEY_DAYS = [90, 30, 365] as const;
const MOST_DAYS = 365;

export const keyView = z.object({
  id: z.string(), label: z.string(), lastFour: z.string(),
  createdAt: instant, expiresAt: instant, lastUsedAt: instant.nullable(),
  /** Its last day has passed. */
  over: z.boolean(),
});

/** One JSON-RPC 2.0 message, as the Model Context Protocol sends them. A message without an id wants no answer. */
export const mcpMessage = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string().max(200), z.number().int()]).optional(),
  method: z.string().min(1).max(100),
  params: z.record(z.string(), z.unknown()).optional(),
});

export const assistantApi = {
  assistant: { method: "GET", path: "/api/assistant", access: EVERYONE, returns: z.object({
    /** An owner's yes for the whole workspace. Off until then. */
    on: z.boolean(),
    keys: z.array(keyView),
    /** Everyone else's. Only owners get any. */
    others: z.array(keyView.extend({ person: z.string() })),
  }) },
  switchAssistant: { method: "PATCH", path: "/api/assistant", access: ["owner"], body: z.object({ on: z.boolean() }), returns: ok },
  /** The only answer that ever holds the whole key. */
  makeKey: { method: "POST", path: "/api/assistant/keys", access: EVERYONE, body: z.object({
    label: z.string().trim().min(1, "Give it a name, such as Claude on my laptop.").max(60, "Use 60 characters or fewer."),
    days: z.number().int().min(1).max(MOST_DAYS, "A key can work for one year at most."),
    password: z.string().min(1, "Type your password.").max(128),
  }), returns: z.object({ key: z.string(), expiresAt: instant }) },
  endKey: { method: "DELETE", path: "/api/assistant/keys/:id", access: EVERYONE, returns: ok },
  /** For programs with a personal key, not for the screens. See src/assistant/mcp.ts. */
  mcp: { method: "POST", path: MCP_PATH, access: EVERYONE, body: mcpMessage, returns: z.unknown() },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const assistantActions: Record<string, [done: string, tried: string]> = {
  "key.create": ["Made a key for an AI assistant", "make a key for an AI assistant"],
  "key.end": ["Ended a key for an AI assistant", "end a key for an AI assistant"],
  "assistant.switch": ["Turned AI assistants on or off", "turn AI assistants on or off"],
};
