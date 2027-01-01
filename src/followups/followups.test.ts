import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { API } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { auditEvents, deals, followupMarks, owners, sources, user } from "../db/schema.ts";
import { request as send } from "../ops/test-helpers.ts";
import { countFollowups, listFollowups, markFollowup, oldMarks, unmarkFollowup } from "./list.ts";
import { linkOwner, showOwners } from "./people.ts";
import { MOST_LEADS } from "../core/api/followups.ts";
import { STANDARD_RULES } from "../metrics/index.ts";
import { USUAL_LEAD_HOURS } from "../modules/follow-ups/setup.tsx";
import { followupsRoutes } from "./routes.ts";
import { add, addCompany, addLead, addTeam, addToCalendar, as, at, db, NOW, read } from "./test-kit.ts";

const names = async (...[role, asked, more]: [Parameters<typeof as>[0], string?, Parameters<typeof as>[1]?]) => (await listFollowups(await as(role, more), asked)).items.map((one) => one.company!.name).sort();
const code = async (work: Promise<unknown>) => { try { await work; return null; } catch (error) { if (error instanceof AppError) return error.code; throw error; } };
const by = { id: "person-owner", ipHash: "ip" };

beforeEach(async () => {
  await addTeam();
  await addCompany("harbor"); await addCompany("field", { owner: "rea" }); await addCompany("lake", { owner: "zoe" }); await addCompany("nobody", { owner: null });
});

describe("who sees what", () => {
  test("each person sees their own, and only an owner sees more", async () => {
    expect(await names("editor")).toEqual(["harbor Clinic"]);
    expect(await names("reader")).toEqual(["field Clinic"]);
    // Asking for more doesn't help.
    for (const asked of ["all", "rea", "zoe"]) expect(await names("editor", asked)).toEqual(["harbor Clinic"]);
    expect(await names("owner")).toEqual(["field Clinic", "harbor Clinic", "lake Clinic", "nobody Clinic"]);
    expect(await names("owner", "rea")).toEqual(["field Clinic"]);
    expect(await names("owner", "mine")).toEqual([]);
    expect(await listFollowups(await as("editor"))).toMatchObject({ linked: true, people: null, items: [{ owners: null }] });
    expect(await listFollowups(await as("editor", { id: "person-new" }))).toMatchObject({ linked: false, items: [], total: 0 });
  });
  test("an owner picks from names in the order of the alphabet, without counts", async () => {
    expect((await listFollowups(await as("owner"))).people).toEqual([{ id: "ed", name: "Ed Mock" }, { id: "rea", name: "Rea Mock" }, { id: "zoe", name: "Zoe Mock" }]);
  });
  test("a reader sees no titles and no contacts, and can't change anything", async () => {
    await db.update(owners).set({ userId: "person-reader" }).where(eq(owners.id, "ed"));
    await add("email", "03-03 10:00", "harbor", { direction: "in", subject: "The price is too high" });
    const list = await listFollowups(await as("reader"));
    expect(list.canMark).toBe(false);
    expect(list.items.find((one) => one.kind === "answer")).toMatchObject({ title: null, person: null });
    const other = await listFollowups(await as("owner"));
    expect(other.items.find((one) => one.kind === "answer")).toMatchObject({ title: "The price is too high", person: "harbor contact" });
  });
  test("the routes keep to the roles", async () => {
    for (const [route, role, status] of [[API.markFollowup, "reader", 403], [API.unmarkFollowup, "reader", 403], [API.followupSetup, "editor", 403], [API.linkOwner, "editor", 403], [API.followups, null, 401], [API.followupCount, null, 401]] as const) {
      const response = await send(route.method, route.path.replace(":id", "ed"), role, route.method === "POST" ? { body: "{}", headers: { "content-type": "application/json" } } : {}, env, followupsRoutes);
      expect(response.status, route.path).toBe(status);
    }
  });
  test("the count is one's own, or everyone's for an owner without a list", async () => {
    expect(await countFollowups(await as("editor"))).toEqual({ mine: 1, all: null });
    expect(await countFollowups(await as("editor", { id: "person-new" }))).toEqual({ mine: null, all: null });
    expect(await countFollowups(await as("owner"))).toEqual({ mine: null, all: 4 });
    await linkOwner(db, "zoe", "person-owner", by);
    expect(await countFollowups(await as("owner"))).toEqual({ mine: 1, all: null });
  });
});

describe("who is who", () => {
  test("the same email links by itself, a choice counts more, and going back brings the email back", async () => {
    const who = async (id: string) => (await showOwners({ env, db }, false)).owners.find((one) => one.id === id);
    expect(await who("ed")).toMatchObject({ personId: "person-editor", how: "email" });
    expect(await who("zoe")).toMatchObject({ personId: null, how: null });
    await linkOwner(db, "ed", "person-new", by); await linkOwner(db, "ed", "person-new", by);
    expect(await who("ed")).toMatchObject({ personId: "person-new", how: "chosen" });
    expect(await names("editor")).toEqual([]);
    expect(await names("editor", undefined, { id: "person-new" })).toEqual(["harbor Clinic"]);
    expect(await db.select().from(auditEvents).where(eq(auditEvents.action, "followup.link"))).toHaveLength(1);
    await linkOwner(db, "ed", null, by);
    expect(await who("ed")).toMatchObject({ personId: "person-editor", how: "email" });
  });
  test("a person who left, an owner who isn't there, and someone who is no owner any more are refused", async () => {
    expect(await code(linkOwner(db, "ed", "someone", by))).toBe("owner_link_person");
    expect(await code(linkOwner(db, "ghost", null, by))).toBe("not_found");
    expect(await code(linkOwner(db, "ed", "person-new", { id: "person-editor", ipHash: "ip" }))).toBe("no_access");
    await linkOwner(db, "zoe", "person-new", by);
    await db.delete(user).where(eq(user.id, "person-new"));
    expect((await showOwners({ env, db }, false)).owners.find((one) => one.id === "zoe")).toMatchObject({ personId: null });
  });
});

describe("done and later", () => {
  const mark = async (item: string, action: "done" | "snooze", until: string | null = null, now = NOW) => markFollowup(await as("editor", { now }), item, action, until);
  const log = async () => (await db.select().from(auditEvents)).map((one) => `${one.action} ${one.targetKind} ${one.targetId}`);
  test("done clears at once, twice is the same as once, and a quiet deal comes back", async () => {
    await mark("deal:d-harbor", "done");
    expect(await names("editor")).toEqual([]);
    await mark("deal:d-harbor", "done");
    expect(await log()).toEqual(["followup.done deal d-harbor"]);
    expect(await db.select().from(followupMarks)).toHaveLength(1);
    for (const [now, there] of [[at("03-16 12:00"), []], [new Date("2027-03-17T16:00:00Z"), ["harbor Clinic"]]] as const) {
      await read(now);
      expect(await names("editor", undefined, { now })).toEqual(there);
    }
    // It came back, so now it means something again.
    await mark("deal:d-harbor", "done", null, new Date("2027-03-17T16:00:00Z"));
    expect(await names("editor", undefined, { now: new Date("2027-03-17T16:00:00Z") })).toEqual([]);
    expect(await log()).toHaveLength(2);
  });
  test("later hides it until the day, and a new email brings it back sooner", async () => {
    await mark("deal:d-harbor", "snooze", "2027-03-15"); await mark("deal:d-harbor", "snooze", "2027-03-15");
    expect(await names("editor")).toEqual([]);
    expect(await log()).toHaveLength(1);
    const later = at("03-13 12:00"); await read(later);
    expect(await names("editor", undefined, { now: later })).toEqual([]);
    await add("email", "03-11 10:00", "harbor", { direction: "in" });
    expect((await listFollowups(await as("editor", { now: at("03-12 12:00") }))).items).toEqual([]);
    expect((await listFollowups(await as("editor", { now: later }))).items).toMatchObject([{ kind: "answer" }]);
  });
  test("all copies of a meeting go with it, also ones that stand for it later", async () => {
    await add("meeting", "03-02 10:00", "harbor"); await addToCalendar("m1", "03-02 10:00", ["harbor"]);
    const [one] = (await listFollowups(await as("editor"))).items;
    expect(one!.kind).toBe("meeting");
    await mark(one!.item, "done");
    expect((await listFollowups(await as("editor"))).items).toEqual([]);
    expect((await db.select().from(followupMarks)).map((row) => row.item.split(":")[0]).sort()).toEqual(["deal", "meeting", "meeting"]);
  });
  test("a new lead and a guest who didn't come can be done, put off and put back", async () => {
    await addLead("ana", "03-09 10:00");
    const meeting = `meeting:${await add("meeting", "03-09 10:00", "harbor", { outcome: "No show" })}`;
    const kinds = async () => (await listFollowups(await as("owner"))).items.map((one) => one.kind).filter((kind) => kind !== "deal");
    expect(await kinds()).toEqual(["lead", "no_show"]);
    for (const item of ["lead:p-ana", meeting]) for (const [action, until] of [["done", null], ["snooze", "2027-03-12"]] as const) {
      const body = API.markFollowup.body.parse({ item, action, until });
      for (let i = 0; i < 2; i++) await markFollowup(await as("owner"), body.item, action, until);
      expect(await kinds()).toEqual([item === meeting ? "lead" : "no_show"]);
      await oldMarks(db, NOW);
      expect(await kinds()).toHaveLength(1);
      await unmarkFollowup(await as("owner"), item);
      expect(await kinds()).toEqual(["lead", "no_show"]);
    }
    expect((await log()).filter((line) => line.endsWith("lead p-ana"))).toEqual(["followup.done lead p-ana", "followup.undo lead p-ana", "followup.snooze lead p-ana", "followup.undo lead p-ana"]);
    // Nobody owns the lead in the CRM, so a colleague can't touch it.
    expect(await code(mark("lead:p-ana", "done"))).toBe("followup_gone");
  });
  test("putting it back works, and doing so twice changes nothing", async () => {
    await mark("deal:d-harbor", "done");
    for (let i = 0; i < 2; i++) await unmarkFollowup(await as("editor"), "deal:d-harbor");
    expect(await names("editor")).toEqual(["harbor Clinic"]);
    expect(await log()).toEqual(["followup.done deal d-harbor", "followup.undo deal d-harbor"]);
  });
  test("another person's and one that doesn't exist sound the same, and a day has to be ahead", async () => {
    expect(await code(mark("deal:d-field", "done"))).toBe("followup_gone");
    expect(await code(mark("deal:ghost", "done"))).toBe("followup_gone");
    expect(await code(unmarkFollowup(await as("editor"), "deal:d-field"))).toBe("followup_gone");
    for (const day of ["2027-03-10", "2027-06-09", null]) expect(await code(mark("deal:d-harbor", "snooze", day)), String(day)).toBe("followup_until");
    expect(await code(markFollowup(await as("owner"), "deal:d-field", "done", null))).toBe(null);
  });
  test("someone who lost the right a moment ago changes nothing", async () => {
    const before = await as("editor");
    await db.update(user).set({ role: "reader" }).where(eq(user.id, "person-editor"));
    expect(await code(markFollowup(before, "deal:d-harbor", "done", null))).toBe("no_access");
    expect(await db.select().from(followupMarks)).toEqual([]);
  });
  test("old marks, and marks of what is gone, are deleted at night", async () => {
    const id = await add("email", "03-03 10:00", "harbor", { direction: "in" });
    const row = (item: string, updatedAt = NOW) => ({ id: item, item, action: "done" as const, updatedAt });
    await db.insert(followupMarks).values([row(`email:${id}`), row("deal:d-harbor"), row("deal:ghost"), row("meeting:ghost"), row("deal:d-field", new Date("2026-10-01T00:00:00Z"))]);
    await oldMarks(db, NOW);
    expect((await db.select().from(followupMarks)).map((one) => one.item).sort()).toEqual(["deal:d-harbor", `email:${id}`]);
  });
});

test("a flood of new leads leaves room for everyone else, and a reader gets no names", async () => {
  for (let n = 0; n < MOST_LEADS + 5; n++) await addLead(`n${n}`, "03-09 10:00");
  const { items, total, noShows } = await listFollowups(await as("owner"));
  expect([items.length, total, noShows]).toEqual([MOST_LEADS + 4, MOST_LEADS + 9, true]);
  expect(items[0]).toMatchObject({ kind: "lead", person: expect.stringContaining("contact"), lead: { channel: "Website", hours: 9 } });
  await addCompany("pond", { owner: "rea" }); await addLead("lea", "03-09 10:00", { companyId: "c-pond" });
  expect((await listFollowups(await as("reader"))).items.find((one) => one.kind === "lead")).toMatchObject({ person: null, company: { name: "pond Clinic" } });
});
test("with a CRM whose meetings don't say who came, the page says that it can't know", async () => {
  expect(await listFollowups(await as("editor"))).toMatchObject({ noShows: true, silent: [], crms: ["HubSpot"] });
  await db.update(sources).set({ kind: "salesforce" }).where(eq(sources.id, "crm"));
  expect(await listFollowups(await as("editor"))).toMatchObject({ state: "ok", noShows: false, silent: ["Salesforce"], crms: ["Salesforce"], total: 1 });
});
test("the page knows the usual hours for a new lead", () => expect(USUAL_LEAD_HOURS).toBe(STANDARD_RULES.leadHours));
test("two open deals of one company are two lines", async () => {
  await db.insert(deals).values({ id: "d-two", sourceId: "crm", externalId: "d-two", companyId: "c-harbor", ownerId: "ed", name: "Second", stage: "Demo", createdOn: at("01-04 09:00"), isOpen: true, isWon: false });
  expect((await listFollowups(await as("editor"))).items.map((one) => one.deal!.name).sort()).toEqual(["Second", "harbor deal"]);
});
test("the setup page brings the rules and who is who", async () => {
  const response = await send("GET", "/api/followups/setup", "owner", {}, env, followupsRoutes);
  expect(API.followupSetup.returns.parse(await response.json())).toMatchObject({ rulesFrom: "standard", ruleFact: null, people: expect.any(Array) });
});
