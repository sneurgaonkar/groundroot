import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { ROLE_OF_TITLE, peopleInDeal } from "../../sample/deal-people-key.ts";
import { generateSample } from "../../sample/generate.ts";
import { loadSample } from "../../sample/index.ts";
import { localDay } from "../core/dates.ts";
import { auditEvents, dealPeople, deals, facts, people } from "../db/schema.ts";
import { add, addCompany, addPerson, addTeam, addToCalendar, as, db, NOW } from "../followups/test-kit.ts";
import { addWorkspace, request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { readInvolved, setDealRole } from "./involved.ts";
import { guessRole, personasOf, roleFromCrm } from "./roles.ts";
import { accountsRoutes } from "./routes.ts";

const look = async (role: "owner" | "editor" | "reader" = "editor", company = "c-oak") => { const { workspace } = await as(role); return readInvolved({ db, workspace, role, now: NOW }, company); };
const deal = async () => (await look()).deals[0]!;
const roles = async () => Object.fromEntries((await deal()).people!.map(({ id, role, from }) => [id, [role, from]]));
const link = (personId: string, more: Partial<typeof dealPeople.$inferInsert> = {}) => db.insert(dealPeople).values({ id: `dp-${personId}`, dealId: "d-oak", personId, inCrm: true, ...more });
const persona = (key: string, statement: string) => db.insert(facts).values({ id: key, key: `persona.${key}`, type: "persona", statement, status: "approved" } as never);
const editor = { id: "person-editor", ipHash: "ip" };

describe("roles", () => {
  test("a title means a role only when a fixed word says so", () => {
    const said = Object.fromEntries(["CEO", "Product owner", "Practice Owner", "Assistant to the CEO", "Finance Director", "IT manager", "Head of People", "VP, Operations", "Head nurse", "Visitor", "Legal counsel", "Procurement lead", "Edith", "HR business partner"].map((title) => [title, guessRole(title, [])]));
    expect(said).toEqual({ CEO: "decides", "Product owner": "uses", "Practice Owner": "decides", "Assistant to the CEO": "uses", "Finance Director": "pays", "IT manager": "checks", "Head of People": "decides", "VP, Operations": "decides", "Head nurse": "uses", Visitor: null, "Legal counsel": "checks", "Procurement lead": "checks", Edith: null, "HR business partner": "uses" });
  });
  test("the CRM's own words map to a role, and a champion is none of the four", () => {
    expect(["DECISION_MAKER", "Budget Holder", "End user", "Legal & Compliance", "Champion", ""].map(roleFromCrm)).toEqual(["decides", "pays", "uses", "checks", null, null]);
  });
  test("what Brain says about a persona comes before the title's own words", () => {
    const personas = personasOf([{ key: "persona.operations_lead", statement: "The operations lead signs the contract.", valueJson: null }, { key: "persona.nurse", statement: "Nurses work nights.", valueJson: { role: "checks" } }, { key: "persona.visitor", statement: "Comes by.", valueJson: null }]);
    expect(personas.map(({ name, roles: theirs }) => [name, theirs])).toEqual([["operations lead", ["decides"]], ["nurse", ["checks"]]]);
    expect([guessRole("Operations Lead, East", personas), guessRole("Head nurse", personas), guessRole("Team lead", personas)]).toEqual(["decides", "checks", "uses"]);
  });
});

describe("who is involved", () => {
  beforeEach(async () => { await addTeam(); await addCompany("oak"); });

  test("a deal with one contact says one, however often they are in the CRM", async () => {
    expect((await deal()).count).toBe(0);
    await link("p-oak");
    await addPerson("twin", "c-oak", { emailHash: "hash-oak" });
    await link("p-twin");
    await add("email", "03-02 10:00", "oak", { personId: "p-twin" });
    expect(await deal()).toMatchObject({ count: 1, people: [{ id: "p-oak" }] });
  });

  test("people come from the CRM's links, from what happened and from calendar guests, and nobody of us", async () => {
    for (const name of ["mail", "guest", "ours", "other", "bulk"]) await addPerson(name, "c-oak", name === "ours" ? { isInternal: true } : {});
    await link("p-oak");
    await add("email", "03-02 10:00", "oak", { personId: "p-mail", direction: "in" });
    await add("email", "03-02 10:00", "oak", { personId: "p-bulk", subject: "Automatic reply: away", direction: "in" });
    await add("call", "03-02 11:00", "oak", { personId: "p-ours" });
    await addToCalendar("k1", "03-04 10:00", ["guest", "ours"], { companyId: "c-oak" });
    const { people: found } = await deal();
    expect(found!.map(({ id, talked }) => [id, talked]).sort()).toEqual([["p-guest", true], ["p-mail", true], ["p-oak", false]]);
  });

  test("a person's word wins over the CRM, the CRM over a guess, and a guess is never saved", async () => {
    await db.update(people).set({ jobTitle: "Owner" }).where(eq(people.id, "p-oak"));
    await link("p-oak");
    expect(await roles()).toEqual({ "p-oak": ["decides", "guess"] });
    expect(await db.select({ role: dealPeople.role }).from(dealPeople)).toEqual([{ role: null }]);
    await db.update(dealPeople).set({ crmRole: "End user" });
    expect(await roles()).toEqual({ "p-oak": ["uses", "crm"] });
    await setDealRole(db, editor, "d-oak", "p-oak", "checks", NOW);
    await setDealRole(db, editor, "d-oak", "p-oak", "checks", NOW);
    expect(await roles()).toEqual({ "p-oak": ["checks", "person"] });
    expect(await db.select({ action: auditEvents.action, target: auditEvents.targetId }).from(auditEvents)).toEqual([{ action: "deal.role", target: "d-oak" }]);
    await setDealRole(db, editor, "d-oak", "p-oak", null, NOW);
    expect(await roles()).toEqual({ "p-oak": ["uses", "crm"] });
    expect(await db.select({ inCrm: dealPeople.inCrm, setBy: dealPeople.setBy }).from(dealPeople)).toEqual([{ inCrm: true, setBy: null }]);
  });

  test("someone can be added who is in the CRM, and nobody else", async () => {
    await addPerson("pine", "c-oak");
    await addCompany("elm");
    await addPerson("ours", "c-oak", { isInternal: true });
    await setDealRole(db, editor, "d-oak", "p-pine", "pays", NOW);
    expect(await roles()).toEqual({ "p-pine": ["pays", "person"] });
    for (const id of ["p-elm", "p-ours", "p-nobody"]) await expect(setDealRole(db, editor, "d-oak", id, "pays", NOW)).rejects.toMatchObject({ code: "deal_person_gone" });
    await expect(setDealRole(db, editor, "d-none", "p-pine", "pays", NOW)).rejects.toMatchObject({ code: "not_found" });
    await expect(setDealRole(db, { id: "person-reader", ipHash: "ip" }, "d-oak", "p-pine", "uses", NOW)).rejects.toMatchObject({ code: "no_access" });
    await setDealRole(db, editor, "d-oak", "p-pine", null, NOW);
    expect(await db.select().from(dealPeople)).toEqual([]);
  });

  test("says which of Brain's personas nobody has talked to, and says so if Brain has none", async () => {
    await link("p-oak", { crmRole: "End user" });
    expect(await look()).toMatchObject({ personas: false, deals: [{ missing: [] }] });
    await persona("boss", "The practice owner signs the contract.");
    await persona("clerk", "The clerk uses it every day.");
    expect((await deal()).missing.map(({ role, why, persona: { key } }) => [role, why, key])).toEqual([["decides", "nobody", "persona.boss"], ["uses", "silent", "persona.clerk"]]);
    await add("call", "03-02 10:00", "oak", { outcome: "No answer" });
    expect((await deal()).missing).toHaveLength(2);
    await add("call", "03-03 10:00", "oak", { outcome: "Connected" });
    expect((await deal()).missing.map(({ role }) => role)).toEqual(["decides"]);
  });

  test("a reader gets counts, and no names, titles or contacts", async () => {
    await db.update(people).set({ jobTitle: "Owner" });
    await link("p-oak");
    const seen = await look("reader");
    expect(seen).toMatchObject({ contacts: null, deals: [{ count: 1, people: null, roles: [{ role: "decides", count: 1 }] }] });
    expect(JSON.stringify(seen)).not.toMatch(/oak contact|Owner/);
  });
});

test("the route is for owners and editors, and takes only the four roles", async () => {
  await addWorkspace();
  const send = (role: (typeof ROLES_AND_NOBODY)[number], body: object) => request("POST", "/api/deals/d1/people", role, { body: JSON.stringify(body), headers: { "content-type": "application/json" } }, env, accountsRoutes);
  for (const role of ROLES_AND_NOBODY) expect((await send(role, { personId: "p1", role: "pays" })).status, String(role)).toBe(role === "reader" ? 403 : role ? 404 : 401);
  expect((await send("owner", { personId: "p1", role: "boss" })).status).toBe(400);
});

test("the sample: every open deal has the people and roles that the answer key says", async () => {
  await addTeam();
  const { workspace } = await as("owner"), now = new Date();
  await loadSample(env, workspace, now, { actorId: "person-owner" });
  const rows = generateSample(localDay(now, workspace.timeZone), workspace.timeZone);
  let alone = 0;
  for (const one of (await db.select({ id: deals.id, companyId: deals.companyId, isOpen: deals.isOpen }).from(deals)).filter(({ isOpen }) => isOpen)) {
    const found = (await readInvolved({ db, workspace, role: "editor", now }, one.companyId!)).deals.find(({ id }) => id === one.id)!;
    const ids = peopleInDeal(rows, one.id, now);
    expect(found.people!.map(({ id }) => id).sort(), one.id).toEqual(ids);
    for (const { title, role } of found.people!) expect([title, role]).toEqual([title, title ? ROLE_OF_TITLE[title] : null]);
    if (ids.length === 1) alone += 1;
  }
  expect(alone).toBeGreaterThan(5);
});
