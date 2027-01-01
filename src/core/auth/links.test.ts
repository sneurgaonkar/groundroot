import { eq } from "drizzle-orm";
import { env } from "cloudflare:workers";
import { afterEach, expect, test, vi } from "vitest";
import { account, invites, session, user } from "../../db/schema.ts";
import { auditCount, Browser, db, join, PASSWORD, setUp, tokenIn } from "./test-client.ts";

afterEach(() => void vi.useRealTimers());
const HOUR = 60 * 60_000;
const later = (ms: number) => void vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + ms });
const KIM = "kim@quillmere.example";
const accept = (token: string, name?: string, password = PASSWORD) => new Browser().call("acceptLink", { token, name, password });

test("an invite link shows who it is for, makes the account and signs them in", async () => {
  const owner = await setUp();
  const { body } = await owner.call("invite", { email: "Kim@Quillmere.example", role: "editor" });
  expect(body.url).toMatch(/^https:\/\/hub\.example\/invite#[\w-]{43}$/);
  expect(Math.round((Date.parse(body.expiresAt) - Date.now()) / HOUR)).toBe(7 * 24);
  const token = tokenIn(body.url);
  expect(JSON.stringify((await env.DB.prepare("SELECT * FROM invites").all()).results)).not.toContain(token);

  const kim = new Browser();
  expect((await kim.call("lookUpLink", { token })).body).toEqual({ purpose: "invite", email: KIM, role: "editor", workspaceName: "Quillmere Shifts" });
  expect((await kim.call("acceptLink", { token, password: PASSWORD })).body.error).toMatchObject({ code: "bad_input", fields: { name: "Enter a name." } });
  expect((await kim.call("acceptLink", { token, name: "Kim", password: PASSWORD })).status).toBe(200);
  expect(await kim.who()).toMatchObject({ email: KIM, name: "Kim", role: "editor" });
  expect((await owner.call("people")).body.invites).toEqual([]);
});

test("one invite used many times at once makes one account", async () => {
  const owner = await setUp();
  const token = tokenIn((await owner.call("invite", { email: KIM, role: "reader" })).body.url);
  const codes = (await Promise.all([1, 2, 3, 4].map((n) => accept(token, `Kim ${n}`)))).map((answer) => answer.code);
  expect(codes.sort()).toEqual(["link_dead", "link_dead", "link_dead", "ok"]);
  expect(await db.select().from(user).where(eq(user.email, KIM))).toHaveLength(1);
  expect(await db.select().from(account)).toHaveLength(2);
  expect(await auditCount("invite.accept")).toBe(1);
});

test("one reset link used twice at once sets one password", async () => {
  const owner = await setUp();
  const { id, email } = await join(owner, "reader");
  const token = tokenIn((await owner.call("resetLink", {}, { id })).body.url);
  const passwords = ["made-up-password-a", "made-up-password-b"];
  const codes = (await Promise.all(passwords.map((password) => accept(token, undefined, password)))).map((answer) => answer.code);
  expect([...codes].sort()).toEqual(["link_dead", "ok"]);
  expect((await new Browser().signIn(email, passwords[codes.indexOf("ok")])).status).toBe(200);
  expect((await new Browser().signIn(email, passwords[codes.indexOf("link_dead")])).code).toBe("sign_in_wrong");
  expect(await auditCount("password.reset")).toBe(1);
});

test("a reset link lasts 24 hours and ends every session of that person", async () => {
  const owner = await setUp();
  const { id, browser } = await join(owner, "reader");
  const { body } = await owner.call("resetLink", {}, { id });
  expect(body.url).toMatch(/^https:\/\/hub\.example\/reset#/);
  expect(Math.round((Date.parse(body.expiresAt) - Date.now()) / HOUR)).toBe(24);
  expect(await browser.who()).not.toBeNull();
  const fresh = new Browser();
  expect((await fresh.call("acceptLink", { token: tokenIn(body.url), password: "made-up-password-2" })).status).toBe(200);
  expect(await fresh.who()).toMatchObject({ id });
  expect(await browser.who()).toBeNull();
  expect(await db.select().from(session).where(eq(session.userId, id))).toHaveLength(1);
});

test("used, replaced, canceled, expired and made-up links all get the same answer", async () => {
  const owner = await setUp();
  const invite = async (email: string) => tokenIn((await owner.call("invite", { email, role: "reader" })).body.url);
  const used = await invite("used@quillmere.example");
  await accept(used, "Used");
  const replaced = await invite(KIM);
  const current = await invite(KIM);
  const canceled = await invite("canceled@quillmere.example");
  const open = (await owner.call("people")).body.invites as { id: string; email: string }[];
  expect(open.filter((row) => row.email === KIM)).toHaveLength(1);
  await owner.call("cancelInvite", {}, { id: open.find((row) => row.email.startsWith("canceled"))!.id });

  const answers: unknown[] = [];
  for (const token of [used, replaced, canceled, "A".repeat(43)]) {
    for (const answer of [await new Browser().call("lookUpLink", { token }), await accept(token, "Kim")]) {
      const { ref: _, ...error } = answer.body.error;
      answers.push({ status: answer.status, error });
    }
  }
  later(7 * 24 * HOUR);
  const { ref: _, ...error } = (await accept(current, "Kim")).body.error;
  answers.push({ status: 404, error });
  expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
  expect(error.code).toBe("link_dead");
});

test("an invite still works just before seven days, and a reset stops at 24 hours", async () => {
  const owner = await setUp();
  const { id } = await join(owner, "editor");
  const reset = tokenIn((await owner.call("resetLink", {}, { id })).body.url);
  const invite = tokenIn((await owner.call("invite", { email: KIM, role: "reader" })).body.url);
  later(24 * HOUR);
  expect((await accept(reset)).code).toBe("link_dead");
  later(6 * 24 * HOUR - 60_000);
  expect((await accept(invite, "Kim")).status).toBe(200);
});

test("someone who already has an account can't be invited, even by a link that was waiting", async () => {
  const owner = await setUp();
  const { email } = await join(owner, "reader");
  const refused = await owner.call("invite", { email, role: "owner" });
  expect(refused).toMatchObject({ status: 409, code: "already_member" });
  expect(await db.select().from(invites).where(eq(invites.role, "owner"))).toHaveLength(0);

  const token = tokenIn((await owner.call("invite", { email: KIM, role: "reader" })).body.url);
  await db.insert(user).values({ id: "restored", name: "Kim", email: KIM });
  expect((await accept(token, "Kim")).code).toBe("already_member");
});

test("guessing at links is limited", async () => {
  await setUp();
  vi.useFakeTimers({ toFake: ["Date"], now: Math.ceil(Date.now() / (HOUR / 4)) * (HOUR / 4) });
  const guesser = new Browser(undefined, "192.0.2.77");
  for (let i = 0; i < 30; i++) expect((await guesser.call("lookUpLink", { token: "A".repeat(43) })).code).toBe("link_dead");
  expect((await guesser.call("lookUpLink", { token: "A".repeat(43) })).code).toBe("too_many_tries");
  expect((await guesser.call("acceptLink", { token: "A".repeat(43), name: "Kim", password: PASSWORD })).code).toBe("too_many_tries");
});

test("a made-up host header can't end up in a link", async () => {
  const owner = await setUp();
  const headers = { "x-forwarded-host": "evil.example", "x-forwarded-proto": "http", forwarded: "host=evil.example" };
  expect((await owner.call("invite", { email: KIM, role: "reader" }, { headers })).body.url).toMatch(/^https:\/\/hub\.example\//);
  expect((await owner.call("invite", { email: KIM, role: "reader" }, { headers: { origin: "https://evil.example" } })).code).toBe("wrong_origin");
  const plain = new Browser("http://hub.example");
  plain.cookie = owner.cookie;
  expect((await plain.call("invite", { email: KIM, role: "reader" })).body.url).toMatch(/^https:\/\/hub\.example\//);
});
