import { afterEach, describe, expect, test, vi } from "vitest";
import { AppError } from "../../core/errors.ts";
import { answerWith, GOOGLE_EMAIL, googleFile, googlePair, json } from "../test-helpers.ts";
import { accountEmail, getToken, tidyGoogleKey } from "./key.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
const granted = () => json({ access_token: "made-up-token", expires_in: 3599, token_type: "Bearer" });
const failure = async (work: Promise<unknown>) => work.then(() => null, (error: unknown) => error);

test("keeps only what is needed of the file", async () => {
  const kept = JSON.parse(tidyGoogleKey(await googleFile({ project_id: "planted", extra: { deep: "planted" } })));
  expect(Object.keys(kept).sort()).toEqual(["client_email", "private_key", "private_key_id"]);
  expect(JSON.stringify(kept)).not.toContain("planted");
  expect(accountEmail(JSON.stringify(kept))).toBe(GOOGLE_EMAIL);
  // A field for passwords is one line, so the line breaks between the parts are lost when someone pastes.
  expect(tidyGoogleKey((await googleFile()).replaceAll("\n", ""))).toBe(tidyGoogleKey(await googleFile()));
  for (const none of [undefined, "", "nonsense", "{}"]) expect(accountEmail(none)).toBeNull();
});

describe("a file that isn't the right one", () => {
  const evil = "planted-by-someone";
  test.each<[string, object | string]>([
    ["no JSON", `${evil} {`], ["empty", ""], ["a list", "[]"], ["a word", `"${evil}"`], ["nothing", "null"], ["an API key", "AIza-made-up"],
    ["an OAuth client file", JSON.stringify({ installed: { client_id: evil, client_secret: "x", token_uri: "https://oauth2.googleapis.com/token" } })],
    ["someone's own sign-in", { type: "authorized_user" }], ["another cloud", { universe_domain: `${evil}.example` }],
    ["a person's address", { client_email: "maya@harborlane.example" }], ["a lookalike address", { client_email: `x@${evil}.gserviceaccount.com.example` }], ["two addresses", { client_email: `x@a.gserviceaccount.com\nx@${evil}.gserviceaccount.com` }],
    ["an address that is an object", { client_email: { $ne: evil } }], ["no key", { private_key: undefined }], ["a public key", { private_key: `-----BEGIN ${"PUBLIC"} KEY-----${evil}` }],
    ["text around the key", { private_key: `${evil}` }], ["a huge key", { private_key: "A".repeat(100_000) }], ["a key number with code in it", { private_key_id: `<script>${evil}` }],
  ])("%s is refused in plain words, and never quoted", async (_name, wrong) => {
    const file = typeof wrong === "string" ? wrong : await googleFile(wrong);
    const error = await failure((async () => tidyGoogleKey(file))());
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code: "google_key_form", what: "That isn't the key of a Google service account." });
    expect(JSON.stringify(error) + String((error as Error).stack)).not.toContain(evil);
  });

  test("a key that only looks like one is refused before anything is sent", async () => {
    const sent = answerWith(granted);
    const file = JSON.parse(await googleFile());
    file.private_key = file.private_key.replace(/\n[^\n]+\n/, "\n");
    expect(await failure(getToken(tidyGoogleKey(JSON.stringify(file)), SCOPE))).toMatchObject({ code: "google_key_form" });
    expect(await failure(getToken(undefined, SCOPE))).toMatchObject({ code: "google_key_form" });
    expect(sent).toEqual([]);
  });
});

test("signs the request as Google asks, and sends it only to Google, whatever the file says", async () => {
  vi.useFakeTimers({ now: new Date("2027-03-01T12:00:00Z"), toFake: ["Date"] });
  const sent = answerWith(granted);
  const elsewhere = "https://elsewhere.example/token";
  expect(await getToken(tidyGoogleKey(await googleFile({ token_uri: elsewhere, auth_uri: elsewhere, client_x509_cert_url: elsewhere })), SCOPE)).toBe("made-up-token");
  expect(sent).toHaveLength(1);
  expect([sent[0]!.method, sent[0]!.url.href, sent[0]!.headers.get("authorization"), sent[0]!.init.redirect]).toEqual(["POST", "https://oauth2.googleapis.com/token", null, "manual"]);
  expect(sent[0]!.body.grant_type).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");

  const [header, claims, signature] = sent[0]!.body.assertion.split(".") as [string, string, string];
  const open = (part: string) => atob(part.replaceAll("-", "+").replaceAll("_", "/"));
  expect(JSON.parse(open(header))).toEqual({ alg: "RS256", typ: "JWT", kid: "abc123" });
  const now = Date.now() / 1000;
  const read = JSON.parse(open(claims));
  expect(read).toEqual({ iss: GOOGLE_EMAIL, scope: SCOPE, aud: "https://oauth2.googleapis.com/token", iat: now - 30, exp: now - 30 + 3600 });
  const { publicKey } = await googlePair();
  const bytes = Uint8Array.from(open(signature), (char) => char.charCodeAt(0));
  expect(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", publicKey, bytes, new TextEncoder().encode(`${header}.${claims}`))).toBe(true);
});

const refused = (error: string, error_description = "") => () => json({ error, error_description }, 400);
test.each<[string, () => Response, string, string]>([
  ["a deleted key", refused("invalid_grant", "Invalid JWT Signature."), "AppError", "google_key_revoked"],
  ["a deleted account", refused("invalid_grant", "Invalid grant: account not found"), "AppError", "google_key_revoked"],
  ["a key that was turned off", refused("disabled_client", "The OAuth client was disabled."), "AppError", "google_key_revoked"],
  ["a wrong clock", refused("invalid_grant", "Invalid JWT: Token must be a short-lived token (60 minutes) and in a reasonable timeframe. Check your 'iat' and 'exp' values and use a clock with skew to account for clock differences between systems."), "AppError", "google_clock"],
  ["anything else", refused("invalid_scope"), "AppError", "tool_refused"],
  ["a bad moment", () => json({}, 503), "TryAgain", "tool_unavailable"],
  ["a redirect", () => new Response(null, { status: 302, headers: { location: "https://elsewhere.example" } }), "AppError", "tool_refused"],
  ["no token in the answer", () => json({ access_token: "" }), "AppError", "tool_bad_answer"],
])("%s has its own code", async (_name, answer, name, code) => {
  const key = tidyGoogleKey(await googleFile());
  answerWith(answer);
  expect(await failure(getToken(key, SCOPE))).toMatchObject({ name, code });
});
