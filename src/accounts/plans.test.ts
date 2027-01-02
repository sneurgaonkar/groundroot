import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { loadSample } from "../../sample/index.ts";
import { API } from "../core/contract.ts";
import { instantOf } from "../core/dates.ts";
import { activities, activityText, calls, companies, dealEvents, deals, facts, meetings, outputs, sources, utterances, workspace } from "../db/schema.ts";
import { addWorkspace, db, request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { makeBrief, readBriefs, type BriefContext } from "./briefs.ts";
import { accountsRoutes } from "./routes.ts";

const ZONE = "America/New_York";
const NOW = new Date("2027-03-02T23:00:00Z");
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const get = async (path: string, role: (typeof ROLES_AND_NOBODY)[number] = "editor") => {
  const response = await request("GET", path, role, {}, env, accountsRoutes);
  return { status: response.status, body: (await response.json()) as any };
};
const plan = async (id = "d1") => API.plan.returns.parse((await get(`/api/deals/${id}/plan`)).body);
const account = async (id = "c1", role: "editor" | "reader" = "editor") => API.account.returns.parse((await get(`/api/accounts/${id}`, role)).body);
const synced = (id: string) => ({ id, sourceId: "crm", externalId: id });
const deal = (id: string, companyId: string, more: Partial<typeof deals.$inferInsert> = {}) => db.insert(deals).values({ ...synced(id), companyId, name: `Deal ${id}`, stage: "Demo", amount: 500_000, currency: "USD", createdOn: ago(60), isOpen: true, isWon: false, ...more });
const talk = async (id: string, companyId: string, text: string, more: Partial<typeof calls.$inferInsert> = {}, isCustomer = true) => {
  await db.insert(calls).values({ ...synced(id), companyId, title: `Call ${id}`, startedAt: ago(5), consentConfirmed: true, ...more });
  await db.insert(utterances).values({ id: `${id}-1`, callId: id, position: 1, speakerRef: "p", isCustomer, text });
};
const card = (name: string, more: object = {}, over: Partial<typeof facts.$inferInsert> = {}) => db.insert(facts).values({ id: `f-${name}`, key: `competitor.${name.toLowerCase()}`, type: "competitor", statement: `${name} is a competitor.`, valueJson: { name, ...more }, sourceType: "person", sourceRef: "x", status: "approved", version: 1, ...over } as never);

afterEach(() => { vi.useRealTimers(); });
beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  await addWorkspace({ timeZone: ZONE });
  await db.insert(sources).values({ id: "crm", kind: "hubspot", route: "direct", label: "CRM", status: "connected", allowedActions: [], lastOkAt: NOW } as never);
  await db.insert(companies).values(["c1", "c2"].map((id) => ({ ...synced(id), name: `Clinic ${id}` })));
  await card("Tarnwick", { our_edge: ["We sign for one year."], stops: ["No phone line."], good_at: ["A large calendar."], not_an_edge: ["Price."], ask_them: ["One?", "Two?", "Three?", "Four?"] });
});

test("who may open a plan", async () => {
  await deal("d1", "c1");
  for (const role of ROLES_AND_NOBODY) expect((await get("/api/deals/d1/plan", role)).status).toBe(role === "reader" ? 403 : role ? 200 : 401);
  expect((await get("/api/deals/nobody/plan")).status).toBe(404);
  await db.update(deals).set({ deletedAt: NOW });
  expect((await get("/api/deals/d1/plan")).status).toBe(404);
});

test("a mention opens one plan, and a second one doesn't open another", async () => {
  await deal("d1", "c1");
  expect((await account()).plans).toEqual([]);
  await talk("k1", "c1", "We had a demo of Tarnwick last week.", { dealId: "d1", startedAt: ago(9) });
  const one = { dealId: "d1", deal: "Deal d1", key: "competitor.tarnwick", name: "Tarnwick", on: "2027-02-21" };
  expect((await account()).plans).toEqual([one]);
  await talk("k2", "c1", "And Tarnwick called us again.");
  expect((await account()).plans).toEqual([{ ...one, on: "2027-02-25" }]);
  const found = await plan();
  expect(found.rivals).toHaveLength(1);
  expect(found.rivals[0]).toMatchObject({ times: 2, said: [{ id: "k2-1", callId: "k2", title: "Call k2", from: "call", on: "2027-02-25" }, { id: "k1-1", text: "We had a demo of Tarnwick last week." }] });
  // Nothing of the plan is kept, so there is nothing that could be there twice.
  expect(await db.select().from(outputs)).toEqual([]);
  // A reader sees no sign of it.
  expect((await account("c1", "reader")).plans).toEqual([]);
});

test("only approved competitors, only a customer's words, only with consent, and only on an open deal of that time", async () => {
  await card("Ostrelle", {}, { status: "proposed" } as never);
  await deal("d1", "c1");
  await talk("k1", "c1", "Ostrelle is on our list.");
  await talk("k2", "c1", "You know Tarnwick?", {}, false);
  await talk("k3", "c1", "Tarnwick, off the record.", { consentConfirmed: false });
  await talk("k4", "c1", "Tarnwick was in the last round.", { startedAt: ago(90) });
  await talk("k5", "c1", "We love Tarnwicks.");
  expect([(await account()).plans, (await plan()).rivals]).toEqual([[], []]);
  await deal("d2", "c2", { isOpen: false, closedAt: ago(1) });
  await talk("k6", "c2", "Tarnwick is cheaper.", { dealId: "d2" });
  expect((await account("c2")).plans).toEqual([]);
  expect(await plan("d2")).toMatchObject({ rivals: [], deal: { isOpen: false } });
});

test("texts of the CRM count only while an owner has them on, and a contact detail in one is never shown", async () => {
  await deal("d1", "c1");
  const note = async (id: string, text: string, more: Partial<typeof activities.$inferInsert> = {}) => {
    await db.insert(activities).values({ ...synced(id), kind: "note", happenedAt: ago(2), dealId: "d1", ...more });
    await db.insert(activityText).values({ id: `${id}-t`, activityId: id, text, expiresAt: new Date(NOW.getTime() + 1e10) });
  };
  await note("n1", "Long talk. They compare us with Tarnwick on price.");
  expect((await plan())).toMatchObject({ crm: false, rivals: [] });
  await db.update(sources).set({ activityKinds: ["note", "note_text"] });
  expect((await plan())).toMatchObject({ crm: true, rivals: [{ times: 1, said: [{ text: "They compare us with Tarnwick on price.", from: "crm_note", callId: null }] }] });
  await note("n2", "Ask bram@larkhollow.example about Tarnwick.", { dealId: null, companyId: "c1", happenedAt: ago(1) });
  const { rivals } = await plan();
  expect(rivals[0]!.said.map((one) => one.text)).toEqual([null, "They compare us with Tarnwick on price."]);
  expect(JSON.stringify(rivals)).not.toContain("larkhollow.example");
});

test("with no past deals it says so, and else it counts them, with a rate only from ten on", async () => {
  await deal("d1", "c1");
  await talk("k1", "c1", "Tarnwick is on our list.", { dealId: "d1" });
  const record = async () => (await plan()).rivals[0]!.record;
  expect(await record()).toEqual({ says: "No deal against Tarnwick has ended in the last 24 months, as far as we can tell, so you have no record against them yet.", won: 0, lost: 0, past: [] });
  await deal("old", "c2", { isOpen: false, closedAt: ago(800), createdOn: ago(900), closeReason: "Went with Tarnwick" });
  await deal("other", "c2", { isOpen: false, closedAt: ago(10), closeReason: "Price" });
  expect((await record()).won + (await record()).lost).toBe(0);
  await deal("e1", "c2", { isOpen: false, isWon: true, closedAt: ago(20) });
  await talk("k2", "c2", "Tarnwick was nicer to look at.", { dealId: "e1", startedAt: ago(30) });
  expect(await record()).toMatchObject({ says: "You won 1 of 1 deal against Tarnwick that ended in the last 24 months. That is too few for a rate.", past: [{ id: "e1", won: true, company: "Clinic c2", reason: null }] });
  for (let i = 0; i < 9; i++) await deal(`l${i}`, "c2", { isOpen: false, closedAt: ago(40 + i), closeReason: "Went with Tarnwick" });
  expect(await record()).toMatchObject({ won: 1, lost: 9, says: "You won 1 of 10 deals against Tarnwick that ended in the last 24 months, which is 10%.", past: [{ id: "e1" }, { id: "l0", reason: "Went with Tarnwick" }, {}, {}, {}] });
});

test("what to say is word for word from the approved card, and an empty card gives no advice", async () => {
  await card("Pellgrove");
  await deal("d1", "c1");
  await talk("k1", "c1", "It is between you, Tarnwick and Pellgrove.", { dealId: "d1" });
  const [first, second] = (await plan()).rivals;
  expect([first!.name, second!.name]).toEqual(["Pellgrove", "Tarnwick"]);
  expect(first!.card).toMatchObject({ win: [], lose: [], ask: [] });
  expect(second!.card).toEqual({ statement: "Tarnwick is a competitor.", questioned: false, win: ["We sign for one year.", "No phone line."], lose: ["A large calendar.", "Price."], ask: ["One?", "Two?", "Three?"] });
});

test("a brief names the competitor and the record with a link to the plan, and the AI gets neither", async () => {
  await deal("d1", "c1");
  await db.insert(dealEvents).values({ ...synced("ev"), dealId: "d1", field: "created", newValue: "x", origin: "crm", happenedAt: ago(60) } as never);
  await talk("k1", "c1", "Tarnwick is on our list, and we like their calendar.", { dealId: "d1" });
  await db.insert(meetings).values({ ...synced("m1"), companyId: "c1", startsAt: instantOf("2027-03-03", "10:00", ZONE), title: "Review", guestsHashJson: [] });
  const given: unknown[] = [];
  const ctx: BriefContext = { env, db, workspace: (await db.select().from(workspace))[0]!, now: NOW, ask: async (_, { material, schema }) => { given.push(material); return schema.parseAsync({ summary: ["The deal is at {{f1}}."], questions: ["What comes first?", "Who decides?", "What would settle it?"].map((ask) => ({ about: "f1", ask })) }); } };
  const brief = await makeBrief(ctx, "m1", null);
  const standing = brief.standing.map((line) => line.map((part) => part.text).join(""));
  expect(standing).toEqual(expect.arrayContaining(["Competitor that came up: Tarnwick, last on Feb 25, 2027", "Your record against Tarnwick: none yet"]));
  expect(brief.sources.map((one) => one.link)).toContain("/m/accounts?company=c1&plan=d1");
  expect(given).toHaveLength(1);
  expect(JSON.stringify((given[0] as { packet: { facts: object } }).packet.facts)).not.toContain("Tarnwick");
  expect((await readBriefs({ ...ctx }, "2027-03-03")).briefs[0]!.state).toBe("ready");
});

test("the sample company: a deal without a record, one with it, and your own cards never mix with its deals", async () => {
  await loadSample(env, { timeZone: ZONE }, NOW);
  const open = await db.select({ id: deals.id, companyId: deals.companyId }).from(deals).where(eq(deals.isOpen, true));
  const plans = await Promise.all(open.filter((one) => one.id.startsWith("smp_")).map(async (one) => ({ id: one.id, ...(await plan(one.id)) })));
  const named = plans.flatMap((one) => one.rivals.map((rival) => ({ id: one.id, ...rival })));
  expect(new Set(named.map((one) => `${one.id} ${one.key}`)).size).toBe(named.length);
  for (const one of named) expect(one.card.ask).toHaveLength(3);
  const brindlecrew = named.filter((one) => one.name === "Brindlecrew");
  expect(brindlecrew.length).toBeGreaterThan(0);
  expect(brindlecrew[0]!.record).toMatchObject({ won: 0, lost: 0, says: expect.stringMatching(/^No deal against Brindlecrew has ended/) });
  await talk("k1", "c1", "Brindlecrew is on our list.");
  await deal("d1", "c1");
  expect((await plan()).rivals).toEqual([]);
});
