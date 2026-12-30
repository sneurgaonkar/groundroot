import { env } from "cloudflare:workers";
import { afterEach, expect, test, vi } from "vitest";
import { account, session, user, workspace } from "../../db/schema.ts";
import { audit, auditCount, Browser, db, interrupt, join, OWNER_EMAIL, PASSWORD, SETUP, setUp, tokenIn } from "./test-client.ts";

afterEach(() => void vi.useRealTimers());
const HOUR = 60 * 60_000;
/** Moves the app's clock. Only Date is faked, so that waiting on the database still works. */
function later(ms: number) {
  const now = Date.now();
  vi.useFakeTimers({ toFake: ["Date"], now: now + ms });
}

test("setup makes one owner, signs them in and closes for good", async () => {
  expect((await new Browser().call("setup", { ...SETUP, setupCode: "wrong" })).code).toBe("setup_code_wrong");
  expect(await db.select().from(user)).toHaveLength(0);
  const owner = await setUp();
  expect(await owner.who()).toMatchObject({ role: "owner" });
  expect((await new Browser().call("setup", SETUP)).code).toBe("setup_done");
});

test("two people setting up at the same moment: one wins and nothing of the other is left", async () => {
  const browsers = [new Browser(), new Browser(), new Browser()];
  const answers = await Promise.all(browsers.map((browser, i) => browser.call("setup", { ...SETUP, email: `owner${i}@quillmere.example` })));
  expect(answers.map((answer) => answer.code).sort()).toEqual(["ok", "setup_done", "setup_done"]);
  for (const table of [user, account, workspace, session]) expect(await db.select().from(table)).toHaveLength(1);
  expect(await auditCount("setup")).toBe(1);
  for (const [i, answer] of answers.entries()) expect(Boolean(await browsers[i]!.who())).toBe(answer.status === 200);
});

test("a wrong password and an unknown email get the same answer", async () => {
  await setUp();
  const browser = new Browser();
  const wrong = await browser.signIn(OWNER_EMAIL, "not-the-password");
  const unknown = await browser.signIn("nobody@quillmere.example", "not-the-password");
  const { ref: _a, ...first } = wrong.body.error;
  const { ref: _b, ...second } = unknown.body.error;
  expect(wrong.status).toBe(401);
  expect([unknown.status, second]).toEqual([wrong.status, first]);
  expect(browser.lastCookie).toBe("");
});

test("signing in works whatever the letter case, and the saved session holds no address or browser", async () => {
  await setUp();
  const browser = new Browser();
  expect((await browser.signIn("Maya@Quillmere.example")).status).toBe(200);
  expect(await browser.who()).toMatchObject({ role: "owner" });
  for (const row of await db.select().from(session)) expect([row.ipAddress, row.userAgent]).toEqual([null, null]);
});

test("the cookie is locked down, and plain http is only for the developer's own computer", async () => {
  await setUp();
  const secure = new Browser();
  await secure.signIn();
  expect(secure.lastCookie).toMatch(/^__Host-groundroot-session=/);
  for (const part of [/; HttpOnly/i, /; Secure/i, /; SameSite=Lax/i, /; Path=\//i, /; Max-Age=604800/i]) expect(secure.lastCookie).toMatch(part);
  expect(secure.lastCookie).not.toMatch(/domain/i);

  const local = new Browser("http://localhost:5173");
  await local.signIn();
  expect(local.lastCookie).toMatch(/^groundroot-session=/);
  expect(local.lastCookie).not.toMatch(/secure/i);
  expect(await local.who()).toMatchObject({ role: "owner" });

  const plain = new Browser("http://hub.example");
  await plain.signIn();
  expect(plain.lastCookie).toMatch(/^__Host-.*; Secure/i);
});

test("a changed cookie is worth nothing", async () => {
  const owner = await setUp();
  const [row] = await db.select().from(session);
  const forged = new Browser();
  for (const value of [row!.token, `${row!.token}.${"A".repeat(43)}%3D`, "x"]) {
    forged.cookie = `__Host-groundroot-session=${value}`;
    expect(await forged.who()).toBeNull();
  }
  expect(await owner.who()).not.toBeNull();
});

test("after ten failures the right password is refused too, until the window passes", async () => {
  await setUp();
  // Fixed windows: start at the beginning of one, so the test can't straddle two.
  vi.useFakeTimers({ toFake: ["Date"], now: Math.ceil(Date.now() / (HOUR / 4)) * (HOUR / 4) });
  // A new address each time, so that only the account's own limit counts here.
  const attempt = (i: number, password: string, email = OWNER_EMAIL) => new Browser(undefined, `192.0.2.${i}`).signIn(email, password);
  for (let i = 0; i < 9; i++) expect((await attempt(i, "not-the-password")).code).toBe("sign_in_wrong");
  // Signing in properly doesn't use up a try, and doesn't wipe the count either.
  for (let i = 0; i < 3; i++) expect((await attempt(20 + i, PASSWORD)).status).toBe(200);
  expect((await attempt(9, "not-the-password")).code).toBe("sign_in_wrong");
  expect((await attempt(10, PASSWORD)).code).toBe("too_many_tries");
  expect(await auditCount("sign_in", "refused")).toBe(10);

  for (let i = 0; i < 10; i++) await attempt(30 + i, "x", "nobody@quillmere.example");
  expect((await attempt(50, "x", "nobody@quillmere.example")).code).toBe("too_many_tries");

  later(15 * 60_000);
  expect((await attempt(11, PASSWORD)).status).toBe(200);
});

test("guesses sent all at once can't get past the limit", async () => {
  await setUp();
  vi.useFakeTimers({ toFake: ["Date"], now: Math.ceil(Date.now() / (HOUR / 4)) * (HOUR / 4) });
  const codes = await Promise.all(Array.from({ length: 14 }, async (_, i) => (await new Browser(undefined, `192.0.2.${i}`).signIn(OWNER_EMAIL, "not-the-password")).code));
  expect(codes.filter((code) => code === "sign_in_wrong")).toHaveLength(10);
  expect(codes.filter((code) => code === "too_many_tries")).toHaveLength(4);
});

test("one address can't try many accounts, and others aren't affected", async () => {
  await setUp();
  vi.useFakeTimers({ toFake: ["Date"], now: Math.ceil(Date.now() / (HOUR / 4)) * (HOUR / 4) });
  const guesser = new Browser(undefined, "192.0.2.99");
  for (let i = 0; i < 50; i++) expect((await guesser.signIn(`p${i}@quillmere.example`, "x")).code).toBe("sign_in_wrong");
  expect((await guesser.signIn()).code).toBe("too_many_tries");
  expect((await new Browser(undefined, "192.0.2.98").signIn()).status).toBe(200);
}, 30_000);

test("a session ends after 24 hours without use", async () => {
  const owner = await setUp();
  later(23 * HOUR);
  expect(await owner.who()).not.toBeNull();
  later(23 * HOUR);
  expect(await owner.who()).not.toBeNull();
  later(24 * HOUR);
  expect(await owner.who()).toBeNull();
  expect((await owner.call("people")).code).toBe("signed_out");
  expect(await db.select().from(session)).toHaveLength(0);
});

test("a session ends after 7 days, however much it is used", async () => {
  const owner = await setUp();
  for (let i = 0; i < 8; i++) {
    later(20 * HOUR);
    expect(await owner.who(), `after ${(i + 1) * 20} hours`).not.toBeNull();
  }
  later(8 * HOUR);
  expect(await owner.who()).toBeNull();
});

test("signing out ends this session only, and signing out everywhere ends them all", async () => {
  const first = await setUp();
  const [second, third] = [new Browser(), new Browser()];
  await second.signIn();
  await third.signIn();
  const kept = first.cookie;
  expect((await first.call("signOut")).body).toEqual({ ok: true });
  expect(first.cookie).toBe("");
  first.cookie = kept; // a copy of the cookie doesn't work either
  expect(await first.who()).toBeNull();
  expect(await second.who()).not.toBeNull();
  await second.call("signOutEverywhere");
  expect(await third.who()).toBeNull();
  expect(await db.select().from(session)).toHaveLength(0);
});

test("signing in again replaces the session in this browser", async () => {
  const owner = await setUp();
  const copy = new Browser();
  copy.cookie = owner.cookie;
  await owner.signIn();
  expect(await owner.who()).not.toBeNull();
  expect(await copy.who()).toBeNull();
});

test("changing the password needs the old one, ends other sessions and cancels a waiting reset link", async () => {
  const owner = await setUp();
  const other = new Browser();
  await other.signIn();
  const link = await (await join(owner, "owner")).browser.call("resetLink", {}, { id: (await owner.who())!.id });
  const next = "made-up-password-2";
  expect(await owner.call("changePassword", { current: "wrong", next })).toMatchObject({ code: "password_wrong", status: 400, body: { error: { fields: { current: expect.any(String) } } } });
  expect((await owner.call("changePassword", { current: PASSWORD, next: "short" })).body.error.fields.next).toBe("Use at least 12 characters.");
  expect(await other.who()).not.toBeNull();

  expect((await owner.call("changePassword", { current: PASSWORD, next })).status).toBe(200);
  expect(await owner.who()).not.toBeNull();
  expect(await other.who()).toBeNull();
  expect((await other.signIn()).code).toBe("sign_in_wrong");
  expect((await other.signIn(OWNER_EMAIL, next)).status).toBe(200);
  expect((await new Browser().call("lookUpLink", { token: tokenIn(link.body.url) })).code).toBe("link_dead");
});

test("guessing the current password from an open session is limited", async () => {
  const owner = await setUp();
  vi.useFakeTimers({ toFake: ["Date"], now: Math.ceil(Date.now() / (HOUR / 4)) * (HOUR / 4) });
  for (let i = 0; i < 10; i++) await owner.call("changePassword", { current: "wrong", next: "made-up-password-2" });
  expect((await owner.call("changePassword", { current: PASSWORD, next: "made-up-password-2" })).code).toBe("too_many_tries");
});

test("a sign-in with the old password can't outlive a password change made at the same moment", async () => {
  const owner = await setUp();
  const next = "made-up-password-2";
  const late = new Browser(undefined, undefined, interrupt(/^insert into "session"/i, async () => expect((await owner.call("changePassword", { current: PASSWORD, next })).status).toBe(200)));
  expect((await late.signIn()).code).toBe("sign_in_wrong");
  expect(late.cookie).toBe("");
  expect(await db.select().from(session)).toHaveLength(1);
});

test("a password change can't undo a reset made at the same moment", async () => {
  const owner = await setUp();
  const { browser, id, email } = await join(owner, "reader");
  const reset = await owner.call("resetLink", {}, { id });
  const late = new Browser(undefined, undefined, interrupt(/json\(iif/, () => new Browser().call("acceptLink", { token: tokenIn(reset.body.url), password: "made-up-password-3" })));
  late.cookie = browser.cookie;
  expect((await late.call("changePassword", { current: PASSWORD, next: "made-up-password-2" })).code).toBe("password_moved");
  expect((await new Browser().signIn(email, "made-up-password-3")).status).toBe(200);
});

test("if the audit row can't be saved, nobody is signed in", async () => {
  await setUp();
  await env.DB.exec("CREATE TRIGGER no_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'full'); END;");
  const browser = new Browser();
  expect((await browser.signIn()).code).toBe("internal");
  expect(browser.cookie).toBe("");
  expect((await audit()).filter((row) => row.action === "sign_in")).toEqual([]);
});
