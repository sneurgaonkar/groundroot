// The newer fields of a CRM: who owns a record, where a company is, its contract,
// why a deal ended, who opted out, and who is on a deal.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { newId } from "../core/ids.ts";
import { openConnector } from "../connectors/index.ts";
import { onPipedrive, settings, world } from "../connectors/pipedrive/test-fake.ts";
import { dealPeople, deals, people, sources, user } from "../db/schema.ts";
import { db, request } from "../ops/test-helpers.ts";
import { yourDataRoutes } from "../your-data/routes.ts";
import { company, contact, deal, owner } from "./fake-connector.ts";
import { addOurs } from "./test-company.ts";
import { addSource, count, later, noted, sourceOf, sync, TUESDAY } from "./test-kit.ts";

beforeEach(async () => { await addOurs(); });
afterEach(() => void vi.restoreAllMocks());

const all = async <T = Record<string, unknown>>(sql: string) => (await env.DB.prepare(sql).all<T>()).results;
const companyNow = async (id = "c1") => (await all(`SELECT c.region, c.contract_starts_on, c.renews_on, o.name AS owner FROM companies c LEFT JOIN owners o ON o.id = c.owner_id WHERE c.external_id = '${id}'`))[0];
const personNow = async (id = "p1") => (await all(`SELECT p.job_title, p.opted_out_at, o.name AS owner FROM people p LEFT JOIN owners o ON o.id = p.owner_id WHERE p.external_id = '${id}'`))[0];
const onDeal = (id = "d1") => all(`SELECT p.external_id AS who, l.in_crm, l.crm_role, l.role, l.set_by FROM deal_people l JOIN people p ON p.id = l.person_id JOIN deals d ON d.id = l.deal_id WHERE d.external_id = '${id}' ORDER BY who`);
const link = (who: string, in_crm: number, crm_role: string | null = null, role: string | null = null, set_by: string | null = null) => ({ who, in_crm, crm_role, role, set_by });
const FULL = {
  owners: [owner(1), owner(2)], companies: [company(1, { ownerExternalId: "o1", region: "North", contractStartsOn: "2026-04-01", renewsOn: "2027-04-01" }), company(2)],
  contacts: [contact(1, { ownerExternalId: "o2", jobTitle: "Head of Finance", optedOut: true }), contact(2, { optedOut: false }), contact(3)],
  deals: [deal(1, { isOpen: false, stage: "Closed lost", closedAt: "2027-01-08T15:00:00.000Z", closeReason: "Too expensive", people: [{ contactExternalId: "p1", role: "Decision maker" }, { contactExternalId: "p2", role: null }, { contactExternalId: "gone", role: null }] })],
};

describe("what a CRM knows", () => {
  test("fills every field, and a second sync changes nothing", async () => {
    await addSource();
    expect((await sync(FULL)).status).toBe("ok");
    expect(await companyNow()).toEqual({ region: "North", contract_starts_on: "2026-04-01", renews_on: "2027-04-01", owner: "Owner 1" });
    expect(await personNow()).toEqual({ job_title: "Head of Finance", opted_out_at: TUESDAY.getTime(), owner: "Owner 2" });
    expect(await all("SELECT p.external_id AS person, o.name AS owner FROM leads l LEFT JOIN people p ON p.id = l.person_id LEFT JOIN owners o ON o.id = l.owner_id ORDER BY person")).toEqual([{ person: "p1", owner: "Owner 2" }, { person: "p2", owner: null }, { person: "p3", owner: null }]);
    expect(await all("SELECT close_reason FROM deals")).toEqual([{ close_reason: "Too expensive" }]);
    expect(await onDeal()).toEqual([link("p1", 1, "Decision maker"), link("p2", 1)]);

    const tables = ["companies", "people", "leads", "deals", "deal_people"];
    const rows = () => Promise.all(tables.map(async (table) => (await all(`SELECT * FROM ${table} ORDER BY id`)).map((row) => ({ ...row, updated_at: null }))));
    const before = await rows();
    await sync(FULL, { now: later(1), twice: true });
    // The day someone opted out stays the day it was first seen.
    expect(await rows()).toEqual(before);
  });

  test("a route that can't tell leaves what is saved, and an empty field at the tool empties it", async () => {
    await addSource();
    await sync(FULL);
    await sync({ ...FULL, companies: [company(1), company(2)], contacts: [contact(1), contact(2), contact(3)], deals: [deal(1, { isOpen: false, stage: "Closed lost" })] }, { now: later(1) });
    expect([await companyNow(), (await personNow())!.job_title, (await onDeal()).length, await count("deals", "close_reason = 'Too expensive'")]).toEqual([{ region: "North", contract_starts_on: "2026-04-01", renews_on: "2027-04-01", owner: "Owner 1" }, "Head of Finance", 2, 1]);
    await sync({ ...FULL, companies: [company(1, { ownerExternalId: null, region: null, contractStartsOn: null, renewsOn: null }), company(2)], contacts: [contact(1, { ownerExternalId: null, jobTitle: null, optedOut: false }), contact(2), contact(3)], deals: [deal(1, { closeReason: null, people: [] })] }, { now: later(2) });
    expect([await companyNow(), await personNow(), await onDeal(), await count("deals", "close_reason IS NULL")]).toEqual([{ region: null, contract_starts_on: null, renews_on: null, owner: null }, { job_title: null, opted_out_at: null, owner: null }, [], 1]);
  });

  test("a record that says more than the one beside it doesn't change that one", async () => {
    await addSource();
    await sync({ companies: [company(1, { region: "North" }), company(2, { region: "South" })] });
    await sync({ companies: [company(1, { region: "West" }), company(2)] }, { now: later(1) });
    expect([(await companyNow("c1"))!.region, (await companyNow("c2"))!.region]).toEqual(["West", "South"]);
  });
});

describe("the people on a deal", () => {
  const ids = async () => ({ deal: (await db.select({ id: deals.id }).from(deals))[0]!.id, person: Object.fromEntries((await db.select({ id: people.id, ref: people.externalId }).from(people)).map(({ id, ref }) => [ref, id])) as Record<string, string> });
  const withPeople = (...who: string[]) => ({ ...FULL, deals: [deal(1, { people: who.map((contactExternalId) => ({ contactExternalId, role: "Influencer" })) })] });

  test("what someone adds here stays, whatever the CRM says later", async () => {
    await db.insert(user).values({ id: "u1", name: "Maya Ferris", email: "maya@harborlane.example", emailVerified: true, role: "editor" } as never);
    await addSource();
    await sync(withPeople("p1", "p2"));
    const { deal: dealId, person } = await ids();
    // A role for someone from the CRM, and a person whom the CRM doesn't have on the deal.
    await env.DB.prepare("UPDATE deal_people SET role = 'pays', set_by = 'u1' WHERE person_id = ?1").bind(person.p1!).run();
    await db.insert(dealPeople).values({ id: newId(), dealId, personId: person.p3!, inCrm: false, role: "uses", setBy: "u1" });
    await sync(withPeople(), { now: later(1) });
    expect(await onDeal()).toEqual([link("p1", 0, null, "pays", "u1"), link("p3", 0, null, "uses", "u1")]);
    // The CRM now has both. Their roles here are as they were.
    await sync(withPeople("p1", "p3"), { now: later(2) });
    expect(await onDeal()).toEqual([link("p1", 1, "Influencer", "pays", "u1"), link("p3", 1, "Influencer", "uses", "u1")]);
  });

  test("a list that isn't whole takes nobody away", async () => {
    await addSource();
    await sync(withPeople("p1", "p2"));
    await sync({ ...FULL, deals: [deal(1, { people: [{ contactExternalId: "p3", role: null }], morePeople: true })] }, { now: later(1) });
    expect((await onDeal()).map(({ who }) => who)).toEqual(["p1", "p2", "p3"]);
  });

  test("two contacts that become one keep their deals, and the role that was set here", async () => {
    await addSource();
    await sync({ ...FULL, deals: [deal(1, { people: [{ contactExternalId: "p1", role: null }, { contactExternalId: "p2", role: null }] }), deal(2, { people: [{ contactExternalId: "p1", role: null }] })] });
    const { person } = await ids();
    await env.DB.prepare("UPDATE deal_people SET role = 'decides' WHERE person_id = ?1 AND deal_id = (SELECT id FROM deals WHERE external_id = 'd1')").bind(person.p1!).run();
    await sync({ ...FULL, contacts: [contact(2, { mergedFrom: ["p1"] }), contact(3)], deals: [deal(1), deal(2)] }, { now: later(1) });
    expect([await onDeal("d1"), await onDeal("d2")]).toEqual([[link("p2", 1, null, "decides")], [link("p2", 1)]]);
  });
});

test("a file knows owners by name: one owner for each name, until the tool itself says who they are", async () => {
  await addSource();
  await sync({ companies: [company(1, { ownerName: "Maya Ferris" }), company(2, { ownerName: " maya ferris" }), company(3, { ownerName: null })], contacts: [contact(1, { ownerName: "Jonas Reed" })] });
  expect([(await companyNow("c1"))!.owner, (await companyNow("c2"))!.owner, (await companyNow("c3"))!.owner, (await personNow())!.owner].map((name) => String(name).toLowerCase())).toEqual(["maya ferris", "maya ferris", "null", "jonas reed"]);
  expect(await count("owners")).toBe(2);
  // No name stands in an ID.
  expect(await count("owners", "external_id LIKE '%maya%'")).toBe(0);
  await sync({ owners: [owner(1, { name: "Maya Ferris" })], companies: [company(1, { ownerExternalId: "o1" })] }, { now: later(1) });
  expect(await all("SELECT external_id GLOB 'name:*' AS by_name, is_active FROM owners ORDER BY by_name, name")).toEqual([{ by_name: 0, is_active: 1 }, { by_name: 1, is_active: 0 }, { by_name: 1, is_active: 0 }]);
});

test("a reason or a region that named a forgotten person doesn't come back with the next sync", async () => {
  const name = "Odalys Vantrell", email = "odalys@vantrell.example";
  const script = { ...FULL, companies: [company(1, { region: `Area of ${name}` }), company(2, { region: "North" })], contacts: [contact(1, { name, email }), contact(2, { jobTitle: `Assistant to ${name}` }), contact(3, { jobTitle: "Buyer" })], deals: [deal(1, { closeReason: `${name} left`, people: [{ contactExternalId: "p1", role: "Champion" }, { contactExternalId: "p2", role: null }] })] };
  await addSource();
  await sync(script);
  const response = await request("POST", "/api/your-data/forget", "owner", { body: JSON.stringify({ email, name, picked: [], confirm: "forget" }), headers: { "content-type": "application/json" } }, env, yourDataRoutes);
  expect(response.status).toBe(200);
  for (const day of [1, 2]) {
    await sync(script, { now: later(day) });
    expect(await count("people", "external_id = 'p1'")).toBe(0);
    expect((await onDeal()).map(({ who }) => who)).toEqual(["p2"]);
    expect([await count("deals", "close_reason IS NOT NULL"), await all("SELECT region FROM companies ORDER BY external_id"), await all("SELECT job_title FROM people ORDER BY external_id")]).toEqual([0, [{ region: null }, { region: "North" }], [{ job_title: null }, { job_title: "Buyer" }]]);
  }
});

test("deals that were here before get their people at the next sync, and after that nothing is asked again", async () => {
  const at = "2026-12-01T15:00:00Z", person = (id: number) => ({ id, name: `Person ${id}`, emails: [], org_id: null, owner_id: 1, add_time: at, update_time: at });
  const data = world({ persons: [1, 2].map(person), deals: [{ id: 1, title: "Deal 1", stage_id: 11, pipeline_id: 1, status: "open", value: 10, currency: "USD", owner_id: 1, org_id: null, person_id: 1, add_time: at, update_time: at, participants: [1, 2] }] });
  const asked = async (day: number) => { const sent = onPipedrive(data); expect((await sync({ open: openConnector } as never, { now: later(day) })).status).toBe("ok"); return sent.filter(({ path }) => path.endsWith("/participants")).length; };
  await addSource("s1", { kind: "pipedrive" }, settings);
  await asked(0);
  // As it was before Groundroot knew about them.
  await env.DB.prepare("DELETE FROM deal_people").run();
  expect(await asked(1)).toBe(1);
  expect((await onDeal("1")).map(({ who }) => who)).toEqual(["1", "2"]);
  expect([await asked(2), await asked(3)]).toEqual([0, 0]);
});

describe("fields that an owner picked", () => {
  const extras = async () => [await all("SELECT extra_json FROM companies ORDER BY external_id"), await all("SELECT extra_json FROM deals")].map((rows) => rows.map(({ extra_json }) => JSON.parse(String(extra_json))));

  test("are saved with the record, stay if the tool can't tell, and go when they are empty", async () => {
    await addSource();
    const script = { ...FULL, companies: [company(1, { extra: { area: "North", seats: 40 } }), company(2, { extra: { seats: 7 } })], deals: [deal(1, { extra: { pilot: true } })] };
    await sync(script, { twice: true });
    expect(await extras()).toEqual([[{ area: "North", seats: 40 }, { seats: 7 }], [{ pilot: true }]]);
    await sync({ ...script, companies: [company(1), company(2, { extra: null })] }, { now: later(1) });
    expect(await extras()).toEqual([[{ area: "North", seats: 40 }, null], [{ pilot: true }]]);
  });

  test("one that names a forgotten person loses that value, and the next sync doesn't bring it back", async () => {
    const name = "Odalys Vantrell", email = "odalys@vantrell.example";
    const script = { ...FULL, companies: [company(1, { extra: { boss: `Ask ${name}`, seats: 40 } }), company(2)], contacts: [contact(1, { name, email }), contact(2), contact(3)], deals: [deal(1, { extra: { won_by: name } })] };
    await addSource();
    await sync(script);
    expect((await request("POST", "/api/your-data/forget", "owner", { body: JSON.stringify({ email, name, picked: [], confirm: "forget" }), headers: { "content-type": "application/json" } }, env, yourDataRoutes)).status).toBe(200);
    for (const day of [0, 1]) {
      if (day > 0) await sync(script, { now: later(day) });
      expect(JSON.stringify(await extras())).not.toContain("Vantrell");
    }
  });

  test("a choice that is made while a sync runs starts one more, and only one", async () => {
    await addSource("s1", { syncRulesJson: { rev: "one" } });
    const starter = noted();
    await sync(FULL, { using: starter.env });
    expect(starter.started).toEqual([]);
    await sync(FULL, { using: starter.env, now: later(1), afterStep: (name) => { if (name.startsWith("companies")) void db.update(sources).set({ syncRulesJson: { rev: "two" } }).run(); } });
    expect(starter.started).toHaveLength(1);
    expect((await sourceOf()).syncRulesJson).toEqual({ rev: "two" });
  });
});
