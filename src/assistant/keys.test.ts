import { env } from "cloudflare:workers";
import { expect, test, vi } from "vitest";
import { codeFor, stepAt } from "../core/auth/totp.ts";
import { audit, db, freshBackupCode, join, joinWithout, PASSWORD, setUp, tokenIn } from "../core/auth/test-client.ts";
import { attempts, personalKeys } from "../db/schema.ts";
import { tidyUp } from "../ops/tidy.ts";
import { click, connect, legacy, makeKey, send, switchOn, tryKey, website } from "./test-kit.ts";

const page = async (browser: Parameters<typeof click>[0]) => (await click(browser, "GET", "/api/assistant")).body;

test("nothing leaves until an owner says yes, and it stops when they take it back", async () => {
  const owner = await setUp();
  expect((await page(owner)).on).toBe(false);
  expect((await click(owner, "POST", "/api/assistant/keys", { label: "A", days: 90, password: PASSWORD })).code).toBe("assistant_off");
  const { browser: reader } = await join(owner, "reader");
  const { browser: editor } = await join(owner, "editor");
  for (const person of [reader, editor]) expect((await switchOn(person)).code).toBe("no_access");

  await switchOn(owner);
  await switchOn(owner); // asking twice changes nothing
  const key = await makeKey(reader);
  expect(await tryKey(key)).toBe("ok");
  await click(owner, "PATCH", "/api/assistant", { on: false });
  const refused = await legacy(key, "tools/list");
  expect([refused.status, refused.body.error]).toEqual([403, { code: 403, message: expect.stringContaining("switched off"), data: { code: "assistant_off", ref: expect.any(String) } }]);
  await switchOn(owner);
  expect(await tryKey(key)).toBe("ok");
  expect((await audit()).filter(({ action }) => action === "assistant.switch").map(({ targetId }) => targetId)).toEqual(["on", "off", "on"]);
});

test("a key is shown once, and only its fingerprint is saved", async () => {
  const owner = await setUp();
  await switchOn(owner);
  const key = await makeKey(owner, { label: "  Claude on my laptop " });
  expect(key).toMatch(/^grk_[A-Za-z0-9_-]{43}$/);
  const [row] = await db.select().from(personalKeys);
  expect(JSON.stringify(row)).not.toContain(key.slice(4));
  expect(row!.expiresAt.getTime() - row!.createdAt.getTime()).toBeGreaterThan(89.9 * 86_400_000);
  const seen = await page(owner);
  expect(seen.keys).toEqual([{ id: row!.id, label: "Claude on my laptop", lastFour: key.slice(-4), createdAt: expect.any(String), expiresAt: expect.any(String), lastUsedAt: null, over: false }]);
  expect(JSON.stringify(seen)).not.toContain(row!.keyHash);

  await legacy(key, "ping");
  const used = (await page(owner)).keys[0].lastUsedAt;
  expect(used).not.toBeNull();
  await legacy(key, "ping"); // written again only after five minutes
  expect((await page(owner)).keys[0].lastUsedAt).toBe(used);
  await db.update(personalKeys).set({ lastUsedAt: new Date(Date.now() - 6 * 60_000) });
  await legacy(key, "ping");
  expect(new Date((await page(owner)).keys[0].lastUsedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
});

test("making one takes the password, a name and a year at most, and ten is the most", async () => {
  const owner = await setUp();
  await switchOn(owner);
  const ask = (more: object) => click(owner, "POST", "/api/assistant/keys", { label: "A", days: 90, password: PASSWORD, ...more });
  expect((await ask({ password: "not-my-password" })).body.error).toMatchObject({ code: "password_wrong", fields: { password: expect.any(String) } });
  for (const more of [{ days: 366 }, { days: 0 }, { label: " " }, { label: "x".repeat(61) }]) expect((await ask(more)).code).toBe("bad_input");
  expect(await db.select().from(personalKeys)).toEqual([]);

  // Older ones that ended or ran out don't count.
  const me = (await owner.who())!.id;
  const row = (n: number, more: object = {}) => ({ id: `k${n}`, userId: me, label: "A", keyHash: `h${n}`, lastFour: "abcd", expiresAt: new Date(Date.now() + 86_400_000), ...more });
  await db.insert(personalKeys).values([...Array(9).keys()].map((n) => row(n)));
  await db.insert(personalKeys).values([row(20, { revokedAt: new Date() }), row(21, { expiresAt: new Date(1) })]);
  expect((await ask({ days: 365 })).status).toBe(200);
  expect((await ask({})).code).toBe("key_many");
  expect((await audit()).filter(({ action }) => action === "key.create").map(({ result }) => result)).toEqual(["refused", "ok"]);
});

test("everyone ends their own, and owners see and end everyone's", async () => {
  const owner = await setUp();
  await switchOn(owner);
  const [reader, editor] = [await join(owner, "reader"), await join(owner, "editor")];
  const [ofOwner, ofReader, ofEditor] = [await makeKey(owner), await makeKey(reader.browser), await makeKey(editor.browser)];
  const idOf = async (key: string) => (await db.select().from(personalKeys)).find((row) => row.lastFour === key.slice(-4))!.id;

  for (const person of [reader, editor]) {
    const seen = await page(person.browser);
    expect([seen.keys.length, seen.others]).toEqual([1, []]);
    expect((await click(person.browser, "DELETE", `/api/assistant/keys/${await idOf(ofOwner)}`)).code).toBe("not_found");
  }
  expect((await page(owner)).others.map((one: { person: string }) => one.person).sort()).toEqual(["Jo editor", "Jo reader"]);

  expect((await click(reader.browser, "DELETE", `/api/assistant/keys/${await idOf(ofReader)}`)).status).toBe(200);
  expect((await click(owner, "DELETE", `/api/assistant/keys/${await idOf(ofEditor)}`)).status).toBe(200);
  expect((await click(owner, "DELETE", `/api/assistant/keys/${await idOf(ofEditor)}`)).status).toBe(200); // safe to repeat
  expect([await tryKey(ofOwner), await tryKey(ofReader), await tryKey(ofEditor)]).toEqual(["ok", "key_over", "key_over"]);
  expect((await page(owner)).others).toEqual([]);
  expect((await audit()).filter(({ action }) => action === "key.end")).toHaveLength(2);
});

test("a key runs out, shows as over, and is forgotten a month later", async () => {
  const owner = await setUp();
  await switchOn(owner);
  const key = await makeKey(owner);
  await db.update(personalKeys).set({ expiresAt: new Date(Date.now() - 1) });
  expect(await tryKey(key)).toBe("key_over");
  expect((await page(owner)).keys[0].over).toBe(true);
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);
  await tidyUp(db, inDays(29));
  expect(await db.select().from(personalKeys)).toHaveLength(1);
  await tidyUp(db, inDays(31));
  expect(await db.select().from(personalKeys)).toEqual([]);
});

test("it has the role the person has now, and none once they're removed", async () => {
  const owner = await setUp();
  await switchOn(owner);
  const reader = await join(owner, "reader");
  const key = await makeKey(reader.browser);
  expect(await tryKey(key)).toBe("ok");
  // An editor needs two-step sign-in for a key as much as for the screens.
  await owner.call("changeRole", { role: "editor" }, { id: reader.id });
  const refused = await legacy(key, "ping");
  expect([refused.status, refused.body.error.data.code]).toEqual([403, "two_step_needed"]);
  expect(refused.body.error.message).toContain("Open Groundroot in your browser");
  await owner.call("changeRole", { role: "reader" }, { id: reader.id });
  expect(await tryKey(key)).toBe("ok");
  await owner.call("removePerson", undefined, { id: reader.id });
  expect(await tryKey(key)).toBe("key_wrong");
  expect(await db.select().from(personalKeys)).toEqual([]);
});

test("whatever signs a person out everywhere ends their keys and connected assistants, and nobody else's", async () => {
  vi.stubGlobal("fetch", website().fetcher);
  const owner = await setUp();
  await switchOn(owner);
  const ofOwner = await makeKey(owner);
  const someone = await joinWithout(owner, "reader");
  const { browser, id, email } = someone;
  let password = PASSWORD;
  // More sign-ins than a person does in a quarter of an hour.
  const again = async () => { await db.delete(attempts); expect((await browser.signIn(email, password)).status).toBe(200); return { key: await makeKey(browser, { password }), access: (await connect(browser)).access }; };
  const ends = async (what: string, act: () => Promise<{ status: number }>) => {
    const { key, access } = await again();
    expect([await tryKey(key), await tryKey(access)], what).toEqual(["ok", "ok"]);
    expect((await act()).status, what).toBe(200);
    expect([await tryKey(key), await tryKey(access)], what).toEqual(["key_over", "access_over"]);
  };
  await ends("sign out everywhere", () => browser.call("signOutEverywhere"));
  await ends("an owner signs them out", () => owner.call("endPersonSessions", undefined, { id }));
  await ends("a new password", () => { password = "another-made-up-2"; return browser.call("changePassword", { current: PASSWORD, next: password }); });
  await ends("a reset link", async () => {
    const link = await owner.call("resetLink", undefined, { id });
    password = "a-third-made-up-3";
    return browser.call("acceptLink", { token: tokenIn(link.body.url), password });
  });
  let on!: string;
  await ends("two-step sign-in on", async () => {
    const start = await browser.call("startTwoStep", { password });
    on = start.body.key;
    return browser.call("confirmTwoStep", { sealed: start.body.sealed, code: await codeFor(on, stepAt(Date.now())) });
  });
  await ends("two-step sign-in reset", () => owner.call("resetTwoStep", undefined, { id }));
  await browser.signIn(email, password);
  await browser.turnOnTwoStep(password);
  await ends("two-step sign-in off", async () => browser.call("turnOffTwoStep", { password, code: await freshBackupCode(email) }));
  // Ordinary signing out is only about one browser.
  const { key, access } = await again();
  await browser.call("signOut");
  expect([await tryKey(key), await tryKey(access), await tryKey(ofOwner)]).toEqual(["ok", "ok", "ok"]);
  vi.unstubAllGlobals();
}, 60_000);

test("wrong keys are counted per address, and a right one still works there", async () => {
  const owner = await setUp();
  await switchOn(owner);
  const key = await makeKey(owner);
  const wrong = () => legacy(`grk_${"x".repeat(43)}`, "ping");
  const first = await wrong();
  expect([first.status, first.headers.get("www-authenticate"), first.body.error.code, first.body.id]).toEqual([401, 'Bearer resource_metadata="https://hub.example/.well-known/oauth-protected-resource/mcp", scope="read", error="invalid_token"', 401, undefined]);
  for (let n = 1; n < 30; n++) await wrong();
  expect((await wrong()).status).toBe(429);
  expect((await legacy("sk-something-else", "ping")).status).toBe(429);
  expect(await tryKey(key)).toBe("ok");
});

test("one key can't ask without end", async () => {
  const owner = await setUp();
  await switchOn(owner);
  const [key, other] = [await makeKey(owner), await makeKey(owner)];
  await legacy(key, "ping");
  await env.DB.prepare("UPDATE attempts SET times = 300 WHERE key LIKE 'key:%'").run();
  expect((await legacy(key, "ping")).status).toBe(429);
  expect(await tryKey(other)).toBe("ok");
  await env.DB.prepare("UPDATE attempts SET times = 1000 WHERE key LIKE 'key-address:%'").run();
  expect((await legacy(other, "ping")).status).toBe(429);
});

test("only a key in the header counts here, and it opens nothing else", async () => {
  const owner = await setUp();
  await switchOn(owner);
  const key = await makeKey(owner);
  const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
  const json = { "content-type": "application/json" };
  expect((await send("POST", "/mcp", { ...json, cookie: owner.cookie, origin: "https://hub.example" }, ping)).body.error.data.code).toBe("key_missing");
  expect((await send("POST", `/mcp?key=${key}&access_token=${key}`, json, ping)).status).toBe(401);
  expect((await send("POST", "/mcp", { ...json, "x-api-key": key }, ping)).status).toBe(401);
  expect((await send("POST", "/mcp", { ...json, authorization: `Basic ${key}` }, ping)).body.error.data.code).toBe("key_wrong");
  for (const path of ["/api/assistant", "/api/people", "/api/session"]) {
    const { status, body } = await send("GET", path, { authorization: `Bearer ${key}` });
    expect(path === "/api/session" ? body.person : status, path).toBe(path === "/api/session" ? null : 401);
  }
});
