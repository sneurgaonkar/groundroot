import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { TryAgain } from "../connectors/types.ts";
import { emailFingerprint } from "../core/crypto.ts";
import * as schema from "../db/schema.ts";
import { addWorkspace, db } from "../ops/test-helpers.ts";
import { call, fakeConnector } from "../sync/fake-connector.ts";
import { addSource, count, later, measured, range, runOf, sync, syncUntil, TUESDAY } from "../sync/test-kit.ts";
import { addPrints, emailPrint } from "../your-data/forgotten.ts";
import { whereIs } from "../your-data/test-kit.ts";
import { deleteCall } from "./remove.ts";

const rec = { id: "rec" };
const all = () => db.select().from(schema.calls).orderBy(schema.calls.startedAt, schema.calls.externalId);

beforeEach(async () => {
  await addWorkspace({ timeZone: "America/New_York", callsConsentAt: TUESDAY, callsConsentBy: "u" });
  await db.insert(schema.user).values({ id: "u", name: "Maya Ortiz", email: "maya@harborlane.example", role: "owner" });
  await addSource("crm");
  await addSource("rec", { kind: "fireflies" }, { key: "made-up" });
  await db.insert(schema.companies).values([1, 2, 3].map((n) => ({ id: `c${n}`, sourceId: "crm", externalId: `${n}`, name: `Company ${n}`, domain: `company${n}.example` })));
  await db.insert(schema.people).values({ id: "p1", sourceId: "crm", externalId: "p1", name: "Person 1", companyId: "c1", emailHash: await emailFingerprint(env.ENCRYPTION_SECRET, "person1@company1.example") });
});
const deal = (id: string, companyId: string, more: object = {}) => ({ id, sourceId: "crm", externalId: id, companyId, name: id, stage: "Demo", createdOn: new Date("2026-12-01T12:00:00Z"), isOpen: true, isWon: false, ...more });

test("calls come in matched, with the customer marked, and wait for the AI", async () => {
  await db.insert(schema.deals).values(deal("d1", "c1"));
  const fake = fakeConnector({ calls: [call(1)] });
  expect(await sync(fake, rec)).toMatchObject({ status: "ok" });
  expect(await all()).toMatchObject([{ externalId: "t1", companyId: "c1", dealId: "d1", matchConfidence: 0.9, consentConfirmed: true, readState: "waiting", minutes: 30, fileKey: null }]);
  expect(await db.select().from(schema.utterances)).toMatchObject([{ speakerRef: "Maya Ortiz", isCustomer: false }, { speakerRef: "p1", isCustomer: true, startSecond: 6 }]);
  // 26 weeks before this week, in the company's own days, and up to the end of today.
  expect(fake.reads[0]).toMatchObject({ action: "calls.page", from: "2026-07-13T04:00:00.000Z", to: "2027-01-13T05:00:00.000Z" });
});

test("the range is right across the days when clocks change", async () => {
  await sync({ calls: [] }, { ...rec, now: new Date("2027-03-13T08:00:00Z") });
  const fake = fakeConnector({ calls: [] });
  await sync(fake, { ...rec, now: new Date("2027-03-14T08:00:00Z") });
  expect(fake.reads[0]!.to).toBe("2027-03-15T04:00:00.000Z"); // summer time by then
  expect(fake.reads[0]!.from).toMatch(/T05:00:00\.000Z$/); // still winter time
});

test("a second night adds nothing twice, and keeps what a person decided", async () => {
  await sync({ calls: [call(1), call(2)] }, rec);
  await db.update(schema.calls).set({ companyId: "c3", matchConfidence: 1, readState: "read" }).where(eq(schema.calls.externalId, "t1"));
  expect(await sync({ calls: [call(1, { title: "Changed" }), call(2), call(3)] }, { ...rec, now: later(1) })).toMatchObject({ status: "ok" });
  await sync({ calls: [call(1), call(2), call(3)] }, { ...rec, now: later(1, 60), twice: true }); // every step carried out twice
  expect(await all()).toMatchObject([{ externalId: "t1", title: "Call 1", companyId: "c3", readState: "read" }, { externalId: "t2" }, { externalId: "t3" }]);
  expect(await count("utterances")).toBe(6);
  // A tool that no longer has a call doesn't take ours away.
  await sync({ calls: [] }, { ...rec, now: later(2) });
  expect(await count("calls")).toBe(3);
});

test("a call that someone deleted doesn't come back", async () => {
  await sync({ calls: [call(1), call(2)] }, rec);
  const { id } = (await all())[0]!;
  await deleteCall({ env, db, actor: { id: "u" } as never, ipHash: "x" }, id, "America/New_York", TUESDAY);
  await sync({ calls: [call(1), call(2)] }, { ...rec, now: later(1) });
  expect((await all()).map((one) => one.externalId)).toEqual(["t2"]);
});

test("stopped halfway, the next run goes on where it was", async () => {
  const script = { calls: range(50, (n) => call(n)), pageSize: 10 };
  await syncUntil(4, script, rec);
  const had = await count("calls");
  expect(had).toBeGreaterThan(0);
  expect(had).toBeLessThan(50);
  const fake = fakeConnector(script);
  expect(await sync(fake, { ...rec, now: later(0, 300) })).toMatchObject({ status: "ok" });
  expect(fake.reads[0]!.position).toBe(String(had));
  expect([await count("calls"), await count("utterances")]).toEqual([50, 100]);
});

test("when the day's requests are used up, what came in stays and the next night carries on", async () => {
  const script = { calls: range(40, (n) => call(n)), pageSize: 10 };
  const first = await sync({ ...script, before: ({ nth }) => { if (nth > 2) throw new TryAgain("tool_slow_down", 7_200); } }, rec);
  expect(first.status).not.toBe("ok");
  expect(await count("calls")).toBe(20);
  const fake = fakeConnector(script);
  expect(await sync(fake, { ...rec, now: later(1) })).toMatchObject({ status: "ok" });
  expect(fake.reads[0]!.position).toBe("20");
  expect(await count("calls")).toBe(40);
});

test("no more than 300 requests in one night, and the rest in the next", async () => {
  const script = { calls: range(320, (n) => call(n, { lines: call(n).lines.slice(1) })), pageSize: 1 };
  const fake = fakeConnector(script);
  const first = await sync(fake, rec);
  expect(first.status).not.toBe("ok");
  expect(fake.reads.filter((one) => one.action === "calls.page").length).toBeLessThanOrEqual(300);
  expect(await sync(script, { ...rec, now: later(1) })).toMatchObject({ status: "ok" });
  expect(await count("calls")).toBe(320);
}, 60_000);

test("calls that fail are listed and the run is partial; talks inside the team are left out without a word", async () => {
  const inside = [{ name: "Maya Ortiz", email: "maya@harborlane.example", internal: null }, { name: "Dev", email: "dev@harborlane.example", internal: null }];
  const ran = await sync({ calls: [call(1), call(2, { guests: inside }), call(3, { internalOnly: true }), call(4, { guests: inside.slice(0, 1) }), call(5, { startedAt: "2026-07-14T12:00:00.000Z" })], skipped: { calls: [{ ref: "t9", why: "Its date is missing or can't be read." }] } }, rec);
  expect(ran.status).toBe("partial");
  expect((await all()).map((one) => one.externalId)).toEqual(["t1"]);
  expect(JSON.stringify(await runOf(ran.runId))).toMatch(/t9.*t4|t4.*t9/);
  expect(JSON.stringify(await runOf(ran.runId))).not.toMatch(/t2|t3|t5|harborlane/);
});

test("matching: free mail says nothing, two companies or two deals are a question, a colleague's record is no customer", async () => {
  await db.insert(schema.deals).values([deal("a", "c2"), deal("b", "c2")]);
  await db.insert(schema.companies).values({ id: "free", sourceId: "crm", externalId: "9", name: "Free", domain: "gmail.com" });
  await db.insert(schema.people).values({ id: "p-in", sourceId: "crm", externalId: "in", name: "Contractor", isInternal: true, emailHash: await emailFingerprint(env.ENCRYPTION_SECRET, "help@company3.example") });
  const guest = (email: string, name: string | null = null) => ({ name, email, internal: null });
  await sync({ calls: [
    call(1, { guests: [guest("someone@gmail.com")] }), call(2), call(3, { guests: [guest("a@company1.example"), guest("b@company3.example")] }), call(4, { guests: [guest("person1@company1.example"), guest("help@company3.example")] }),
  ] }, rec);
  expect((await all()).map((one) => [one.externalId, one.companyId, one.dealId, one.matchConfidence])).toEqual([["t1", null, null, 0], ["t2", "c2", null, 0.5], ["t3", null, null, 0.2], ["t4", "c1", null, 0.8]]);
});

test("without consent nothing is read, and the run says why", async () => {
  await db.update(schema.workspace).set({ callsConsentAt: null });
  const fake = fakeConnector({ calls: [call(1)] });
  const ran = await sync(fake, rec);
  expect(ran.status).toBe("failed");
  expect((await runOf(ran.runId)).errorPlain).toContain("nobody has confirmed that everyone on your calls is told and agrees");
  expect([fake.reads.length, await count("calls")]).toEqual([0, 0]);
});

test("consent withdrawn while a page is being read stops that page", async () => {
  const script = { calls: [call(1)], before: async () => { await db.update(schema.workspace).set({ callsConsentAt: null }); } };
  const ran = await sync(script, rec).then((result) => result.status, () => "thrown");
  expect(ran).not.toBe("ok");
  expect([await count("calls"), await count("utterances")]).toEqual([0, 0]);
});

test("someone who asked to be forgotten stays out of new calls, in every way they are named", async () => {
  await env.DB.batch(addPrints(env.DB, [await emailPrint(env.ENCRYPTION_SECRET, "person2@company2.example")]));
  await sync({ calls: [call(2, { title: "With Person 2", lines: [...call(2).lines, { speaker: "Ida", email: null, startSecond: 9, text: "As Person 2 said, it is slow." }] })] }, rec);
  expect(await count("calls")).toBe(1);
  expect(await count("utterances")).toBe(2);
  expect(await whereIs(["Person 2", "takes 2 hours", "person2@"])).toEqual([]);
});

test("a page of long calls stays inside D1's limits", async () => {
  const { using, most, queries } = measured();
  const lines = range(2_000, (n) => ({ speaker: n % 2 ? "Maya Ortiz" : "Person 1", email: null, startSecond: n, text: `${n} ${"word ".repeat(80)}` }));
  await sync({ calls: range(10, (n) => call(n, { lines })), pageSize: 10 }, { ...rec, using });
  expect(await count("utterances")).toBe(20_000);
  expect(most.bound).toBeLessThanOrEqual(100);
  expect(most.valueBytes).toBeLessThan(2_000_000);
  expect(queries()).toBeLessThan(200);
}, 60_000);

test("a call that came before its company gets it later, with its quotes, and a person's answer stays", async () => {
  const guest = (n: number) => ({ guests: [{ name: null, email: `new@later${n}.example`, internal: null }] });
  const calls = [call(1, { ...guest(1), startedAt: "2026-10-05T12:00:00.000Z" }), call(2, guest(1)), call(3, guest(2))];
  await sync({ calls }, rec);
  expect((await all()).map((one) => one.companyId)).toEqual([null, null, null]);
  await db.update(schema.calls).set({ matchConfidence: 1 }).where(eq(schema.calls.externalId, "t2")); // "none of them"
  const [old] = await all();
  await db.insert(schema.quotes).values([{ id: "q1", callId: old!.id, topic: "price", text: "Too much." }, { id: "q2", topic: "price", text: "Another." }]);
  await db.insert(schema.companies).values({ id: "new", sourceId: "crm", externalId: "77", name: "Later One", domain: "later1.example" });
  // An ordinary night reads only the last days.
  const night = fakeConnector({ calls: [] });
  await sync(night, { ...rec, now: later(1) });
  expect(night.reads[0]!.from).toMatch(/^2027-01/);
  // The first sync of a CRM since then: everything is read once more, and only once.
  await db.insert(schema.syncRuns).values({ id: "first", sourceId: "crm", started: later(1, 30), finished: later(1, 40), status: "ok" });
  const again = fakeConnector({ calls });
  expect(await sync(again, { ...rec, now: later(2) })).toMatchObject({ status: "ok" });
  expect(again.reads[0]!.from).toMatch(/^2026-07/);
  expect((await all()).map((one) => [one.externalId, one.companyId, one.matchConfidence])).toEqual([["t1", "new", 0.8], ["t2", null, 1], ["t3", null, 0]]);
  expect((await db.select().from(schema.quotes).orderBy(schema.quotes.id)).map((one) => one.companyId)).toEqual(["new", null]);
  const third = fakeConnector({ calls: [] });
  await sync(third, { ...rec, now: later(3) });
  expect(third.reads[0]!.from).toMatch(/^2027-01/);
  expect(await count("utterances")).toBe(6);
});
