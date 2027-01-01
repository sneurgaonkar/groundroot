import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { chats, chatTurns, invites, outputs, session, user } from "../../db/schema.ts";
import { API } from "../contract.ts";
import { auditCount, Browser, db, join, OWNER_EMAIL, setUp, tokenIn } from "./test-client.ts";

const owners = async () => (await db.select().from(user).where(eq(user.role, "owner"))).length;

test("the list has everyone, open links and when each person was last here", async () => {
  const owner = await setUp();
  const { browser, id } = await join(owner, "reader");
  await browser.call("signOut"); // no session left, so the audit log answers
  await db.insert(user).values({ id: "never", name: "Never Here", email: "never@quillmere.example" });
  await owner.call("resetLink", {}, { id });
  const list = API.people.returns.parse((await owner.call("people")).body);
  expect(list.people.map((person) => [person.role, person.lastSeenAt !== null])).toEqual([["reader", true], ["owner", true], ["reader", false]]);
  expect(list.invites).toMatchObject([{ purpose: "reset", email: "reader2@quillmere.example", role: "reader" }]);
  expect(JSON.stringify(list)).not.toMatch(/token|password/i);
});

test("a new role counts on the next request", async () => {
  const owner = await setUp();
  const { browser, id } = await join(owner, "reader");
  expect((await browser.call("people")).code).toBe("no_access");
  expect((await owner.call("changeRole", { role: "owner" }, { id })).status).toBe(200);
  // An owner's pages open once two-step sign-in is on.
  expect((await browser.call("people")).code).toBe("two_step_needed");
  await browser.turnOnTwoStep();
  expect((await browser.call("people")).status).toBe(200);
  await owner.call("changeRole", { role: "editor" }, { id });
  expect((await browser.call("people")).code).toBe("no_access");
  // Asking for the role they already have changes nothing and records nothing.
  expect((await owner.call("changeRole", { role: "editor" }, { id })).status).toBe(200);
  expect(await auditCount("role.change")).toBe(2);
  expect((await owner.call("changeRole", { role: "editor" }, { id: "nobody" })).code).toBe("not_found");
});

test("nobody can change their own role, whatever it is, and the only owner can't be removed", async () => {
  const owner = await setUp();
  const id = (await owner.who())!.id;
  for (const role of ["reader", "owner"]) expect(await owner.call("changeRole", { role }, { id })).toMatchObject({ status: 409, code: "own_role" });
  expect((await owner.call("removePerson", {}, { id })).code).toBe("last_owner");
  expect([await auditCount("role.change"), await auditCount("person.remove"), await owners()]).toEqual([0, 0, 1]);
  // Not with a second owner either. That one can do it, and it counts at the next request.
  const second = await join(owner, "owner");
  expect((await owner.call("changeRole", { role: "reader" }, { id })).code).toBe("own_role");
  expect((await second.browser.call("changeRole", { role: "reader" }, { id })).status).toBe(200);
  expect((await owner.who())!.role).toBe("reader");
  // Nobody else gets as far as the question.
  for (const role of ["editor", "reader"] as const) {
    const { browser, id: own } = await join(second.browser, role, `${role}3@quillmere.example`);
    expect((await browser.call("changeRole", { role: "owner" }, { id: own })).code).toBe("no_access");
    expect((await browser.who())!.role).toBe(role);
  }
});

test("two owners leaving at the same moment can't leave nobody in charge", async () => {
  const owner = await setUp();
  for (const [round, name] of (["changeRole", "removePerson"] as const).entries()) {
    const first = round === 0 ? { browser: owner, id: (await owner.who())!.id } : await join(await ownerNow(), "owner", "third@quillmere.example");
    const second = round === 0 ? await join(owner, "owner") : { browser: await ownerNow(), id: (await (await ownerNow()).who())!.id };
    expect(await owners()).toBe(2);
    // Each lowers the other's role, or each removes themselves.
    const answers = await Promise.all([[first, second], [second, first]].map(([by, other]) => by!.browser.call(name, { role: "reader" }, { id: (round === 0 ? other! : by!).id })));
    expect(answers.filter((answer) => answer.code === "ok")).toHaveLength(1);
    expect(["last_owner", "no_access"]).toContain(answers.find((answer) => answer.code !== "ok")!.code);
    expect(await owners()).toBe(1);
  }
});
/** A new browser signed in as whoever is the owner. */
async function ownerNow() {
  const [row] = await db.select().from(user).where(eq(user.role, "owner"));
  const browser = new Browser();
  await browser.signIn(row!.email);
  return browser;
}

test("two owners removing each other at the same moment: one stays", async () => {
  const owner = await setUp();
  const id = (await owner.who())!.id;
  const second = await join(owner, "owner");
  const answers = await Promise.all([owner.call("removePerson", {}, { id: second.id }), second.browser.call("removePerson", {}, { id })]);
  expect(answers.filter((answer) => answer.status === 200)).toHaveLength(1);
  expect(await owners()).toBe(1);
  expect(await auditCount("person.remove")).toBe(1);
});

test("removing someone ends their sessions, the links they made and what we kept about them", async () => {
  const owner = await setUp();
  const { browser, id, email } = await join(owner, "owner");
  const backDoor = tokenIn((await browser.call("invite", { email: "kim@quillmere.example", role: "owner" })).body.url);
  expect((await owner.call("removePerson", {}, { id })).status).toBe(200);
  expect(await browser.who()).toBeNull();
  expect(await db.select().from(session).where(eq(session.userId, id))).toHaveLength(0);
  expect((await new Browser().call("lookUpLink", { token: backDoor })).code).toBe("link_dead");
  expect(await db.select().from(invites).where(eq(invites.email, email))).toHaveLength(0);
  expect((await new Browser().signIn(email)).code).toBe("sign_in_wrong");
  expect((await owner.call("removePerson", {}, { id })).code).toBe("not_found");
  // They can be invited again.
  expect((await owner.call("invite", { email, role: "reader" })).status).toBe(200);
});

test("an owner who is made an editor loses the links they made", async () => {
  const owner = await setUp();
  const { browser, id } = await join(owner, "owner");
  const token = tokenIn((await browser.call("invite", { email: "kim@quillmere.example", role: "owner" })).body.url);
  await owner.call("changeRole", { role: "editor" }, { id });
  expect((await new Browser().call("lookUpLink", { token })).code).toBe("link_dead");
});

test("settings change only the fields sent", async () => {
  const owner = await setUp();
  const changed = await owner.call("settings", { currency: "EUR", weekStartsOn: 0 });
  expect(API.settings.returns.parse(changed.body)).toEqual({ name: "Quillmere Shifts", currency: "EUR", timeZone: "America/Chicago", weekStartsOn: 0, fiscalYearStartMonth: 2, readersSeeTranscripts: false, morningNote: false, sellsByUsage: false, chat: [] });
  expect((await owner.call("session")).body.workspace).toEqual(changed.body);
  expect((await owner.call("settings", { timeZone: "Mars/Base" })).body.error.fields).toEqual({ timeZone: "Choose a time zone from the list." });
  expect((await owner.call("settings", {})).body).toEqual(changed.body);
  expect(await auditCount("settings.change")).toBe(1);
  expect((await owner.call("session")).body.person.email).toBe(OWNER_EMAIL);
});

test("removing someone deletes their chats and the answers they saved, and nobody else's", async () => {
  const owner = await setUp();
  const mine = (await owner.who())!.id;
  const { id } = await join(owner, "editor");
  const saved = (whose: string) => ({ id: `answer-${whose}`, module: "ask", kind: "answer", subjectRef: `user:${whose}`, bodyJson: {}, sourcesJson: [], status: "draft" as const });
  await db.insert(outputs).values([saved(mine), saved(id)]);
  for (const userId of [mine, id]) {
    await db.insert(chats).values({ id: `chat-${userId}`, userId, title: "x", lastAt: new Date() });
    await db.insert(chatTurns).values({ id: `turn-${userId}`, chatId: `chat-${userId}`, position: 1, question: "x", lookedAtJson: {} });
  }
  expect((await owner.call("removePerson", {}, { id })).status).toBe(200);
  expect((await db.select().from(outputs)).map((row) => row.subjectRef)).toEqual([`user:${mine}`]);
  expect([await db.select({ id: chats.id }).from(chats), await db.select({ id: chatTurns.id }).from(chatTurns)]).toEqual([[{ id: `chat-${mine}` }], [{ id: `turn-${mine}` }]]);
});
