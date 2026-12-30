// Seeing and ending sessions, and what a copied cookie or an open screen is still good for.
import { eq } from "drizzle-orm";
import { afterEach, expect, test, vi } from "vitest";
import { API } from "../contract.ts";
import { invites, session } from "../../db/schema.ts";
import { auditCount, Browser, db, interrupt, join, PASSWORD, setUp } from "./test-client.ts";
import { codeFor, stepAt } from "./totp.ts";

afterEach(() => void vi.useRealTimers());
const HOUR = 60 * 60_000;
const later = (ms: number) => void vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + ms });
const NEXT = "made-up-password-2";
const listOf = async (browser: Browser) => API.sessions.returns.parse((await browser.call("sessions")).body).sessions;
const copyOf = (browser: Browser) => { const copy = new Browser(); copy.cookie = browser.cookie; return copy; };

test("you see your own sessions, newest use first, and never someone else's", async () => {
  const owner = await setUp();
  const { browser: reader } = await join(owner, "reader");
  later(HOUR);
  const laptop = new Browser();
  await laptop.signIn();
  const list = await listOf(laptop);
  expect(list.map(({ here }) => here)).toEqual([true, false]);
  expect(Date.parse(list[0]!.lastUsedAt) - Date.parse(list[1]!.lastUsedAt)).toBeGreaterThan(HOUR - 60_000);
  expect((await listOf(reader)).map(({ here }) => here)).toEqual([true]);
  // One that ran out isn't signed in, even before its row is tidied away.
  later(23.5 * HOUR);
  expect((await listOf(laptop)).map(({ here }) => here)).toEqual([true]);
});

test("ending one session needs the password, and leaves the others", async () => {
  const owner = await setUp();
  const [laptop, phone] = [new Browser(), new Browser()];
  await laptop.signIn();
  const old = (await listOf(laptop)).find(({ here }) => here)!.id;
  await phone.signIn();
  expect((await owner.call("endSession", { password: "not-the-password" }, { id: old })).code).toBe("password_wrong");
  expect(await laptop.who()).not.toBeNull();
  // Asking twice, as after a lost answer, is fine and is written down once.
  for (let i = 0; i < 2; i++) expect((await owner.call("endSession", { password: PASSWORD }, { id: old })).body).toEqual({ ok: true });
  expect(await laptop.who()).toBeNull();
  expect(await phone.who()).not.toBeNull();
  expect([await auditCount("session.end"), await auditCount("session.end", "refused")]).toEqual([1, 1]);
});

test("someone else's session can't be ended, or told apart from one that doesn't exist", async () => {
  const owner = await setUp();
  const { browser: reader } = await join(owner, "reader");
  const { id } = (await listOf(owner))[0]!;
  const [real, made] = [await reader.call("endSession", { password: PASSWORD }, { id }), await reader.call("endSession", { password: PASSWORD }, { id: "nothing" })];
  expect([real.status, real.body]).toEqual([made.status, made.body]);
  expect(await owner.who()).not.toBeNull();
  expect(await auditCount("session.end")).toBe(0);
});

test("an owner signs someone out everywhere, also in the middle of signing in", async () => {
  const owner = await setUp();
  const { browser: editor, id, email } = await join(owner, "editor");
  await editor.turnOnTwoStep();
  const half = new Browser();
  await half.password(email);
  expect((await owner.call("endPersonSessions", {}, { id: "nobody" })).code).toBe("not_found");
  expect((await owner.call("endPersonSessions", {}, { id })).body).toEqual({ ok: true });
  expect(await editor.who()).toBeNull();
  expect((await half.call("signInCode", { code: "aaaaa-bbbbb" })).code).toBe("code_step_over");
  expect(await owner.who()).not.toBeNull();
  expect(await auditCount("person.sign_out")).toBe(1);
  expect((await editor.signIn(email)).status).toBe(200);
});

test("an owner whose role was just taken away can't do it any more", async () => {
  const owner = await setUp();
  const second = await join(owner, "owner");
  const { id, browser } = await join(owner, "reader");
  const late = new Browser(undefined, undefined, interrupt(/json\(iif/, () => owner.call("changeRole", { role: "reader" }, { id: second.id })));
  late.cookie = second.browser.cookie;
  expect((await late.call("endPersonSessions", {}, { id })).code).toBe("no_access");
  expect(await browser.who()).not.toBeNull();
});

test("after a new password a copied cookie is worthless, and this browser stays signed in", async () => {
  const owner = await setUp();
  const copy = copyOf(owner);
  expect(await copy.who()).not.toBeNull();
  expect((await owner.call("changePassword", { current: "not-the-password", next: NEXT })).code).toBe("password_wrong");
  expect(await copy.who()).not.toBeNull();
  expect((await owner.call("changePassword", { current: PASSWORD, next: NEXT })).status).toBe(200);
  expect(owner.set).toHaveLength(1);
  for (const part of [/^__Host-groundroot-session=/, /; HttpOnly/, /; Secure/, /; SameSite=Lax/, /; Path=\/;/, /; Max-Age=604800/]) expect(owner.set[0]).toMatch(part);
  expect(await copy.who()).toBeNull();
  expect(await owner.who()).toMatchObject({ role: "owner" });
  expect(await db.select().from(session)).toHaveLength(1);
});

test("the same goes for turning two-step sign-in on, moving it, and turning it off", async () => {
  const owner = await setUp();
  const { browser: editor } = await join(owner, "editor");
  let copy = copyOf(editor);
  const { backupCodes } = await editor.turnOnTwoStep();
  expect([await copy.who(), (await editor.who())?.role]).toEqual([null, "editor"]);
  copy = copyOf(editor);
  const { body: { key, sealed } } = await editor.call("startTwoStep", { password: PASSWORD, code: backupCodes[0] });
  const moved = await editor.call("confirmTwoStep", { sealed, code: await codeFor(key, stepAt(Date.now())) });
  expect([await copy.who(), (await editor.who())?.role]).toEqual([null, "editor"]);
  copy = copyOf(editor);
  expect((await editor.call("turnOffTwoStep", { password: PASSWORD, code: moved.body.backupCodes[0] })).status).toBe(200);
  expect([await copy.who(), (await editor.who())?.role]).toEqual([null, "editor"]);
});

test("a stolen owner session can't make a reset link for itself, but another owner can", async () => {
  const owner = await setUp();
  const { id } = (await owner.who())!;
  expect(await owner.call("resetLink", {}, { id })).toMatchObject({ status: 409, code: "reset_self" });
  expect(await db.select().from(invites).where(eq(invites.purpose, "reset"))).toHaveLength(0);
  const { browser: second } = await join(owner, "owner");
  expect((await second.call("resetLink", {}, { id })).status).toBe(200);
});
