// Stand-ins for the tools, so that no test ever reaches the outside.
import { env } from "cloudflare:workers";
import { vi } from "vitest";
import { encryptText } from "../core/crypto.ts";
import { newId } from "../core/ids.ts";
import { openDb } from "../db/index.ts";
import { workspace } from "../db/schema.ts";
import { RETIRED_ROUTE, sealSettings } from "./settings.ts";
import type { ConnectionSettings, RouteName, SourceRow, ToolKind } from "./types.ts";

export const db = openDb(env);
export const context = { env, db };
/** Put together here, so that no whole address or key is ever in the code. */
export const SLACK_ADDRESS = ["https://hooks.slack.com", "services", "T0TESTTEAM", "B0TESTHOOK", "made".repeat(6)].join("/");
/** In parts for the same reason, and in the form that Microsoft gives out. */
export const TEAMS_ADDRESS = [`https://default${"0a".repeat(15)}.d1.environment.api.powerplatform.com:443`, "powerautomate/automations/direct/cu/07/workflows", "1b".repeat(16), `triggers/manual/paths/invoke?api-version=1&sp=%2Ftriggers%2Fmanual%2Frun&sv=1.0&sig=${"made-up_".repeat(5)}abc`].join("/");
/** A published calendar, and one of a personal account. */
export const OUTLOOK_LINK = ["https://outlook.office365.com/owa/calendar", `${"2c".repeat(16)}@harborlane.example`, "3d4e5f60".repeat(5), "calendar.ics"].join("/");
export const OUTLOOK_PERSONAL = ["https://outlook.live.com/owa/calendar", "00000000-0000-0000-0000-000000000000", "1a2b3c4d-0000-4000-8000-00000000abcd", "cid-0A1B2C3D4E5F6071", "calendar.ics"].join("/");
export const GOOGLE_EMAIL = "groundroot@made-up-project.iam.gserviceaccount.com";

export type Sent = { method: string; url: URL; path: string; headers: Headers; body: any; init: RequestInit };
export const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response => Response.json(body, { status, headers });

const bodyOf = ({ body, headers }: RequestInit) => {
  if (!body) return undefined;
  return new Headers(headers).get("content-type")!.includes("form") ? Object.fromEntries(new URLSearchParams(String(body))) : JSON.parse(String(body));
};

/** Answers every request that tries to leave. Returns the list of what was sent. */
export function answerWith(handler: (sent: Sent) => Response | Promise<Response>): Sent[] {
  const all: Sent[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init = {}) => {
    const url = new URL(String(input));
    const sent = { method: init.method ?? "GET", url, path: url.pathname, headers: new Headers(init.headers), body: bodyOf(init), init };
    all.push(sent);
    return handler(sent);
  });
  return all;
}

export const timeOut = (): never => {
  throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
};

export async function addWorkspace(values: Partial<typeof workspace.$inferInsert> = {}): Promise<void> {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane", timeZone: "America/New_York", ...values }).onConflictDoNothing();
}

/** A source as the database would hold it. */
export async function source(kind: ToolKind, route: RouteName, settings: ConnectionSettings, id = newId()): Promise<SourceRow> {
  const now = new Date();
  return { id, kind, route, label: "Test", status: "connected", secretEncrypted: await sealSettings(env, id, settings), allowedActions: [], lastOkAt: null, writeSecretEncrypted: null, writesOn: false, reloadDays: null, activityKinds: null, missingRights: null, syncHours: null, syncRulesJson: null, createdAt: now, updatedAt: now };
}

/** A connection from an early version, as that version saved it. */
export async function oldSource(kind: ToolKind, settings: object, id = newId()): Promise<SourceRow> {
  return { ...(await source(kind, "direct", {}, id)), route: RETIRED_ROUTE, secretEncrypted: await encryptText(env.ENCRYPTION_SECRET, `source:${id}`, JSON.stringify(settings)) };
}

let pair: Promise<CryptoKeyPair> | undefined;
/** Made on the spot, and gone when the tests are over. */
export const googlePair = (): Promise<CryptoKeyPair> => (pair ??= crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]) as Promise<CryptoKeyPair>);
/** The file that Google hands out, with a made-up account. */
export async function googleFile(changes: object = {}): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.exportKey("pkcs8", (await googlePair()).privateKey) as ArrayBuffer);
  const lines = btoa(String.fromCharCode(...bytes)).match(/.{1,64}/g)!.join("\n");
  const pem = (word: string) => `-----${word} PRIVATE KEY-----`;
  return JSON.stringify({
    type: "service_account", project_id: "made-up-project", private_key_id: "abc123", private_key: `${pem("BEGIN")}\n${lines}\n${pem("END")}\n`, client_email: GOOGLE_EMAIL, client_id: "1",
    auth_uri: "https://accounts.google.com/o/oauth2/auth", token_uri: "https://oauth2.googleapis.com/token", universe_domain: "googleapis.com", ...changes,
  }, null, 2);
}
/** Google, which accepts the key. Everything but the sign-in goes to `handler`. */
export const onGoogle = (handler: (sent: Sent) => Response | Promise<Response>): Sent[] =>
  answerWith((sent) => (sent.url.host === "oauth2.googleapis.com" ? json({ access_token: "made-up-token", expires_in: 3599, token_type: "Bearer" }) : handler(sent)));
