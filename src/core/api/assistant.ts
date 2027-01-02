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

/** An assistant that someone signed in to, instead of copying a key. */
export const connectedView = z.object({
  id: z.string(),
  /** Where the program lives, such as claude.ai. We checked this. */
  host: z.string(),
  /** What it calls itself. We didn't. */
  name: z.string(),
  since: instant, lastUsedAt: instant.nullable(),
});

/** The page where someone lets a program in. Programs are told this address. */
export const ALLOW_PATH = "/assistant/allow";
/** The page that a person gets who opens the address for assistants in a browser. Anyone can. */
export const CONNECT_PATH = "/assistant/connect";
/** What the program put behind that address, exactly as it came. The server reads it, and reads it again at the click. */
const asked = z.string().min(1).max(8_000);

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
    connected: z.array(connectedView),
    othersConnected: z.array(connectedView.extend({ person: z.string() })),
  }) },
  switchAssistant: { method: "PATCH", path: "/api/assistant", access: ["owner"], body: z.object({ on: z.boolean() }), returns: ok },
  /** The only answer that ever holds the whole key. */
  makeKey: { method: "POST", path: "/api/assistant/keys", access: EVERYONE, body: z.object({
    label: z.string().trim().min(1, "Give it a name, such as Claude on my laptop.").max(60, "Use 60 characters or fewer."),
    days: z.number().int().min(1).max(MOST_DAYS, "A key can work for one year at most."),
    password: z.string().min(1, "Type your password.").max(128),
  }), returns: z.object({ key: z.string(), expiresAt: instant }) },
  endKey: { method: "DELETE", path: "/api/assistant/keys/:id", access: EVERYONE, returns: ok },
  /** Who asks to be let in, for the page that asks the person. Gives nothing. */
  lookAtProgram: { method: "POST", path: "/api/assistant/request", access: EVERYONE, body: z.object({ asked }), returns: z.object({
    host: z.string(), name: z.string(),
    /** Where the person goes next, with the answer. */
    back: z.string(),
    /** That is a program on their own computer, and any program there could say so. */
    onThisComputer: z.boolean(),
    /** One of the assistants in our guide. */
    known: z.boolean(),
    /** They signed in a while ago, so this could be someone else at their screen. */
    passwordNeeded: z.boolean(),
  }) },
  /** The button. Yes or no, the person goes back to the program. */
  answerProgram: { method: "POST", path: "/api/assistant/allow", access: EVERYONE, body: z.object({ asked, allow: z.boolean(), password: z.string().max(128).optional() }), returns: z.object({ to: z.string() }) },
  endConnected: { method: "DELETE", path: "/api/assistant/connected/:id", access: EVERYONE, returns: ok },
  /** For programs: a code for access, or a renewal. Both prove themselves, so it is open to all. See src/assistant/sign-in.ts. */
  giveAccess: { method: "POST", path: "/api/assistant/token", access: "public", body: z.object({
    grant_type: z.string().max(100), client_id: z.string().max(2_000).optional(), resource: z.string().max(2_000).optional(),
    code: z.string().max(200).optional(), redirect_uri: z.string().max(2_000).optional(), code_verifier: z.string().max(200).optional(),
    refresh_token: z.string().max(200).optional(),
  }), returns: z.object({ access_token: z.string(), token_type: z.literal("Bearer"), expires_in: z.number(), refresh_token: z.string(), scope: z.string() }) },
  /** For programs: the person disconnected it there. */
  giveBack: { method: "POST", path: "/api/assistant/revoke", access: "public", body: z.object({ token: z.string().min(1).max(200) }), returns: z.object({}) },
  /** For programs with a personal key, not for the screens. See src/assistant/mcp.ts. */
  mcp: { method: "POST", path: MCP_PATH, access: EVERYONE, body: mcpMessage, returns: z.unknown() },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const assistantActions: Record<string, [done: string, tried: string]> = {
  "key.create": ["Made a key for an AI assistant", "make a key for an AI assistant"],
  "key.end": ["Ended a key for an AI assistant", "end a key for an AI assistant"],
  "assistant.allow": ["Connected an AI assistant", "connect an AI assistant"],
  "assistant.end": ["Disconnected an AI assistant", "disconnect an AI assistant"],
  "assistant.reused": ["An AI assistant was disconnected, because its renewal code was used twice", "use an assistant's renewal code twice"],
  "assistant.switch": ["Turned AI assistants on or off", "turn AI assistants on or off"],
};
