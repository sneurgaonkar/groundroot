// The sign-in for AI assistants. Each test near the top plays an attacker, and must be refused.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { audit, db, interrupt, join, PASSWORD, setUp, type Browser } from "../core/auth/test-client.ts";
import { attempts, oauthClients, oauthConsents, oauthTokens, session } from "../db/schema.ts";
import { tidyUp } from "../ops/tidy.ts";
import { allow, asks, BACK, click, codeOf, connect, description, form, legacy, look, makeKey, PROGRAM, renew, RESOURCE, send, switchOn, trade, tryKey, VERIFIER, website } from "./test-kit.ts";

let site: ReturnType<typeof website>;
const answerAs = (answer?: Parameters<typeof website>[0]) => { site = website(answer); vi.stubGlobal("fetch", site.fetcher); };
beforeEach(() => answerAs());
afterEach(() => vi.unstubAllGlobals());

async function ready(): Promise<Browser> {
  const owner = await setUp();
  await switchOn(owner);
  return owner;
}
const page = async (browser: Browser) => (await click(browser, "GET", "/api/assistant")).body;
const logged = async (action: string) => (await audit()).filter((row) => row.action === action);
const DAY = 86_400_000;

test("someone connects an assistant without a key, and it reads as them", async () => {
  const owner = await ready();
  // What the assistant does first: it comes without anything, and is told where to look.
  const first = await send("POST", "/mcp", { "content-type": "application/json" }, { jsonrpc: "2.0", id: 1, method: "ping" });
  expect([first.status, first.headers.get("www-authenticate")]).toEqual([401, 'Bearer resource_metadata="https://hub.example/.well-known/oauth-protected-resource/mcp", scope="read"']);
  const resource = await send("GET", "/.well-known/oauth-protected-resource/mcp");
  expect(resource.body).toEqual({ resource: RESOURCE, authorization_servers: ["https://hub.example"], scopes_supported: ["read"], bearer_methods_supported: ["header"], resource_name: "Groundroot" });
  const server = (await send("GET", "/.well-known/oauth-authorization-server")).body;
  expect(server).toMatchObject({
    issuer: "https://hub.example", authorization_endpoint: "https://hub.example/assistant/allow", token_endpoint: "https://hub.example/api/assistant/token",
    code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true,
  });
  expect(server).not.toHaveProperty("registration_endpoint");

  const seen = await look(owner);
  expect(seen.body).toEqual({ host: "assistant.example", name: "Helper", back: "assistant.example", onThisComputer: false, known: false, passwordNeeded: false });
  expect(await db.select().from(oauthConsents)).toEqual([]); // looking gives nothing

  const { to } = (await allow(owner)).body;
  const back = new URL(to);
  expect([to.startsWith(`${BACK}?`), [...back.searchParams.keys()], back.searchParams.get("state"), back.searchParams.get("iss")]).toEqual([true, ["code", "state", "iss"], "s-1", "https://hub.example"]);
  const given = await trade(back.searchParams.get("code")!);
  expect([given.status, given.body, given.headers.get("cache-control")]).toEqual([200, { access_token: expect.stringMatching(/^gra_[\w-]{43}$/), token_type: "Bearer", expires_in: 3600, refresh_token: expect.stringMatching(/^grr_[\w-]{43}$/), scope: "read" }, "no-store"]);

  const tools = await legacy(given.body.access_token, "tools/list");
  expect(tools.body.result.tools.every((tool: { annotations: { readOnlyHint: boolean } }) => tool.annotations.readOnlyHint)).toBe(true);
  expect((await page(owner)).connected).toEqual([{ id: expect.any(String), host: "assistant.example", name: "Helper", since: expect.any(String), lastUsedAt: expect.any(String) }]);
  expect(await logged("assistant.allow")).toEqual([{ action: "assistant.allow", result: "ok", actorId: (await owner.who())!.id, targetId: (await db.select().from(oauthConsents))[0]!.id }]);

  // Only fingerprints are saved.
  const saved = JSON.stringify([await db.select().from(oauthTokens), await db.select().from(oauthConsents)]);
  for (const secret of [back.searchParams.get("code")!, given.body.access_token, given.body.refresh_token]) expect(saved).not.toContain(secret.slice(4));
});

test("nothing is given without pressing Allow, and No goes back as a no", async () => {
  const owner = await ready();
  const { to } = (await allow(owner, {}, { allow: false })).body;
  expect(Object.fromEntries(new URL(to).searchParams)).toEqual({ error: "access_denied", state: "s-1", iss: "https://hub.example" });
  expect([await db.select().from(oauthConsents), await db.select().from(oauthTokens)]).toEqual([[], []]);
});

test("another website can't press it: wrong origin, no origin, a form, or a program's own access", async () => {
  const owner = await ready();
  const { access } = await connect(owner);
  const body = { asked: asks(), allow: true };
  const json = { "content-type": "application/json" };
  for (const path of ["/api/assistant/allow", "/api/assistant/request"]) {
    expect((await send("POST", path, { ...json, cookie: owner.cookie, origin: "https://evil.example" }, body)).code).toBe("wrong_origin");
    expect((await send("POST", path, { ...json, cookie: owner.cookie, origin: "null" }, body)).code).toBe("wrong_origin");
    expect((await send("POST", path, { ...json, cookie: owner.cookie }, body)).code).toBe("wrong_origin");
    expect((await send("POST", path, { "content-type": "text/plain", cookie: owner.cookie, origin: "https://hub.example" }, body)).code).toBe("not_json");
    expect((await send("POST", path, { ...json, origin: "https://hub.example", authorization: `Bearer ${access}` }, body)).code).toBe("signed_out");
  }
  expect((await send("GET", `/api/assistant/allow?${asks()}`, { cookie: owner.cookie })).status).toBe(404);
  expect(await db.select().from(oauthConsents)).toHaveLength(1);
});

test.each([
  ["another path", `${BACK}/more`], ["another host", "https://evil.example/callback"], ["a longer host", "https://assistant.example.evil.example/callback"], ["a slash more", `${BACK}/`], ["capitals", "https://assistant.example/Callback"],
  ["the host in capitals", "https://ASSISTANT.example/callback"], ["the port written out", "https://assistant.example:443/callback"], ["a question added", `${BACK}?next=evil`], ["a way back up", "https://assistant.example/x/../callback"], ["encoded letters", "https://assistant.example/%63allback"],
  ["plain http", "http://assistant.example/callback"], ["a fragment", `${BACK}#x`], ["none", undefined], ["a script", "javascript:alert(1)"],
])("a return address that isn't letter for letter on the list is refused: %s", async (_, back) => {
  const owner = await ready();
  for (const answer of [await look(owner, { redirect_uri: back }), await allow(owner, { redirect_uri: back }), await allow(owner, { redirect_uri: back }, { allow: false })]) {
    expect(answer.code).toBe("program_return");
    expect(answer.body.to).toBeUndefined(); // not even a no is sent there
  }
});

test("addresses that could never be safe aren't taken from a program's list either", async () => {
  const owner = await ready();
  const bad = ["javascript:alert(1)", "http://assistant.example/callback", "http://localhost.evil.example/", "https://me:pass@assistant.example/", "https://assistant.example/#x", "app://callback", "http://127.0.0.1:3000@evil.example/"];
  answerAs((url) => Response.json(description({ redirect_uris: [...bad, "http://127.0.0.1:3118/callback"] }, url)));
  for (const back of bad) expect((await look(owner, { redirect_uri: back })).code, back).toBe("program_return");
  expect((await look(owner, { redirect_uri: "http://127.0.0.1:3118/callback" })).body).toMatchObject({ back: "127.0.0.1:3118", onThisComputer: true });
  // As approved: the port counts too, even on one's own computer.
  expect((await look(owner, { redirect_uri: "http://127.0.0.1:3119/callback" })).code).toBe("program_return");
});

test("without PKCE, or with the kind that shows its secret, nothing is given", async () => {
  const owner = await ready();
  for (const more of [{ code_challenge: undefined }, { code_challenge_method: undefined }, { code_challenge_method: "plain" }, { code_challenge_method: "s256" }, { code_challenge: "short" }, { code_challenge: `${"a".repeat(42)}=` }, { response_type: "token" }, { response_type: undefined }]) {
    expect((await look(owner, more)).code, JSON.stringify(more)).toBe("program_asks_wrong");
    expect((await allow(owner, more)).code, JSON.stringify(more)).toBe("program_asks_wrong");
  }
  // The same field twice could be read in two ways.
  const twice = await click(owner, "POST", "/api/assistant/allow", { asked: `${asks()}&redirect_uri=${encodeURIComponent("https://evil.example/")}`, allow: true });
  expect(twice.code).toBe("program_asks_wrong");
});

test("a code that someone catches is worth nothing without the program's own secret", async () => {
  const owner = await ready();
  const code = await codeOf(owner);
  for (const more of [{ code_verifier: "x".repeat(43) } as Record<string, string>, { code_verifier: "" }, { code_verifier: VERIFIER.slice(0, -1) }, { client_id: "https://evil.example/client.json" }, { redirect_uri: "https://evil.example/" }, { resource: "https://other.example/mcp" }]) {
    const refused = await trade(code, more);
    expect([refused.status, refused.body.error], JSON.stringify(more)).toEqual([400, "invalid_grant"]);
  }
  const without = await form("/api/assistant/token", { grant_type: "authorization_code", client_id: PROGRAM, redirect_uri: BACK, code });
  expect(without.body.error).toBe("invalid_grant");
  expect((await trade(code)).status).toBe(200);
});

test("a code works once, for a minute, and a second use ends the connection", async () => {
  const owner = await ready();
  const late = await codeOf(owner);
  const [row] = await db.select().from(oauthTokens);
  expect(row!.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(60_000);
  await db.update(oauthTokens).set({ expiresAt: new Date(Date.now() - 1) });
  expect((await trade(late)).body.error).toBe("invalid_grant");

  const code = await codeOf(owner);
  const { access_token: access, refresh_token: refresh } = (await trade(code)).body;
  expect(await tryKey(access)).toBe("ok");
  expect((await trade(code)).body.error).toBe("invalid_grant");
  expect(await tryKey(access)).toBe("access_over");
  expect((await renew(refresh)).body.error).toBe("invalid_grant");
  expect(await logged("assistant.reused")).toHaveLength(1);
});

test("a stolen renewal code: whoever comes second ends it for both", async () => {
  const owner = await ready();
  const { refresh } = await connect(owner);
  const thief = await renew(refresh);
  expect(thief.status).toBe(200);
  expect(await tryKey(thief.body.access_token)).toBe("ok");
  const real = await renew(refresh);
  expect([real.status, real.body]).toEqual([400, { error: "invalid_grant", error_description: expect.stringContaining("Connect again") }]);
  expect(await tryKey(thief.body.access_token)).toBe("access_over");
  expect((await renew(thief.body.refresh_token)).body.error).toBe("invalid_grant");
  expect((await page(owner)).connected).toEqual([]);
  expect(await logged("assistant.reused")).toHaveLength(1);
});

test("two at the same moment can't both renew", async () => {
  const owner = await ready();
  const { access, refresh } = await connect(owner);
  const fields = new URLSearchParams({ grant_type: "refresh_token", client_id: PROGRAM, refresh_token: refresh }).toString();
  let inBetween!: Awaited<ReturnType<typeof renew>>;
  const slow = await send("POST", "/api/assistant/token", { "content-type": "application/x-www-form-urlencoded" }, fields, interrupt(/^select json\(iif/i, async () => { inBetween = await renew(refresh); }));
  expect([inBetween.status, slow.status, slow.body.error]).toEqual([200, 400, "invalid_grant"]);
  for (const token of [access, inBetween.body.access_token]) expect(await tryKey(token)).toBe("access_over");
});

test("a renewal code belongs to one program and one address", async () => {
  const owner = await ready();
  const { refresh } = await connect(owner);
  for (const more of [{ client_id: "https://evil.example/client.json" } as Record<string, string>, { resource: "https://other.example/mcp" }, { client_id: "" }]) expect((await renew(refresh, more)).body.error).toBe("invalid_grant");
  expect((await renew(refresh)).status).toBe(200);
});

test("access for another address is refused, and asking for it too", async () => {
  const owner = await ready();
  for (const resource of ["https://other.example/mcp", "https://hub.example", "https://hub.example/mcp/", "http://hub.example/mcp", undefined]) expect((await allow(owner, { resource })).code, resource).toBe("program_elsewhere");
  const { access, refresh } = await connect(owner);
  await db.update(oauthConsents).set({ resource: "https://other.example/mcp" });
  expect(await tryKey(access)).toBe("key_wrong");
  expect((await renew(refresh)).body.error).toBe("invalid_grant");
});

test("stolen access lasts an hour, opens one address, and can't change anything", async () => {
  const owner = await ready();
  const { access, refresh } = await connect(owner);
  for (const [method, path] of [["GET", "/api/people"], ["GET", "/api/assistant"], ["GET", "/api/session"], ["DELETE", "/api/assistant/connected/x"], ["POST", "/api/assistant/keys"]] as const) {
    const { status, body } = await send(method, path, { authorization: `Bearer ${access}`, origin: "https://hub.example", "content-type": "application/json" }, method === "POST" ? {} : undefined);
    expect(path === "/api/session" ? body.person : status, path).toBe(path === "/api/session" ? null : 401);
  }
  // Each kind works in one place only.
  for (const token of [refresh, await codeOf(owner)]) expect(await tryKey(token)).toBe("key_wrong");
  expect((await renew(access)).body.error).toBe("invalid_grant");
  expect((await trade(refresh)).body.error).toBe("invalid_grant");

  const lasts = (await db.select().from(oauthTokens)).find(({ kind }) => kind === "access")!;
  expect(lasts.expiresAt.getTime() - lasts.createdAt.getTime()).toBeLessThanOrEqual(3_600_000 + 1_000);
  vi.useFakeTimers({ now: Date.now() + 3_601_000, toFake: ["Date"] });
  try {
    const over = await legacy(access, "ping");
    expect([over.status, over.body.error.data.code, over.headers.get("www-authenticate")]).toEqual([401, "access_over", expect.stringContaining('error="invalid_token"')]);
    expect((await renew(refresh)).status).toBe(200);
  } finally { vi.useRealTimers(); }
});

test("a fake program is shown by its real address, whatever it calls itself", async () => {
  const owner = await ready();
  answerAs((url) => Response.json(description({ client_name: "Claude‮ by\u0000\n Anthropic​", redirect_uris: ["https://fake-claude.example/back"] }, url)));
  const fake = "https://fake-claude.example/claude.ai";
  expect((await look(owner, { client_id: fake, redirect_uri: "https://fake-claude.example/back" })).body).toMatchObject({ host: "fake-claude.example", name: "Claude by Anthropic", known: false });
  // And it can't say that it is another address than its own.
  answerAs(() => Response.json(description({}, "https://claude.ai/oauth/mcp-oauth-client-metadata")));
  expect((await look(owner, { client_id: "https://other-fake.example/c" })).code).toBe("program_unknown");
});

test.each([
  "http://assistant.example/c", "https://localhost/c", "https://127.0.0.1/c", "https://2130706433/c", "https://[::1]/c", "https://10.0.0.8/c", "https://169.254.169.254/latest", "https://intranet/c", "https://db.internal/c", "https://printer.local/c",
  "https://hub.example/c", "https://assistant.example:8443/c", "https://me@assistant.example/c", "https://assistant.example/", "https://assistant.example", "https://assistant.example/c?x=1", "https://assistant.example/c#x", "https://assistant.example/a/../c", "https://ASSISTANT.example/c", "file:///etc/passwd", "assistant.example/c", "my-client", "",
])("an address that isn't a public website's is never opened: %s", async (clientId) => {
  const owner = await ready();
  expect((await look(owner, { client_id: clientId })).code).toBe("program_unknown");
  expect(site.calls).toEqual([]);
});

test("a description counts only if it is small, in time, in JSON and straight from the address", async () => {
  const owner = await ready();
  const cases: [string, (url: string, init: RequestInit) => Response | Promise<Response>][] = [
    ["redirect", () => new Response(null, { status: 302, headers: { location: "https://127.0.0.1/" } })],
    ["not found", (url) => Response.json(description({}, url), { status: 404 })],
    ["a web page", (url) => new Response(JSON.stringify(description({}, url)), { headers: { "content-type": "text/html" } })],
    ["too big", (url) => Response.json(description({ padding: "x".repeat(5_000) }, url))],
    ["never ends", () => new Response(new ReadableStream({ pull: (controller) => controller.enqueue(new Uint8Array(1_000).fill(32)) }), { headers: { "content-type": "application/json" } })],
    ["not JSON", () => new Response("{", { headers: { "content-type": "application/json" } })],
    ["no return address", (url) => Response.json(description({ redirect_uris: [] }, url))],
    ["has a secret", (url) => Response.json(description({ client_secret: "made-up" }, url))],
    ["needs a key", (url) => Response.json(description({ token_endpoint_auth_method: "private_key_jwt" }, url))],
    ["no answer", () => { throw new TypeError("network"); }],
  ];
  for (const [name, answer] of cases) {
    answerAs(answer);
    expect((await look(owner)).code, name).toBe("program_unknown");
    expect(site.calls, name).toHaveLength(1);
    expect(site.calls[0]!.init, name).toMatchObject({ redirect: "manual", signal: expect.any(AbortSignal) });
    expect(JSON.stringify(site.calls[0]!.init.headers), name).not.toMatch(/cookie|authorization/i);
  }
  expect(await db.select().from(oauthClients)).toEqual([]);
  // ChatGPT's says that it prefers a key, and that it can do without.
  answerAs((url) => Response.json(description({ token_endpoint_auth_method: "private_key_jwt", token_endpoint_auth_methods_supported: ["none", "private_key_jwt"] }, url)));
  expect((await look(owner)).status).toBe(200);
  await look(owner);
  expect(site.calls).toHaveLength(1); // asked once an hour
});

test("nobody makes us open addresses without an account, or without end", async () => {
  const owner = await ready();
  const stranger = await send("POST", "/api/assistant/request", { "content-type": "application/json", origin: "https://hub.example" }, { asked: asks() });
  expect([stranger.code, site.calls.length]).toEqual(["signed_out", 0]);
  await look(owner);
  await env.DB.prepare("UPDATE attempts SET times = 30 WHERE key LIKE 'program:%'").run();
  expect((await look(owner, { client_id: "https://another.example/c" })).code).toBe("too_many_tries");
  expect((await look(owner)).status).toBe(200); // known already, so nothing is opened
  await env.DB.prepare("UPDATE attempts SET times = 60 WHERE key LIKE 'program-look:%'").run();
  expect((await allow(owner)).code).toBe("too_many_tries");
});

test("guessing codes and renewing without end are stopped", async () => {
  const owner = await ready();
  const { refresh } = await connect(owner);
  for (let n = 0; n < 30; n++) expect((await renew(`grr_${"x".repeat(43)}`)).status).toBe(400);
  const many = await renew(`grr_${"x".repeat(43)}`);
  expect([many.status, many.body.error]).toEqual([429, "temporarily_unavailable"]);
  const next = await renew(refresh); // a right one still works from there
  expect(next.status).toBe(200);
  await env.DB.prepare("UPDATE attempts SET times = 30 WHERE key LIKE 'assistant-renew:%'").run();
  expect((await renew(next.body.refresh_token)).status).toBe(429);
  await db.delete(attempts);
  expect((await renew(next.body.refresh_token)).status).toBe(200); // it wasn't used up
});

test("only what a form can hold is read, and other ways to get access don't exist", async () => {
  await ready();
  const json = await send("POST", "/api/assistant/token", { "content-type": "application/json" }, { grant_type: "refresh_token", refresh_token: "x" });
  expect([json.status, json.body.error]).toEqual([415, "invalid_request"]);
  for (const grant of ["password", "client_credentials", "implicit"]) expect((await form("/api/assistant/token", { grant_type: grant, client_id: PROGRAM })).body.error).toBe("unsupported_grant_type");
  expect((await form("/api/assistant/token", { grant_type: "authorization_code" })).body.error).toBe("invalid_request");
  expect((await form("/api/assistant/token", { grant_type: "refresh_token", refresh_token: "x" }, { origin: "https://evil.example" })).status).toBe(403);
  expect((await send("POST", "/api/assistant/register", { "content-type": "application/json" }, {})).status).toBe(404);
});

test("turned off by an owner: nothing is given, read or used up", async () => {
  const owner = await ready();
  const { access, refresh } = await connect(owner);
  const code = await codeOf(owner);
  await click(owner, "PATCH", "/api/assistant", { on: false });
  expect([(await look(owner)).code, (await allow(owner)).code, await tryKey(access)]).toEqual(["assistant_off", "assistant_off", "assistant_off"]);
  for (const answer of [await renew(refresh), await trade(code)]) expect([answer.status, answer.body.error]).toEqual([403, "access_denied"]);
  await switchOn(owner);
  expect([await tryKey(access), (await renew(refresh)).status]).toEqual(["ok", 200]);
});

test("an open screen isn't enough: after ten minutes it takes the password", async () => {
  const owner = await ready();
  await db.update(session).set({ createdAt: new Date(Date.now() - 11 * 60_000) });
  expect((await look(owner)).body.passwordNeeded).toBe(true);
  expect((await allow(owner)).body.error).toMatchObject({ code: "bad_input", fields: { password: expect.any(String) } });
  expect((await allow(owner, {}, { allow: true, password: "not-my-password" })).code).toBe("password_wrong");
  expect(await db.select().from(oauthConsents)).toEqual([]);
  expect((await allow(owner, {}, { allow: true, password: PASSWORD })).status).toBe(200);
  expect((await logged("assistant.allow")).map(({ result }) => result)).toEqual(["refused", "ok"]);
});

test("a press that comes after signing out everywhere gives nothing", async () => {
  const owner = await ready();
  await look(owner);
  const using = interrupt(/^select json\(iif/i, async () => { await db.delete(session); });
  const answer = await send("POST", "/api/assistant/allow", { "content-type": "application/json", origin: "https://hub.example", cookie: owner.cookie }, { asked: asks(), allow: true }, using);
  expect(answer.code).toBe("signed_out");
  expect(await db.select().from(oauthConsents)).toEqual([]);
});

test("each person reads with their own role, and a new role counts at the next question", async () => {
  const owner = await ready();
  const reader = await join(owner, "reader");
  const [ofOwner, ofReader] = [await connect(owner), await connect(reader.browser)];
  const me = async (access: string) => (await legacy(access, "tools/call", { name: "search_quotes", arguments: {} })).status;
  expect([await me(ofOwner.access), await me(ofReader.access)]).toEqual([200, 200]);
  // An editor needs two-step sign-in, which shows that the role is read again.
  await owner.call("changeRole", { role: "editor" }, { id: reader.id });
  expect(await tryKey(ofReader.access)).toBe("two_step_needed");
  await owner.call("changeRole", { role: "reader" }, { id: reader.id });
  expect(await tryKey(ofReader.access)).toBe("ok");
  await owner.call("removePerson", undefined, { id: reader.id });
  expect(await tryKey(ofReader.access)).toBe("key_wrong");
  expect((await renew(ofReader.refresh)).body.error).toBe("invalid_grant");
  expect(await tryKey(ofOwner.access)).toBe("ok");
});

test("everyone disconnects their own, and owners see and disconnect everyone's", async () => {
  const owner = await ready();
  const reader = await join(owner, "reader");
  const [ofOwner, ofReader] = [await connect(owner), await connect(reader.browser)];
  const [mine] = (await page(owner)).connected;
  expect((await page(reader.browser)).othersConnected).toEqual([]);
  expect((await click(reader.browser, "DELETE", `/api/assistant/connected/${mine.id}`)).code).toBe("not_found");
  const [theirs] = (await page(owner)).othersConnected;
  expect(theirs.person).toBe("Jo reader");
  for (let n = 0; n < 2; n++) expect((await click(owner, "DELETE", `/api/assistant/connected/${theirs.id}`)).status).toBe(200); // safe to repeat
  expect([await tryKey(ofReader.access), await tryKey(ofOwner.access)]).toEqual(["access_over", "ok"]);
  expect((await renew(ofReader.refresh)).body.error).toBe("invalid_grant");

  // The same from the assistant's side. One that we never gave gets the same answer.
  for (const token of [ofOwner.refresh, ofOwner.refresh, "grr_nothing"]) expect((await form("/api/assistant/revoke", { token })).status).toBe(200);
  expect(await tryKey(ofOwner.access)).toBe("access_over");
  expect(await logged("assistant.end")).toHaveLength(2);
});

test("twenty is the most, and what is unused for a month ends and is forgotten", async () => {
  const owner = await ready();
  const { access, refresh } = await connect(owner);
  const [one] = await db.select().from(oauthConsents);
  expect(one!.expiresAt.getTime() - Date.now()).toBeGreaterThan(29.9 * DAY);
  for (let n = 0; n < 19; n++) await db.insert(oauthConsents).values({ ...one!, id: `c${n}` });
  expect((await allow(owner)).code).toBe("connected_many");
  await db.update(oauthConsents).set({ endedAt: new Date() });
  expect((await allow(owner)).status).toBe(200);

  // A year after it began, it is asked for again, however much it is used.
  await db.update(oauthConsents).set({ endedAt: null, createdAt: new Date(Date.now() - 364 * DAY) });
  await renew(refresh);
  expect((await db.select().from(oauthConsents)).find(({ id }) => id === one!.id)!.expiresAt.getTime() - Date.now()).toBeLessThan(1.1 * DAY);
  await db.update(oauthConsents).set({ expiresAt: new Date(Date.now() - 1) });
  expect([await tryKey(access), (await page(owner)).connected]).toEqual(["access_over", []]);

  const left = async () => [(await db.select().from(oauthTokens)).length > 0, (await db.select().from(oauthConsents)).length > 0, (await db.select().from(oauthClients)).length > 0];
  await tidyUp(db, new Date());
  expect(await left()).toEqual([true, true, true]);
  await tidyUp(db, new Date(Date.now() + 40 * DAY));
  await tidyUp(db, new Date(Date.now() + 41 * DAY));
  expect(await left()).toEqual([false, false, false]);
});

test("nothing secret, and no name, is written to the log", async () => {
  const lines: string[] = [];
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((line: unknown) => { lines.push(String(line)); });
  const owner = await ready();
  const code = await codeOf(owner);
  const { access_token: access, refresh_token: refresh } = (await trade(code)).body;
  await legacy(access, "ping");
  await renew(refresh);
  await renew(refresh);
  await trade(code, { code_verifier: "y".repeat(43) });
  await look(owner, { redirect_uri: "https://evil.example/" });
  const all = lines.join("\n");
  expect(lines.length).toBeGreaterThan(5);
  for (const secret of [code, access, refresh, VERIFIER, "assistant.example", "evil.example", "Helper", "s-1", "maya@"]) expect(all.includes(secret.replace(/^gr._/, "")), secret).toBe(false);
  vi.restoreAllMocks();
});

test("a personal key works as before, next to a connection", async () => {
  const owner = await ready();
  const key = await makeKey(owner);
  const { access } = await connect(owner);
  expect([await tryKey(key), await tryKey(access)]).toEqual(["ok", "ok"]);
  const seen = await page(owner);
  expect([seen.keys.length, seen.connected.length]).toEqual([1, 1]);
});
