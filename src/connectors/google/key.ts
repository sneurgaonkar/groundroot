// The key of a Google service account: checking what the owner pastes, and
// swapping it for a token that may only read. We sign the request ourselves.
// https://developers.google.com/identity/protocols/oauth2/service-account
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { base64Url } from "../../core/ids.ts";
import { expectShape } from "../records.ts";
import { send, throwIfBusy } from "../send.ts";

/** Google's own address, whatever the pasted file names. A changed file could name another one to get hold of a signed request. */
const TOKEN_ADDRESS = "https://oauth2.googleapis.com/token";
/** Google's longest. We ask for a new one well before that. */
const TOKEN_SECONDS = 3600;
/** Google refuses a request that seems to come from the future, and two clocks never agree to the second. */
const CLOCK_SLACK_SECONDS = 30;

// Only what we need is kept. Google's file holds more, such as addresses, and all of that is dropped.
const savedKey = z.object({
  client_email: z.string().max(254).regex(/^[a-z0-9._-]+@[a-z0-9.-]+\.gserviceaccount\.com$/),
  private_key: z.string().max(5000).regex(/^-----BEGIN PRIVATE KEY-----[A-Za-z0-9+/=\s]+-----END PRIVATE KEY-----\s*$/),
  private_key_id: z.string().max(100).regex(/^[A-Za-z0-9]+$/).optional(),
});
type SavedKey = z.output<typeof savedKey>;
const pastedFile = savedKey.extend({ type: z.literal("service_account"), universe_domain: z.literal("googleapis.com").optional() });

const parse = <T>(schema: z.ZodType<T>, text: string): T | null => {
  try {
    return schema.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null; // Not JSON at all. Never pass on the parser's own message: it quotes the text.
  }
};

/** The pasted file with everything but the needed parts removed, ready to be encrypted. */
export function tidyGoogleKey(pasted: string): string {
  const file = parse(pastedFile, pasted);
  if (!file) throw new AppError("google_key_form");
  return JSON.stringify(savedKey.parse(file));
}

/** The address that the owner has to add in Analytics or Search Console. */
export const accountEmail = (key: string | undefined): string | null => (key ? parse(savedKey, key)?.client_email ?? null : null);

const answer = z.object({ access_token: z.string().min(1).max(5000) });
const refusal = z.object({ error: z.string(), error_description: z.string().default("") });

/** A token for `scope`, which lasts an hour. */
export async function getToken(key: string | undefined, scope: string): Promise<string> {
  const saved = key ? parse(savedKey, key) : null;
  if (!saved) throw new AppError("google_key_form");
  const { status, body, waitSeconds } = await send("google_sign_in", TOKEN_ADDRESS, {
    method: "POST", form: { grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: await sign(saved, scope) },
  });
  if (status === 200) return expectShape(answer, body).access_token;
  throwIfBusy(status, waitSeconds);
  const problem = refusal.safeParse(body).data;
  if (problem?.error === "invalid_grant" && /timeframe|short-lived/i.test(problem.error_description)) throw new AppError("google_clock");
  // Deleted, turned off, expired, or its whole account is gone. Google words each one differently, and the way out is the same.
  if (problem && ["invalid_grant", "invalid_client", "disabled_client", "deleted_client"].includes(problem.error)) throw new AppError("google_key_revoked");
  throw new AppError("tool_refused");
}

const text = new TextEncoder();
const part = (value: object) => base64Url(text.encode(JSON.stringify(value)));

async function sign({ client_email, private_key, private_key_id }: SavedKey, scope: string): Promise<string> {
  const issued = Math.floor(Date.now() / 1000) - CLOCK_SLACK_SECONDS;
  const claims = { iss: client_email, scope, aud: TOKEN_ADDRESS, iat: issued, exp: issued + TOKEN_SECONDS };
  const unsigned = `${part({ alg: "RS256", typ: "JWT", ...(private_key_id && { kid: private_key_id }) })}.${part(claims)}`;
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await importKey(private_key), text.encode(unsigned));
  return `${unsigned}.${base64Url(new Uint8Array(signature))}`;
}

async function importKey(pem: string): Promise<CryptoKey> {
  try {
    const bytes = Uint8Array.from(atob(pem.replaceAll(/-----[A-Z ]+-----|\s/g, "")), (char) => char.charCodeAt(0));
    return await crypto.subtle.importKey("pkcs8", bytes, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  } catch {
    throw new AppError("google_key_form"); // It looks like a key but isn't one, such as when a part is missing.
  }
}
