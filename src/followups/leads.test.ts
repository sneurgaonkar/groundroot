import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { suggestionsFor } from "../../sample/deal-people-key.ts";
import { generateSample } from "../../sample/generate.ts";
import { loadSample } from "../../sample/index.ts";
import { send } from "../connectors/send.ts";
import { API } from "../core/contract.ts";
import { localDay } from "../core/dates.ts";
import { auditEvents, companies, leads, owners, people, proposals, routingRules } from "../db/schema.ts";
import { request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { listNewLeads, orderRoutingRules, removeRoutingRule, saveRoutingRule } from "./leads.ts";
import { followupsRoutes } from "./routes.ts";
import { turnOf } from "./routing.ts";
import { addCompany, addLead, addTeam, as, db } from "./test-kit.ts";

const look = async (role: "owner" | "editor" | "reader" = "editor") => listNewLeads(await as(role));
const suggested = async (name = "ana") => { const found = (await look()).leads.find(({ id }) => id === `p-${name}`)!.suggestion; return found && [found.owner, found.rule?.name ?? "company", found.turns]; };
const anyone = { enabled: true, regions: [], segments: [], minEmployees: null, maxEmployees: null };
const rule = async (id: string, ownerIds: string[], more: Partial<Parameters<typeof saveRoutingRule>[2]> = {}) => saveRoutingRule(await as("editor"), id, { name: `Rule ${id}`, ownerIds, ...anyone, ...more });
/** Someone who has an owner, so that we know that the CRM tells us. */
const addOwned = () => addLead("owned", "03-08 10:00", { ownerId: "ed" });

describe("who a new lead could go to", () => {
  beforeEach(async () => {
    await addTeam();
    await addOwned();
    await addCompany("oak", { deal: false });
    await addLead("ana", "03-09 10:00", { companyId: "c-oak" });
  });
  const company = (values: Partial<typeof companies.$inferInsert>) => db.update(companies).set(values).where(eq(companies.id, "c-oak"));

  test("the owner of the company always wins, whatever the rules say, unless they left", async () => {
    await company({ ownerId: "zoe", region: "West" });
    await rule("west", ["ed"], { regions: ["West"] });
    await rule("all", ["rea"]);
    expect(await suggested()).toEqual(["Zoe Mock", "company", false]);
    await orderRoutingRules(await as("editor"), ["all", "west"]);
    expect(await suggested()).toEqual(["Zoe Mock", "company", false]);
    await db.update(owners).set({ isActive: false }).where(eq(owners.id, "zoe"));
    expect(await suggested()).toEqual(["Rea Mock", "Rule all", false]);
  });
  test("then the first rule from the top that fits, by region, kind of company and size", async () => {
    await rule("west", ["ed"], { regions: ["west "] });
    await rule("large", ["rea"], { segments: ["Clinic group"], minEmployees: 100, maxEmployees: 200 });
    expect(await suggested()).toBeNull();
    await company({ segment: "clinic group", employees: 99 });
    expect(await suggested()).toBeNull();
    for (const employees of [100, 200]) { await company({ employees }); expect(await suggested()).toEqual(["Rea Mock", "Rule large", false]); }
    await company({ employees: 201 });
    expect(await suggested()).toBeNull();
    await company({ region: "West", employees: 150 });
    expect(await suggested()).toEqual(["Ed Mock", "Rule west", false]);
    await rule("west", ["ed"], { regions: ["West"], enabled: false });
    expect(await suggested()).toEqual(["Rea Mock", "Rule large", false]);
  });
  test("a rule whose people all left is skipped, and says so", async () => {
    await rule("gone", ["zoe"]);
    await rule("all", ["ed"]);
    await db.update(owners).set({ isActive: false }).where(eq(owners.id, "zoe"));
    expect(await suggested()).toEqual(["Ed Mock", "Rule all", false]);
    expect((await look()).rules[0]).toMatchObject({ name: "Rule gone", owners: [], gone: 1 });
  });
  test("taking turns gives the same lead the same person on every visit, and one company one person", async () => {
    await rule("all", ["ed", "rea", "zoe"]);
    await addLead("ben", "03-09 12:00", { companyId: "c-oak" });
    const first = await suggested();
    expect(first![2]).toBe(true);
    expect(await suggested("ben")).toEqual(first);
    await addLead("newer", "03-10 10:00");
    await rule("all", ["zoe", "ed", "rea"]);
    expect(await suggested()).toEqual(first);
  });
  test("only new leads without any owner, from the last 30 days, and nobody of ours", async () => {
    await addLead("old", "01-20 10:00");
    await addLead("import", "03-08 10:00", { createdByImport: true });
    await addLead("contact", "03-08 10:00");
    await db.update(people).set({ ownerId: "ed" }).where(eq(people.id, "p-contact"));
    await addLead("ours", "03-08 10:00");
    await db.update(people).set({ isInternal: true }).where(eq(people.id, "p-ours"));
    await addLead("free", "03-08 10:00");
    expect((await look()).leads.map(({ id }) => id)).toEqual(["p-ana", "p-free"]);
  });
  test("a CRM that names no owner at all is unknown, and not full of free leads", async () => {
    await db.update(leads).set({ ownerId: null });
    expect(await look()).toMatchObject({ state: "silent", silent: ["HubSpot"], total: 0, leads: [] });
    await db.delete(leads);
    expect(await look()).toMatchObject({ state: "none", leads: [] });
  });
  test("a reader sees the company and never the contact, and can't change a rule", async () => {
    expect(await look("reader")).toMatchObject({ canEdit: false, leads: [{ person: null, company: { name: "oak Clinic" } }] });
    await expect(saveRoutingRule(await as("reader"), "r1", { name: "Mine", ownerIds: ["ed"], ...anyone })).rejects.toMatchObject({ code: "no_access" });
    expect(await db.select().from(routingRules)).toEqual([]);
  });
});

test("turns are spread evenly, and when someone leaves only their leads move", () => {
  const all = ["a", "b", "c", "d"], ids = Array.from({ length: 4000 }, (_, i) => `lead-${i}`);
  const before = ids.map((id) => turnOf(all, id));
  for (const owner of all) expect(Math.abs(before.filter((one) => one === owner).length - 1000)).toBeLessThan(120);
  const after = ids.map((id) => turnOf(all.slice(1), id));
  expect(ids.every((_, i) => before[i] === "a" || before[i] === after[i])).toBe(true);
});

describe("the rules", () => {
  beforeEach(async () => { await addTeam(); await addOwned(); });
  const names = async () => (await look()).rules.map(({ name }) => name);

  test("saving, deleting and moving twice does it once", async () => {
    await rule("a", ["ed", "ed"]); await rule("a", ["ed", "ed"]); await rule("b", ["rea"]);
    expect((await look()).rules.map(({ id, ownerIds }) => [id, ownerIds])).toEqual([["a", ["ed"]], ["b", ["rea"]]]);
    for (let i = 0; i < 2; i++) await orderRoutingRules(await as("editor"), ["b", "a"]);
    expect(await names()).toEqual(["Rule b", "Rule a"]);
    for (let i = 0; i < 2; i++) await removeRoutingRule(await as("editor"), "b");
    expect(await names()).toEqual(["Rule a"]);
    expect((await db.select().from(auditEvents)).map(({ action }) => action).sort()).toEqual(["routing.order", "routing.remove", "routing.save", "routing.save", "routing.save"]);
  });
  test("refuses someone who isn't an owner in the CRM, an order that is out of date, and too many", async () => {
    await expect(rule("x", ["nobody"])).rejects.toMatchObject({ code: "rule_owner_gone" });
    await rule("a", ["ed"]);
    for (const ids of [[], ["a", "b"], ["a", "a"]]) await expect(orderRoutingRules(await as("editor"), ids)).rejects.toMatchObject({ code: "rules_changed" });
    for (let i = 1; i < 20; i++) await rule(`r${i}`, ["ed"]);
    await expect(rule("more", ["ed"])).rejects.toMatchObject({ code: "rules_full" });
    await rule("a", ["rea"], { name: "Changed" });
    expect((await names())[0]).toBe("Changed");
  });
  test("conditions that this version can't read fit nobody", async () => {
    await addLead("ana", "03-09 10:00");
    await db.insert(routingRules).values({ id: "new", position: 1, name: "From later", enabled: true, conditionsJson: { regions: "West" }, ownerIdsJson: ["ed"] });
    expect(await suggested()).toBeNull();
    expect((await look()).rules[0]).toMatchObject({ conditions: null });
  });
});

describe("no owner is written anywhere", () => {
  test("nothing on this page changes a lead, a contact or a company, or asks a CRM for anything", async () => {
    await addTeam();
    await addOwned();
    await addLead("ana", "03-09 10:00");
    const records = async () => [await db.select().from(leads), await db.select().from(people), await db.select().from(companies), await db.select().from(proposals)];
    const before = await records();
    const asked = vi.spyOn(globalThis, "fetch");
    await rule("all", ["ed", "rea"]);
    await look();
    await orderRoutingRules(await as("editor"), ["all"]);
    await removeRoutingRule(await as("editor"), "all");
    expect(asked).not.toHaveBeenCalled();
    asked.mockRestore();
    expect(await records()).toEqual(before);
  });
  test("a try to write an owner to HubSpot is refused before it leaves", async () => {
    const asked = vi.spyOn(globalThis, "fetch");
    for (const [object, method, body] of [["contacts", "PATCH", { properties: { hubspot_owner_id: "1" } }], ["companies", "PATCH", { properties: { hubspot_owner_id: "1" } }], ["contacts/batch", "POST", { inputs: [{ id: "1", properties: { hubspot_owner_id: "1" } }] }]] as const) {
      const address = `https://api.hubapi.com/crm/v3/objects/${object}/${object.endsWith("batch") ? "update" : "1"}`;
      await expect(send("hubspot", address, { method, body, key: "made-up" } as never), object).rejects.toMatchObject({ code: "tool_action_refused" });
    }
    expect(asked).not.toHaveBeenCalled();
    asked.mockRestore();
  });
});

test("who may open and change what", async () => {
  await addTeam();
  const sendJson = (method: string, path: string, role: (typeof ROLES_AND_NOBODY)[number], body?: object) => request(method, path, role, body ? { body: JSON.stringify(body), headers: { "content-type": "application/json" } } : {}, env, followupsRoutes);
  for (const role of ROLES_AND_NOBODY) {
    expect((await sendJson("GET", "/api/followups/leads", role)).status).toBe(role ? 200 : 401);
    const team = role === "reader" ? 403 : role ? 409 : 401;
    expect((await sendJson("POST", "/api/followups/rules/r1", role, { name: "One", ownerIds: ["o1"], ...anyone })).status).toBe(team);
    expect((await sendJson("POST", "/api/followups/rules-order", role, { ids: ["r1"] })).status).toBe(team);
    expect((await sendJson("DELETE", "/api/followups/rules/r1", role)).status).toBe(team === 409 ? 200 : team);
  }
  expect((await sendJson("POST", "/api/followups/rules/r1", "editor", { name: "One", ownerIds: ["o1"], ...anyone, minEmployees: 9, maxEmployees: 3 })).status).toBe(400);
});

test("the sample matches its answer key, and a rule made on it goes with it", async () => {
  await addTeam();
  const { workspace } = await as("owner"), now = new Date();
  await loadSample(env, workspace, now, { actorId: "person-owner" });
  const view = await listNewLeads({ ...(await as("owner")), now });
  const key = suggestionsFor(generateSample(localDay(now, workspace.timeZone), workspace.timeZone), now);
  expect(view.leads.map(({ id, suggestion }) => ({ lead: id, by: suggestion && (suggestion.rule?.name ?? "company") }))).toEqual(key.map(({ lead, by }) => ({ lead, by })));
  for (const [i, { owners: possible }] of key.entries()) expect(possible).toContain(view.leads[i]!.suggestion?.owner);
  expect(new Set(key.map(({ by }) => by)).size).toBeGreaterThan(2);
  expect(() => API.newLeads.returns.parse(view)).not.toThrow();
  await saveRoutingRule({ ...(await as("editor")), now }, "mine", { name: "Mine", ownerIds: ["smp_owner_02"], ...anyone });
  expect(await db.select({ id: routingRules.id }).from(routingRules).where(eq(routingRules.name, "Mine"))).toEqual([{ id: "smp_mine" }]);
});
