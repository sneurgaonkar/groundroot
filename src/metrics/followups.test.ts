import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { env } from "cloudflare:workers";
import { waitingOn, type Waiting } from "../../sample/answer-key.ts";
import { generateSample } from "../../sample/generate.ts";
import { loadSample } from "../../sample/load.ts";
import { addBusinessDays } from "../core/dates.ts";
import { deals, facts, people, sources, syncCursors, workspace } from "../db/schema.ts";
import { add, addCall, addCompany, addDeal, addLead, addPerson, addTeam, addToCalendar, at, db, NOW, read, ZONE } from "../followups/test-kit.ts";
import { FOLLOWUP_KEY, lastContacts, readFollowups } from "./index.ts";

const ctx = async (now = NOW) => ({ db, workspace: (await db.select().from(workspace))[0]!, now });
/** What is on the list: "meeting harbor" for each. */
const waiting = async (now = NOW) => (await readFollowups(await ctx(now))).items.map((one) => `${one.kind} ${(one.deal?.id ?? one.company?.id ?? one.person ?? "?").replace(/^[dc]-/, "")}`).sort();

test("the sample's list is the one in the answer key, on every day of a week", async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software", timeZone: ZONE });
  for (let day = 8; day <= 14; day++) {
    const today = `2027-03-${String(day).padStart(2, "0")}`, now = new Date(`${today}T15:00:00Z`);
    await loadSample(env, { timeZone: ZONE }, now);
    const { items, knowledge } = await readFollowups(await ctx(now));
    expect(knowledge).toMatchObject({ state: "ok", sample: true });
    const contacts = await lastContacts(await ctx(now), knowledge, items.flatMap((one) => one.deal?.id ?? []));
    const found = items.map((one): Waiting => ({ company: one.company!.id, kind: one.kind, owner: one.ownerIds[0] ?? null, day: one.since ?? contacts.get(one.deal?.id ?? "") ?? null }));
    const order = (rows: Waiting[]) => rows.sort((a, b) => (a.company < b.company ? -1 : 1));
    const key = waitingOn(generateSample(today, ZONE), ZONE, now);
    expect(key.length).toBeGreaterThan(10);
    for (const kind of ["lead", "no_show", "deal"]) expect(key.some((one) => one.kind === kind), `${today} ${kind}`).toBe(true);
    expect(order(found), today).toEqual(order(key));
  }
}, 60_000);

test("business days leave out the weekend", () => {
  expect([1, 2, 3].map((count) => addBusinessDays("2027-03-05", count))).toEqual(["2027-03-08", "2027-03-09", "2027-03-10"]);
  expect(addBusinessDays("2027-03-06", 1)).toBe("2027-03-08");
  expect(addBusinessDays("2027-03-05", 0)).toBe("2027-03-05");
});

describe("a meeting with nothing after it", () => {
  beforeEach(addTeam);
  test("counts once three business days have passed, in the workspace's time zone", async () => {
    await addCompany("harbor"); await addCompany("field");
    await add("meeting", "03-04 10:00", "harbor");
    // Thursday evening in New York is Friday in UTC. That mustn't give it a day more.
    await add("meeting", "03-04 22:00", "field");
    expect(await waiting(at("03-09 23:00"))).toEqual([]);
    expect(await waiting(at("03-10 01:00"))).toEqual(["meeting field", "meeting harbor"]);
  });
  test("an accepted invitation or an automatic reply changes nothing, and an answer does", async () => {
    await addCompany("harbor");
    await add("meeting", "03-02 10:00", "harbor");
    await add("email", "03-02 11:00", "harbor", { subject: "Accepted: Planning @ Tue" });
    await add("email", "03-02 11:05", "harbor", { subject: "Updated invitation: Planning" });
    await add("email", "03-02 11:10", "harbor", { subject: "Automatic reply: Planning", direction: "in" });
    expect(await waiting()).toEqual(["meeting harbor"]);
    await add("email", "03-02 12:00", "harbor", { subject: "Re: Invitation: Planning" });
    expect(await waiting()).toEqual(["deal harbor"]);
  });
  test("a call, a recorded call or a next meeting is enough, and a note or a task isn't", async () => {
    for (const name of ["called", "recorded", "booked", "noted"]) { await addCompany(name); await add("meeting", "03-03 10:00", name); }
    await add("call", "03-05 10:00", "called");
    await addCall("rec", "03-05 10:00", { companyId: "c-recorded" });
    await addToCalendar("next", "03-20 10:00", ["booked"]);
    await add("note", "03-05 10:00", "noted"); await add("task", "03-05 10:00", "noted");
    expect(await waiting()).toEqual(["meeting noted"]);
  });
  test("one that didn't take place doesn't count, before or after", async () => {
    await addCompany("harbor", { deal: false }); await addCompany("field");
    await add("meeting", "03-02 10:00", "harbor", { outcome: "Canceled", dealId: null });
    await add("meeting", "03-02 10:00", "field"); await add("meeting", "03-15 10:00", "field", { outcome: "CANCELED" });
    expect(await waiting()).toEqual(["meeting field"]);
  });
  test("copies in two calendars and the CRM are one meeting, and don't answer each other", async () => {
    await addCompany("harbor");
    await add("meeting", "03-02 10:00", "harbor");
    await addToCalendar("m1", "03-02 10:05", ["harbor"]); await addToCalendar("m2", "03-02 10:10", ["harbor"], { companyId: "c-harbor" });
    const { items } = await readFollowups(await ctx());
    expect(items).toHaveLength(1);
    expect(items[0]!.covers.filter((id) => id.startsWith("meeting:"))).toHaveLength(3);
  });
  test("two people with a free mail address are two people", async () => {
    await addCompany("mail", { domain: "gmail.com", deal: false });
    await addPerson("ana", "c-mail"); await addPerson("bo", "c-mail");
    await addToCalendar("m1", "03-02 10:00", ["ana"]); await addToCalendar("m2", "03-02 15:00", ["bo"]);
    await add("email", "03-03 10:00", "mail", { dealId: null, personId: "p-ana" });
    expect((await readFollowups(await ctx())).items).toMatchObject([{ item: "meeting:m2", company: null, person: "bo contact" }]);
  });
  test("a guest nobody knows, a colleague, and a deal that was closed since are left out", async () => {
    await addCompany("won", { deal: { isOpen: false, isWon: true, closedAt: at("03-04 10:00") } });
    await add("meeting", "03-02 10:00", "won");
    await addPerson("colleague", null, { isInternal: true });
    await addToCalendar("m1", "03-02 10:00", ["stranger"]); await addToCalendar("m2", "03-02 10:00", ["colleague"]);
    expect(await waiting()).toEqual([]);
  });
});

describe("an email that waits for an answer", () => {
  beforeEach(addTeam);
  test("counts after one business day, until someone answers", async () => {
    await addCompany("harbor");
    const id = await add("email", "03-05 17:00", "harbor", { direction: "in" });
    expect(await waiting(at("03-08 23:00"))).toEqual([]);
    expect((await readFollowups(await ctx(at("03-09 09:00")))).items).toMatchObject([{ item: `email:${id}`, kind: "answer", since: "2027-03-05", ownerIds: ["ed"] }]);
    await add("call", "03-09 08:00", "harbor");
    expect(await waiting(at("03-09 09:00"))).toEqual([]);
  });
});

describe("a new lead", () => {
  beforeEach(addTeam);
  const leads = async (now = NOW) => (await readFollowups(await ctx(now))).items.filter((one) => one.kind === "lead").map((one) => one.item.replace("lead:p-", ""));
  test("counts once the working hours have passed, and a night or a weekend isn't one", async () => {
    await read(at("03-10 14:00"));
    await addLead("night", "03-09 22:00"); await addLead("friday", "03-05 16:30");
    expect(await leads(at("03-08 12:29"))).toEqual([]);
    expect(await leads(at("03-08 12:30"))).toEqual(["friday"]);
    expect(await leads(at("03-10 12:59"))).toEqual(["friday"]);
    // The newest comes first.
    const { items } = await readFollowups(await ctx(at("03-10 14:00")));
    expect(items).toMatchObject([
      { item: "lead:p-night", person: "night contact", company: null, deal: null, since: "2027-03-09", ownerIds: [], lead: { channel: "Website", hours: 5, lateAt: at("03-10 13:00").getTime() } },
      { item: "lead:p-friday", since: "2027-03-05", lead: { hours: 21.5 } },
    ]);
  });
  test("is off the list after an email, a call or a meeting with them, and not because they wrote, someone made a note or an invitation was accepted", async () => {
    for (const name of ["mailed", "called", "met", "booked", "guest", "wrote", "noted", "accepted", "first"]) await addLead(name, "03-09 10:00");
    const alone = (name: string) => ({ companyId: null, dealId: null, personId: `p-${name}` });
    await add("email", "03-09 11:00", "mailed", alone("mailed")); await add("call", "03-09 11:00", "called", alone("called"));
    await add("meeting", "03-09 15:00", "met", alone("met")); await add("meeting", "03-20 15:00", "booked", alone("booked")); await addToCalendar("m1", "03-15 10:00", ["guest"]);
    await add("email", "03-10 10:00", "wrote", { ...alone("wrote"), direction: "in" }); await add("note", "03-09 11:00", "noted", alone("noted"));
    await add("email", "03-09 11:00", "accepted", { ...alone("accepted"), subject: "Accepted: Planning" });
    // Written to in the morning, and put in the CRM afterwards.
    await add("email", "03-09 08:00", "first", alone("first"));
    expect((await leads()).sort()).toEqual(["accepted", "noted", "wrote"]);
  });
  test("an email to their company is an answer too, but not to everyone with the same mail service", async () => {
    await addCompany("harbor", { deal: false }); await addCompany("mail", { domain: "gmail.com", deal: false });
    await addLead("ana", "03-09 10:00", { companyId: "c-harbor" }); await addLead("bo", "03-09 10:00", { companyId: "c-mail" });
    expect((await leads()).sort()).toEqual(["ana", "bo"]);
    await add("email", "03-09 12:00", "harbor", { dealId: null }); await add("email", "03-09 12:00", "mail", { dealId: null });
    expect(await leads()).toEqual(["bo"]);
  });
  test("with an open deal it is one line, on the list of the deal's owner", async () => {
    await addCompany("harbor", { owner: "rea", created: at("03-09 12:00") });
    await addLead("ana", "03-09 10:00", { companyId: "c-harbor" });
    expect((await readFollowups(await ctx())).items).toMatchObject([{ kind: "lead", deal: { id: "d-harbor" }, ownerIds: ["rea"], covers: ["lead:p-ana", "deal:d-harbor"] }]);
    await db.update(deals).set({ isOpen: false, closedAt: at("03-09 15:00") });
    expect(await leads()).toEqual([]);
  });
  test("an import, a colleague, someone who was there before and one nobody can match are left out", async () => {
    await addLead("imported", "03-09 10:00", { createdByImport: true });
    await addLead("colleague", "03-09 10:00"); await db.update(people).set({ isInternal: true }).where(eq(people.id, "p-colleague"));
    await addLead("old", "01-09 10:00"); await addLead("again", "03-09 10:00"); await db.update(people).set({ emailHash: "hash-old" }).where(eq(people.id, "p-again"));
    await addLead("blank", "03-09 10:00"); await db.delete(people).where(eq(people.id, "p-blank"));
    expect(await leads()).toEqual([]);
  });
  test("the owner's hours count, and while the CRM is silent nobody waits longer", async () => {
    await addLead("ana", "03-09 10:00");
    await db.insert(facts).values({ id: "f1", key: FOLLOWUP_KEY, type: "definition", statement: "Soon.", status: "approved", valueJson: { reply_business_days: 1, meeting_business_days: 3, quiet_days: 7, lead_hours: 8 } });
    expect(await leads(at("03-10 09:59"))).toEqual([]);
    expect(await leads(at("03-10 10:00"))).toEqual(["ana"]);
    await read(at("03-09 20:00"));
    expect(await leads(at("03-10 10:00"))).toEqual([]);
  });
});

describe("a meeting where the guest didn't come", () => {
  beforeEach(addTeam);
  const NO_SHOW = { outcome: "No show" };
  test("counts from the next day, until someone gets in touch or a new one is booked", async () => {
    for (const name of ["harbor", "mailed", "booked"]) { await addCompany(name); await add("meeting", "03-09 10:00", name, NO_SHOW); }
    expect(await waiting(at("03-09 23:00"))).not.toContain("no_show harbor");
    await add("email", "03-09 10:20", "mailed"); await add("meeting", "03-20 10:00", "booked");
    expect(await waiting()).toEqual(["no_show harbor"]);
  });
  test("the copy in a calendar neither took place nor answers it", async () => {
    await addCompany("harbor");
    await addToCalendar("m1", "03-04 10:05", ["harbor"]); await add("meeting", "03-04 10:00", "harbor", NO_SHOW);
    const { items } = await readFollowups(await ctx());
    expect(items).toMatchObject([{ kind: "no_show", since: "2027-03-04", ownerIds: ["ed"] }]);
    expect(items[0]!.covers.filter((id) => id.startsWith("meeting:"))).toHaveLength(2);
  });
  test("a colleague who noted that it took place is right", async () => {
    await addCompany("harbor");
    await add("meeting", "03-09 10:00", "harbor", NO_SHOW); await add("meeting", "03-09 10:00", "harbor", { outcome: "Completed" });
    expect(await waiting()).toEqual([]);
  });
  test("can't be known from a calendar", async () => {
    const told = async () => (await readFollowups(await ctx())).knowledge.told;
    expect(await told()).toContain("meeting");
    await db.update(sources).set({ activityKinds: ["email", "call"] }).where(eq(sources.id, "crm"));
    expect(await told()).not.toContain("meeting");
  });
});

describe("an open deal", () => {
  beforeEach(addTeam);
  test("counts after seven days without contact, unless it is new or has a meeting ahead", async () => {
    for (const name of ["six", "seven", "ahead", "wrote"]) await addCompany(name);
    await addCompany("new", { created: at("03-05 09:00") });
    await add("email", "03-04 10:00", "six"); await add("email", "03-03 23:00", "seven"); await add("email", "02-01 10:00", "ahead");
    await add("meeting", "03-18 10:00", "ahead");
    await add("email", "03-09 18:00", "wrote", { direction: "in" });
    expect(await waiting()).toEqual(["deal seven"]);
  });
  test("contact about another deal of the same company isn't contact about this one", async () => {
    await addCompany("harbor"); await addDeal("second", { companyId: "c-harbor", ownerId: "zoe" });
    await add("email", "03-09 10:00", "harbor");
    expect(await waiting()).toEqual(["deal second"]);
    await add("email", "03-09 11:00", "harbor", { dealId: null });
    expect(await waiting()).toEqual([]);
  });
  test("closed and deleted ones are left out", async () => {
    await addCompany("lost", { deal: { isOpen: false } }); await addCompany("gone", { deal: { deletedAt: NOW } });
    expect(await waiting()).toEqual([]);
  });
});

describe("what we can't know", () => {
  beforeEach(async () => { await addTeam(); await addCompany("harbor"); });
  const state = async () => { const { knowledge, items } = await readFollowups(await ctx()); return { ...knowledge, items: items.length }; };
  test("without a kind, a right, a CRM or a finished first copy nobody is listed", async () => {
    expect(await state()).toMatchObject({ state: "ok", items: 1 });
    await db.update(sources).set({ activityKinds: ["call", "meeting"] }).where(eq(sources.id, "crm"));
    expect(await state()).toMatchObject({ state: "off", missing: ["email"], items: 0 });
    await db.update(sources).set({ activityKinds: ["call", "email"], missingRights: ["activity_call"] }).where(eq(sources.id, "crm"));
    expect(await state()).toMatchObject({ state: "off", missing: ["call"], items: 0 });
    await db.update(sources).set({ activityKinds: null, missingRights: null }).where(eq(sources.id, "crm"));
    expect(await state()).toMatchObject({ state: "off", items: 0 });
    await db.update(sources).set({ activityKinds: ["call", "email"] }).where(eq(sources.id, "crm"));
    await db.delete(syncCursors).where(eq(syncCursors.object, "activity_call"));
    expect(await state()).toMatchObject({ state: "reading", items: 0 });
    await db.update(sources).set({ status: "disconnected" }).where(eq(sources.id, "crm"));
    expect(await state()).toMatchObject({ state: "none", items: 0 });
  });
  test.each(["attio", "pipedrive"])("%s gives no emails and can't tell, whatever is picked", async (kind) => {
    await db.update(sources).set({ kind, activityKinds: ["call", "meeting"] }).where(eq(sources.id, "crm"));
    expect(await state()).toMatchObject({ state: "none", missing: ["email"], items: 0 });
  });
  test("meetings can come from a calendar, and without one the CRM has to bring them", async () => {
    await db.update(sources).set({ activityKinds: ["call", "email"] }).where(eq(sources.id, "crm"));
    expect(await state()).toMatchObject({ state: "ok" });
    await db.update(sources).set({ kind: "outlook_calendar" }).where(eq(sources.id, "cal"));
    expect(await state()).toMatchObject({ state: "ok" });
    await db.update(sources).set({ status: "disconnected" }).where(eq(sources.id, "cal"));
    expect(await state()).toMatchObject({ state: "off", missing: ["meeting"] });
  });
  test("while the CRM is silent, time doesn't pass for the rules", async () => {
    await addCompany("field");
    await add("meeting", "03-04 10:00", "field");
    await add("email", "03-04 09:00", "harbor");
    await read(at("03-08 10:00"));
    expect(await waiting()).toEqual([]);
    expect((await readFollowups(await ctx())).knowledge).toMatchObject({ late: true, through: at("03-08 10:00") });
  });
  test("the sample never mixes with a CRM of your own", async () => {
    await loadSample(env, { timeZone: ZONE }, NOW);
    expect(await waiting()).toEqual(["deal harbor"]);
  });
});

test("the numbers come from the approved fact, and the standard ones count when it can't be read", async () => {
  await addTeam(); await addCompany("harbor");
  await add("email", "03-05 10:00", "harbor");
  expect(await waiting()).toEqual([]);
  const fact = { id: "f1", key: FOLLOWUP_KEY, type: "definition" as const, statement: "Soon.", status: "approved" as const };
  await db.insert(facts).values({ ...fact, valueJson: { reply_business_days: 1, meeting_business_days: 3, quiet_days: 5 } });
  expect(await waiting()).toEqual(["deal harbor"]);
  await db.update(facts).set({ valueJson: { quiet_days: "soon" } });
  expect(await readFollowups(await ctx())).toMatchObject({ rulesFrom: "unreadable", rules: { quietDays: 7, leadHours: 4 }, items: [] });
});
