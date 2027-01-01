// Two-step sign-in, mostly from the side of someone trying to get around it.
import { env } from "cloudflare:workers";
import { eq, like } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import runbook from "../../../docs/runbook.md?raw";
import { freshInstall, makeBackup } from "../../ops/test-helpers.ts";
import { restoreBackup } from "../../ops/restore.ts";
import { alerts, attempts, session, twoFactor, user, verification } from "../../db/schema.ts";
import { API } from "../contract.ts";
import { audit, auditCount, Browser, db, freshBackupCode, interrupt, join, joinWithout, newOwner, OWNER_EMAIL, PASSWORD, setUp, tokenIn } from "./test-client.ts";
import { codeFor, stepAt } from "./totp.ts";

const MINUTE = 60_000;
const later = (ms: number) => void vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + ms });
// Starts in the middle of a quarter of an hour and of a half minute, so that no test straddles two.
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: Math.ceil(Date.now() / (15 * MINUTE)) * 15 * MINUTE + 10_000 }));
afterEach(() => void vi.useRealTimers());

const codeNow = (key: string) => codeFor(key, stepAt(Date.now()));
const wrongFor = async (key: string) => { const right = [-1, 0, 1].map((off) => codeFor(key, stepAt(Date.now()) + off)); const all = await Promise.all(right); return ["000000", "111111", "222222", "333333"].find((code) => !all.includes(code))!; };
const waiting = async (email = OWNER_EMAIL, address?: string) => { const browser = new Browser(undefined, address); expect((await browser.password(email)).body).toEqual({ ok: true, codeNeeded: true }); return browser; };
/** Someone who turned it on, a moment before `later` codes are needed. */
async function withTwoSteps(role: "editor" | "reader" = "editor") {
  const owner = await setUp();
  const person = await joinWithout(owner, role);
  const made = await person.browser.turnOnTwoStep();
  later(MINUTE);
  return { owner, ...person, ...made };
}

test("a right password alone opens nothing, whichever way its cookie is sent", async () => {
  await setUp();
  const before = await db.select().from(session);
  const browser = await waiting();
  expect(browser.cookie).toBe("");
  expect(browser.codeCookie).toMatch(/^__Host-groundroot-code=/);
  expect(await db.select().from(session)).toEqual(before);
  expect(await auditCount("sign_in")).toBe(0);

  const asSession = new Browser();
  asSession.cookie = browser.codeCookie.replace("groundroot-code", "groundroot-session");
  for (const caller of [browser, asSession]) {
    expect((await caller.call("session")).body).toMatchObject({ person: null, workspace: null, modules: [] });
    for (const name of ["people", "invite", "startTwoStep", "confirmTwoStep", "turnOffTwoStep", "changePassword", "settings", "resetTwoStep"] as const) expect((await caller.call(name, {}, { id: "x" })).code).toBe("signed_out");
  }
});

test("the cookie between the steps is locked down, lasts 10 minutes, and only the two cookies are ever set", async () => {
  const owner = await newOwner();
  const { key } = await owner.turnOnTwoStep();
  later(MINUTE);
  const browser = await waiting();
  expect(browser.set).toHaveLength(1);
  const [code] = browser.set;
  // Asking to be trusted on this device changes nothing.
  expect((await browser.call("signInCode", { code: await codeNow(key), trustDevice: true })).body).toEqual({ ok: true, backupCodesLeft: null });
  expect(browser.set.map((cookie) => cookie.split("=")[0]).sort()).toEqual(["__Host-groundroot-code", "__Host-groundroot-session"]);
  for (const part of [/; HttpOnly/i, /; Secure/i, /; SameSite=Lax/i, /; Path=\//i, /; Max-Age=600/i]) expect(code).toMatch(part);
  expect([browser.codeCookie, await browser.who()]).toEqual(["", expect.objectContaining({ role: "owner", twoStep: true })]);
  expect((await db.select().from(verification)).filter((row) => row.identifier.startsWith("trust"))).toEqual([]);
  expect((await waiting()).cookie).toBe("");
});

test("a code from the app works once, even in two browsers at the same moment", async () => {
  const owner = await newOwner();
  const { key } = await owner.turnOnTwoStep();
  // Not even the code that finished the setup, while the app still shows it.
  expect((await (await waiting()).call("signInCode", { code: await codeNow(key) })).code).toBe("code_wrong");
  later(MINUTE);
  const code = await codeNow(key);
  const browsers = [await waiting(), await waiting(), await waiting()];
  const answers = await Promise.all(browsers.map((browser) => browser.call("signInCode", { code })));
  expect(answers.map((answer) => answer.code).sort()).toEqual(["code_wrong", "code_wrong", "ok"]);
  expect((await Promise.all(browsers.map((browser) => browser.who()))).filter(Boolean)).toHaveLength(1);
  expect((await (await waiting()).call("signInCode", { code: ` ${code.slice(0, 3)} ${code.slice(3)}` })).code).toBe("code_wrong");
  later(MINUTE);
  expect((await (await waiting()).call("signInCode", { code: (await codeNow(key)).replace(/(...)/, "$1 ") })).status).toBe(200);
});

test("a backup code works once, also when two browsers race for it, and typing it is forgiving", async () => {
  const owner = await newOwner();
  const { backupCodes } = await owner.turnOnTwoStep();
  expect(new Set(backupCodes).size).toBe(10);
  for (const code of backupCodes) expect(code).toMatch(/^[a-z2-7]{5}-[a-z2-7]{5}$/);
  const browsers = [await waiting(), await waiting()];
  const answers = await Promise.all(browsers.map((browser) => browser.call("signInCode", { code: backupCodes[0] })));
  expect(answers.map((answer) => answer.code).sort()).toEqual(["code_wrong", "ok"]);
  expect(answers.find((answer) => answer.status === 200)!.body.backupCodesLeft).toBe(9);
  expect((await (await waiting()).call("signInCode", { code: backupCodes[0] })).code).toBe("code_wrong");
  const typed = await (await waiting()).call("signInCode", { code: ` ${backupCodes[1]!.toUpperCase().replace("-", " ")} ` });
  expect(typed.body).toEqual({ ok: true, backupCodesLeft: 8 });
});

test("two requests from one browser with one backup code start one session", async () => {
  const owner = await newOwner();
  const { backupCodes } = await owner.turnOnTwoStep();
  const browser = await waiting();
  const twin = new Browser();
  twin.codeCookie = browser.codeCookie;
  const answers = await Promise.all([browser, twin].map((one) => one.call("signInCode", { code: backupCodes[0] })));
  expect(answers.filter((answer) => answer.status === 200)).toHaveLength(1);
  expect(await db.select().from(session)).toHaveLength(2);
});

test("the state between the steps is used once, runs out, and can't be made up or moved", async () => {
  await setUp();
  const first = await waiting();
  const copy = new Browser();
  copy.codeCookie = first.codeCookie;
  expect((await first.call("signInCode", { code: await freshBackupCode(OWNER_EMAIL) })).status).toBe(200);
  expect((await copy.call("signInCode", { code: await freshBackupCode(OWNER_EMAIL) })).code).toBe("code_step_over");

  const second = await waiting();
  const forged = new Browser();
  forged.codeCookie = `${second.codeCookie.split(".")[0]}.${"A".repeat(43)}%3D`;
  expect((await forged.call("signInCode", { code: await freshBackupCode(OWNER_EMAIL) })).code).toBe("code_step_over");
  expect((await new Browser().call("signInCode", { code: await freshBackupCode(OWNER_EMAIL) })).code).toBe("code_step_over");
  later(10 * MINUTE);
  expect((await second.call("signInCode", { code: await freshBackupCode(OWNER_EMAIL) })).code).toBe("code_step_over");
});

test("guessing codes stops after ten, from however many addresses, and is written down", async () => {
  const owner = await newOwner();
  const { key } = await owner.turnOnTwoStep();
  later(MINUTE);
  const wrong = await wrongFor(key);
  const guess = async (i: number, code: string) => (await (await waiting(OWNER_EMAIL, `192.0.2.${i}`)).call("signInCode", { code })).code;
  // Each guess has a new address and a fresh first step, and they arrive all at once.
  const guessers: Browser[] = [];
  for (let i = 0; i < 14; i++) guessers.push(await waiting(OWNER_EMAIL, `192.0.2.${i}`));
  const codes = await Promise.all(guessers.map(async (one) => (await one.call("signInCode", { code: wrong })).code));
  expect([codes.filter((code) => code === "code_wrong").length, codes.filter((code) => code === "too_many_tries").length]).toEqual([10, 4]);
  expect(await guess(50, await codeNow(key))).toBe("too_many_tries");
  expect(await guess(51, await freshBackupCode(OWNER_EMAIL))).toBe("too_many_tries");
  expect(await auditCount("sign_in", "refused")).toBe(10);
  later(15 * MINUTE);
  expect(await guess(52, await codeNow(key))).toBe("ok");
});

test("thirty wrong codes end the day's guessing, and a new password by reset link starts over", async () => {
  const owner = await setUp();
  const { id, email } = await join(owner, "editor");
  vi.useFakeTimers({ toFake: ["Date"], now: Math.ceil(Date.now() / (24 * 60 * MINUTE)) * 24 * 60 * MINUTE + 10_000 });
  const guess = async (code: string) => (await (await waiting(email)).call("signInCode", { code })).code;
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 10; i++) expect(await guess("zzzzz-zzzzz")).toBe("code_wrong");
    // A right code gives its own try back, and no other.
    later(15 * MINUTE);
  }
  expect(await guess(await freshBackupCode(email))).toBe("codes_spent");
  const again = await setUpAgain(owner);
  const { body } = await again.call("resetLink", {}, { id });
  const fresh = new Browser();
  expect((await fresh.call("acceptLink", { token: tokenIn(body.url), password: PASSWORD })).body.codeNeeded).toBe(true);
  expect((await fresh.call("signInCode", { code: await freshBackupCode(email) })).status).toBe(200);
}, 60_000);
/** The clock moved past the end of the owner's session. */
async function setUpAgain(owner: Browser) { await owner.signIn(); return owner; }

test("one address can't try codes without end", async () => {
  await setUp();
  const guesser = new Browser(undefined, "192.0.2.99");
  for (let i = 0; i < 50; i++) expect((await guesser.call("signInCode", { code: "123456" })).code).toBe("code_step_over");
  expect((await guesser.call("signInCode", { code: "123456" })).code).toBe("too_many_tries");
});

test("someone without the password can't use up a person's tries", async () => {
  const owner = await setUp();
  const { browser } = await join(owner, "editor");
  for (let i = 0; i < 12; i++) await new Browser(undefined, `192.0.2.${i}`).signIn(OWNER_EMAIL, "not-the-password");
  for (let i = 0; i < 12; i++) await new Browser(undefined, `192.0.2.${i}`).call("signInCode", { code: "123456" });
  // An open session without the password can't either.
  const stolen = new Browser();
  stolen.cookie = owner.cookie;
  for (let i = 0; i < 12; i++) expect((await stolen.call("newBackupCodes", { password: "not-the-password", code: "123456" })).code).toMatch(/^(password_wrong|too_many_tries)$/);
  await browser.call("resetTwoStep", {}, { id: (await owner.who())!.id });
  expect(await db.select().from(attempts).where(like(attempts.key, "code:account:%"))).toEqual([]);
});

test("a reset link sets the password and still asks for the code", async () => {
  const owner = await setUp();
  const { id, email, browser } = await join(owner, "owner");
  const { body } = await owner.call("resetLink", {}, { id });
  const fresh = new Browser();
  expect((await fresh.call("acceptLink", { token: tokenIn(body.url), password: "made-up-password-2" })).body).toEqual({ ok: true, codeNeeded: true });
  expect([fresh.cookie, await fresh.who(), await browser.who()]).toEqual(["", null, null]);
  expect((await fresh.call("signInCode", { code: await freshBackupCode(email) })).status).toBe(200);
  expect(await fresh.who()).toMatchObject({ id, role: "owner" });
});

test("a new password ends a sign-in that waits for its code, also when both happen at once", async () => {
  const { owner, id, email, browser } = await withTwoSteps();
  const early = await waiting(email);
  const next = "made-up-password-2";
  expect((await browser.call("changePassword", { current: PASSWORD, next })).status).toBe(200);
  expect((await early.call("signInCode", { code: await freshBackupCode(email) })).code).toBe("code_step_over");

  const { body } = await owner.call("resetLink", {}, { id });
  const code = await freshBackupCode(email);
  const late = new Browser(undefined, undefined, interrupt(/^insert into "session"/i, () => new Browser().call("acceptLink", { token: tokenIn(body.url), password: "made-up-password-3" })));
  const half = new Browser();
  await half.password(email, next);
  late.codeCookie = half.codeCookie;
  expect((await late.call("signInCode", { code })).code).toBe("code_step_over");
  expect(late.cookie).toBe("");
  expect(await db.select().from(session).where(eq(session.userId, id))).toEqual([]);
});

test("turning it on ends the other sessions, and one that is starting with the password alone", async () => {
  const owner = await setUp();
  const { browser, email, id } = await joinWithout(owner, "editor");
  const other = new Browser();
  await other.signIn(email);
  const late = new Browser(undefined, undefined, interrupt(/^insert into "session"/i, () => browser.turnOnTwoStep()));
  expect((await late.password(email)).code).toBe("code_step_over");
  expect([await late.who(), await other.who()]).toEqual([null, null]);
  expect(await browser.who()).toMatchObject({ id, twoStep: true });
  expect(await db.select().from(session).where(eq(session.userId, id))).toHaveLength(1);
});

test("setting up needs the password and a right code, and saves nothing before that", async () => {
  const owner = await newOwner();
  expect((await owner.call("startTwoStep", { password: "not-the-password" })).body.error).toMatchObject({ code: "password_wrong", fields: { password: expect.any(String) } });
  const { body } = await owner.call("startTwoStep", { password: PASSWORD });
  expect(API.startTwoStep.returns.parse(body)).toEqual(body);
  expect(body.sealed).not.toContain(body.key);
  expect((await owner.call("confirmTwoStep", { sealed: body.sealed, code: await wrongFor(body.key) })).code).toBe("code_wrong");
  expect([await db.select().from(twoFactor), (await owner.who())]).toEqual([[], expect.objectContaining({ twoStep: false })]);
  expect((await new Browser().password()).body.codeNeeded).toBe(false);
  expect(await auditCount("two_step.on", "refused")).toBe(1);
});

test("a started setup belongs to one session, runs out, and finishes once", async () => {
  const owner = await setUp();
  const editor = await joinWithout(owner, "editor");
  const start = async () => (await editor.browser.call("startTwoStep", { password: PASSWORD })).body;
  const confirm = async (browser: Browser, { sealed, key }: { sealed: string; key: string }) => (await browser.call("confirmTwoStep", { sealed, code: await codeNow(key) })).code;
  const other = new Browser();
  await other.signIn(editor.email);
  const [first, second, late] = [await start(), await start(), await start()];
  expect([await confirm(other, first), await confirm(owner, first)]).toEqual(["set_up_over", "set_up_over"]);
  expect((await editor.browser.call("confirmTwoStep", { sealed: "made-up", code: "123456" })).code).toBe("set_up_over");
  const answers = await Promise.all([confirm(editor.browser, first), confirm(editor.browser, first), confirm(editor.browser, second)]);
  expect(answers.filter((code) => code === "ok")).toHaveLength(1);
  expect(await db.select().from(twoFactor).where(eq(twoFactor.userId, editor.id))).toHaveLength(1);
  later(15 * MINUTE);
  expect(await confirm(editor.browser, late)).toBe("set_up_over");
});

test("a new phone needs a code from the old one, which works until the new one does", async () => {
  const owner = await newOwner();
  const old = await owner.turnOnTwoStep();
  later(MINUTE);
  expect((await owner.call("startTwoStep", { password: PASSWORD })).body.error.fields).toEqual({ code: "Enter a code." });
  expect((await owner.call("startTwoStep", { password: PASSWORD, code: await wrongFor(old.key) })).code).toBe("code_wrong");
  const { body } = await owner.call("startTwoStep", { password: PASSWORD, code: old.backupCodes[0] });
  expect((await (await waiting()).call("signInCode", { code: await codeNow(old.key) })).status).toBe(200);
  later(MINUTE);
  expect((await owner.call("confirmTwoStep", { sealed: body.sealed, code: await codeNow(body.key) })).status).toBe(200);
  later(MINUTE);
  for (const code of [await codeNow(old.key), old.backupCodes[1]]) expect((await (await waiting()).call("signInCode", { code })).code).toBe("code_wrong");
  expect((await (await waiting()).call("signInCode", { code: await codeNow(body.key) })).status).toBe(200);
});

test("new backup codes need the password and a code, and end the old ones", async () => {
  const { browser, email, key, backupCodes: old } = await withTwoSteps();
  expect((await browser.call("newBackupCodes", { password: "not-the-password", code: await codeNow(key) })).code).toBe("password_wrong");
  expect((await browser.call("newBackupCodes", { password: PASSWORD, code: await wrongFor(key) })).code).toBe("code_wrong");
  const { body, status } = await browser.call("newBackupCodes", { password: PASSWORD, code: await codeNow(key) });
  expect([status, body.backupCodes.length]).toEqual([200, 10]);
  expect((await (await waiting(email)).call("signInCode", { code: old[0] })).code).toBe("code_wrong");
  expect((await (await waiting(email)).call("signInCode", { code: body.backupCodes[0] })).status).toBe(200);
  expect([await auditCount("two_step.codes"), await auditCount("two_step.codes", "refused")]).toEqual([1, 2]);
});

test("turning it off needs the password and a code, and ends the other sessions", async () => {
  const { browser, email, id, key } = await withTwoSteps("reader");
  const other = new Browser();
  await other.signIn(email);
  expect((await browser.call("turnOffTwoStep", { password: "not-the-password", code: await codeNow(key) })).code).toBe("password_wrong");
  expect((await browser.call("turnOffTwoStep", { password: PASSWORD, code: await wrongFor(key) })).code).toBe("code_wrong");
  expect((await browser.call("turnOffTwoStep", { password: PASSWORD, code: await codeNow(key) })).status).toBe(200);
  expect([await other.who(), await browser.who()]).toEqual([null, expect.objectContaining({ id, twoStep: false })]);
  expect((await new Browser().password(email)).body.codeNeeded).toBe(false);
  expect((await browser.call("turnOffTwoStep", { password: PASSWORD, code: "123456" })).code).toBe("two_step_off");
  expect(await auditCount("two_step.off")).toBe(1);
});

test("no owner or editor can turn it off, the only one or not, nor someone who becomes one at that moment", async () => {
  const { owner, id, browser, key } = await withTwoSteps("reader");
  const code = await freshBackupCode(OWNER_EMAIL);
  expect((await owner.call("turnOffTwoStep", { password: PASSWORD, code })).code).toBe("two_step_required");
  expect(await owner.who()).toMatchObject({ twoStep: true });
  for (const role of ["editor", "owner"] as const) {
    await db.update(user).set({ role: "reader" }).where(eq(user.id, id));
    later(MINUTE);
    const late = new Browser(undefined, undefined, interrupt(/json\(iif/, () => db.update(user).set({ role }).where(eq(user.id, id))));
    late.cookie = browser.cookie;
    expect((await late.call("turnOffTwoStep", { password: PASSWORD, code: await codeNow(key) })).code).toBe("two_step_required");
    expect(await browser.who()).toMatchObject({ role, twoStep: true });
    later(MINUTE);
    expect((await browser.call("turnOffTwoStep", { password: PASSWORD, code: await codeNow(key) })).code).toBe("two_step_required");
  }
});

test("every way to become an editor leads to setting it up first, and a reader may go without", async () => {
  const owner = await setUp();
  const { browser, email, id } = await joinWithout(owner, "editor");
  expect((await browser.call("session")).body).toMatchObject({ person: { role: "editor", twoStep: false }, modules: [] });
  expect((await browser.call("sessions")).code).toBe("two_step_needed");
  await browser.turnOnTwoStep();
  expect((await browser.call("sessions")).status).toBe(200);
  // Without it again, as after an owner's reset.
  await owner.call("resetTwoStep", {}, { id });
  const back = new Browser();
  expect((await back.password(email)).body.codeNeeded).toBe(false);
  expect((await back.call("sessions")).code).toBe("two_step_needed");

  const reader = await join(owner, "reader");
  expect((await reader.browser.call("sessions")).status).toBe(200);
  await owner.call("changeRole", { role: "editor" }, { id: reader.id });
  expect((await reader.browser.call("sessions")).code).toBe("two_step_needed");
});

test("every way to become an owner leads to setting it up first", async () => {
  const first = await newOwner();
  const session = await first.call("session");
  expect(API.session.returns.parse(session.body)).toMatchObject({ person: { role: "owner", twoStep: false }, modules: [], sampleLoaded: false, sampleMixed: false });
  expect((await first.call("people")).code).toBe("two_step_needed");
  await first.turnOnTwoStep();
  expect((await first.call("people")).status).toBe(200);

  const token = tokenIn((await first.call("invite", { email: "kim@quillmere.example", role: "owner" })).body.url);
  const invited = new Browser();
  await invited.call("acceptLink", { token, name: "Kim", password: PASSWORD });
  expect((await invited.call("people")).code).toBe("two_step_needed");
  expect((await invited.call("invite", { email: "lee@quillmere.example", role: "owner" })).code).toBe("two_step_needed");

  // Promoted while signed in, without and with it.
  const { browser, id } = await joinWithout(first, "editor");
  await first.call("changeRole", { role: "owner" }, { id });
  expect((await browser.call("people")).code).toBe("two_step_needed");
  await browser.turnOnTwoStep();
  expect((await browser.call("people")).status).toBe(200);
  const reader = await join(first, "reader");
  await reader.browser.turnOnTwoStep();
  await first.call("changeRole", { role: "owner" }, { id: reader.id });
  expect((await reader.browser.call("people")).status).toBe(200);
});

test("another owner's reset ends every session, opens an alert and is written down", async () => {
  const owner = await setUp();
  const me = (await owner.who())!.id;
  const { browser, email, id } = await join(owner, "owner");
  const half = await waiting(email);
  const old = browser.cookie;
  expect((await owner.call("resetTwoStep", {}, { id })).status).toBe(200);
  browser.cookie = old;
  expect((await browser.call("people")).code).toBe("signed_out");
  expect((await half.call("signInCode", { code: "123456" })).code).toBe("code_step_over");
  expect(await db.select().from(twoFactor).where(eq(twoFactor.userId, id))).toEqual([]);
  expect((await audit()).filter((row) => row.action === "two_step.reset")).toEqual([{ action: "two_step.reset", result: "ok", actorId: me, targetId: id }]);
  expect((await db.select().from(alerts)).filter((alert) => alert.kind === "two_step_reset")).toMatchObject([{ subject: id, closedAt: null }]);
  // They come back with the password, and set it up anew before anything else.
  expect((await browser.password(email)).body.codeNeeded).toBe(false);
  expect((await browser.call("people")).code).toBe("two_step_needed");
  // Twice does nothing more.
  expect((await owner.call("resetTwoStep", {}, { id })).status).toBe(200);
  expect(await auditCount("two_step.reset")).toBe(1);
  expect((await owner.call("resetTwoStep", {}, { id: "nobody" })).code).toBe("not_found");
});

test("nobody can reset their own, and only an owner someone else's", async () => {
  const { owner, id, browser } = await withTwoSteps();
  const me = (await owner.who())!.id;
  expect((await owner.call("resetTwoStep", {}, { id: me })).code).toBe("two_step_self");
  expect((await browser.call("resetTwoStep", {}, { id: me })).code).toBe("no_access");
  expect((await browser.call("resetTwoStep", {}, { id })).code).toBe("no_access");
  const second = await join(owner, "owner");
  const late = new Browser(undefined, undefined, interrupt(/json\(iif/, () => db.update(user).set({ role: "reader" }).where(eq(user.id, second.id))));
  late.cookie = second.browser.cookie;
  expect((await late.call("resetTwoStep", {}, { id: me })).code).toBe("no_access");
  expect(await db.select().from(twoFactor)).toHaveLength(3);
});

test("the key and the codes are saved encrypted, and never logged", async () => {
  const lines: string[] = [];
  const spies = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation((...args) => void lines.push(args.map(String).join(" "))));
  const owner = await newOwner();
  const { key, backupCodes } = await owner.turnOnTwoStep();
  later(MINUTE);
  const [code, wrong] = [await codeNow(key), await wrongFor(key)];
  const browser = await waiting();
  await browser.call("signInCode", { code: wrong });
  await browser.call("signInCode", { code });
  spies.forEach((spy) => spy.mockRestore());
  expect(lines.length).toBeGreaterThan(5);
  const tables = await Promise.all(["two_factor", "verification", "audit_events", "attempts", "app_errors"].map(async (name) => (await env.DB.prepare(`SELECT * FROM ${name}`).all()).results));
  const everything = JSON.stringify([tables, lines]);
  // Nor does a person's address reach the logs.
  expect(lines.join().toLowerCase()).not.toContain(OWNER_EMAIL.toLowerCase());
  for (const text of [key, ...backupCodes, `"${code}"`, `:${code}`, `"${wrong}"`]) expect(everything).not.toContain(text);
});

test("if the audit row can't be saved, the right code signs nobody in and turning it on changes nothing", async () => {
  const owner = await setUp();
  const { browser } = await joinWithout(owner, "editor");
  const { body } = await browser.call("startTwoStep", { password: PASSWORD });
  const half = await waiting();
  const code = await freshBackupCode(OWNER_EMAIL);
  await env.DB.exec("CREATE TRIGGER no_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'full'); END;");
  expect((await half.call("signInCode", { code })).code).toBe("internal");
  expect(half.cookie).toBe("");
  expect((await browser.call("confirmTwoStep", { sealed: body.sealed, code: await codeNow(body.key) })).code).toBe("internal");
  expect(await browser.who()).toMatchObject({ twoStep: false });
});

test("it still works after a backup is restored, and an owner from before it sets it up", async () => {
  const owner = await newOwner();
  const { key, backupCodes } = await owner.turnOnTwoStep();
  const { email } = await joinWithout(owner, "editor");
  await db.update(user).set({ role: "owner" }).where(eq(user.email, email));
  const file = await makeBackup();
  await freshInstall();
  await restoreBackup(env, new Response(file).body!, null);
  later(MINUTE);
  expect((await (await waiting()).call("signInCode", { code: await codeNow(key) })).status).toBe(200);
  expect((await (await waiting()).call("signInCode", { code: backupCodes[3] })).status).toBe(200);
  const before = new Browser();
  expect((await before.password(email)).body.codeNeeded).toBe(false);
  expect((await before.call("people")).code).toBe("two_step_needed");
});

test("with another encryption password nobody skips the step, and the runbook's lines let one person back in", async () => {
  const owner = await newOwner();
  const { key } = await owner.turnOnTwoStep();
  later(MINUTE);
  const changed = { ...env, ENCRYPTION_SECRET: "another-made-up-secret-that-is-long-enough" } as Env;
  const browser = new Browser(undefined, undefined, changed);
  expect((await browser.password()).body.codeNeeded).toBe(true);
  expect(await browser.call("signInCode", { code: await codeNow(key) })).toMatchObject({ status: 503, code: "two_step_unreadable" });
  expect(browser.cookie).toBe("");

  const block = runbook.split("\n## ").find((part) => part.startsWith("I lost my phone"))!.match(/```sql\n([^`]+)```/)![1]!;
  const lines = block.replaceAll("you@company.example", OWNER_EMAIL).split(";").map((line) => line.trim()).filter(Boolean);
  expect(lines).toHaveLength(4);
  for (const line of lines) await env.DB.prepare(line).run();
  expect(await owner.who()).toBeNull();
  expect((await browser.password()).body.codeNeeded).toBe(false);
  expect((await browser.call("people")).code).toBe("two_step_needed");
  await browser.turnOnTwoStep();
  expect((await browser.call("people")).status).toBe(200);
  expect(await auditCount("two_step.reset")).toBe(1);
});
