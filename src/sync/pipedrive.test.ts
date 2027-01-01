// Pipedrive from end to end: the real connector, sync and numbers, with only the tool itself made up.
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { uploadRoutes } from "../connectors/csv/routes.ts";
import { openConnector } from "../connectors/index.ts";
import { change, code, HOST, onPipedrive, pastsAsked, refusal, settings, sourceId, STANDARD, TOKEN, world, type DealRow, type Options, type World } from "../connectors/pipedrive/test-fake.ts";
import { connectionRoutes } from "../connectors/routes.ts";
import { activities, companies, deals, leads, people, sources, user } from "../db/schema.ts";
import { as, db, request } from "../ops/test-helpers.ts";
import { addPrints, recordPrint } from "../your-data/forgotten.ts";
import { runSync, type Steps } from "./run.ts";
import { addOurs, COMPANIES, DEALS, OWNERS, ownerNow, PEOPLE, sameAsHubspot, STAGES, steps, type Deal } from "./test-company.ts";
import { addSource, count, later, noted, sourceOf, sync, TUESDAY } from "./test-kit.ts";

beforeEach(async () => { await addOurs(); });
afterEach(() => void vi.restoreAllMocks());

const OPEN = STAGES.filter(({ open }) => open);
const stageNumber = (name: string): number => 11 + OPEN.findIndex(({ id }) => id === name);
/** A deal in Pipedrive's words: it stays in its last open stage, and is won or lost there. */
function inPipedrive(one: Deal): DealRow {
  const last = one.steps.at(-1)!, made = one.steps[0]!.at, past: object[] = [];
  let stage = one.steps[0]!.stage, ended: string | null = null;
  one.steps.slice(1).forEach((step, i) => {
    const before = one.steps[i]!;
    if (step.stage === "Closed Won" || step.stage === "Closed Lost") { ended = step.at; past.push(change("status", "open", step.stage === "Closed Won" ? "won" : "lost", step.at)); }
    else if (step.stage !== stage) { past.push(change("stage_id", String(stageNumber(stage)), String(stageNumber(step.stage)), step.at)); stage = step.stage; }
    if (step.amount !== before.amount) past.push(change("value", String(before.amount), String(step.amount), step.at));
    if (step.close !== before.close) past.push(change("expected_close_date", before.close, step.close, step.at));
  });
  if (one.moved) past.push(change("owner_id", String(one.owner), String(one.moved.to), one.moved.at));
  const won = last.stage === "Closed Won", lost = last.stage === "Closed Lost";
  return {
    id: one.n, title: one.name, org_id: one.company, person_id: null, owner_id: ownerNow(one), pipeline_id: 1, stage_id: stageNumber(stage), status: won ? "won" : lost ? "lost" : "open", value: last.amount, currency: "USD", add_time: made,
    update_time: [last.at, one.moved?.at ?? last.at].sort().at(-1)!, expected_close_date: last.close, won_time: won ? ended : null, lost_time: lost ? ended : null, close_time: ended, custom_fields: { [code(4)]: sourceId(one.source) },
    // The newest first, to show that the order doesn't matter.
    past: past.reverse() as Record<string, unknown>[],
  };
}
const theirs = (own: Partial<World> = {}): World => world({
  organizations: COMPANIES.map(({ n, name, domain, employees }) => ({ id: n, name, website: domain, employee_count: employees, industry: 8, add_time: "2026-01-01T00:00:00Z", update_time: "2026-01-01T00:00:00Z" })),
  persons: PEOPLE.map(({ n, name, email, came, source, taken, company }) => ({ id: n, name, emails: [{ value: email, primary: true }], org_id: company ?? null, owner_id: 1, add_time: came, update_time: came, custom_fields: { [code(1)]: sourceId(source), [code(2)]: taken ?? null } })),
  deals: DEALS.map(inPipedrive), users: OWNERS.map(({ n, first, last }) => ({ id: n, name: `${first} ${last}`, email: `${first.toLowerCase()}@harborlane.example`, active_flag: true })),
  pipelines: [{ id: 1, name: "Opportunities", order_nr: 0 }], stages: OPEN.map(({ id }, i) => ({ id: 11 + i, name: id, order_nr: i, pipeline_id: 1 })), ...own,
});

test("the same company gives the same numbers through HubSpot and through Pipedrive", () => sameAsHubspot("pipedrive", settings, () => void onPipedrive(theirs()), { "Closed Won": "Won", "Closed Lost": "Lost" }));

describe("day after day", () => {
  const start = async (data: World, options?: Options, kinds: string[] = []) => { const sent = onPipedrive(data, options); await addSource("s1", { kind: "pipedrive", activityKinds: kinds }, settings); return sent; };
  const again = (days: number) => sync({ open: openConnector } as never, { now: later(days) });
  const TABLES = ["companies", "people", "leads", "deals", "deal_events", "owners", "pipelines", "stages", "activities"];
  const sizes = () => Promise.all(TABLES.map((table) => count(table)));
  const call = { id: 1, type: "call", subject: "First call", owner_id: 1, add_time: "2027-01-05T15:00:00Z", update_time: "2027-01-05T15:00:00Z", due_date: "2027-01-05", due_time: "15:00", done: true, deal_id: 1, person_id: 1, org_id: 1 };

  test("a second sync adds nothing twice, and asks for the past of a deal only if something changed", async () => {
    const data = theirs({ activities: [call] });
    const sent = await start(data, {}, ["call", "meeting", "task"]);
    expect((await again(0)).status).toBe("ok");
    const [before, its] = [await sizes(), await steps()];
    expect(await count("activities")).toBe(1);
    // The fourth deal is as it was made.
    expect(pastsAsked(sent)).toEqual([1, 2, 3]);

    const second = onPipedrive(data);
    // A Wednesday, and then a Monday, when everything is read again.
    for (const days of [1, 6]) expect((await again(days)).status).toBe("ok");
    expect(await sizes()).toEqual(before);
    expect(await steps()).toEqual(its);
    expect(pastsAsked(second)).toEqual([]);

    const changed = data.deals[3]!;
    Object.assign(changed, { stage_id: 12, update_time: "2027-01-19T15:00:00Z", past: [change("stage_id", "11", "12", "2027-01-19T15:00:00Z")] });
    const third = onPipedrive(data);
    await again(8);
    expect(pastsAsked(third)).toEqual([4]);
    expect((await steps()).filter((one) => one.deal === "Brightwave, add-on" && one.field === "stage").map(({ from, to }) => [from, to])).toEqual([[null, "Discovery"], ["Discovery", "Proposal"]]);
  });

  test("by day, someone new comes in along with the calls, once, and nobody else is touched", async () => {
    const night = theirs();
    await start(night, {}, ["call", "meeting"]);
    expect((await again(0)).status).toBe("ok");
    const before = await sizes(), at = `${later(0, 100).toISOString().slice(0, 19)}Z`;
    onPipedrive({ ...night, persons: [...night.persons.map((one, i) => (i === 0 ? { ...one, name: "Changed Name", update_time: at } : one)), { id: 90, name: "Ulla Brandt", add_time: at, update_time: at }], activities: [{ ...call, type: "meeting", outcome: 5, due_date: "2027-01-12", update_time: at }] });
    for (const minutes of [900, 1000]) expect((await sync({ open: openConnector } as never, { now: later(0, minutes), only: "activity" })).status).toBe("ok");
    expect(await sizes()).toEqual(before.map((size, i) => (["people", "leads", "activities"].includes(TABLES[i]!) ? size + 1 : size)));
    const names = (await db.select().from(people)).map(({ name }) => name);
    expect(names).toContain("Ulla Brandt");
    expect(names).not.toContain("Changed Name");
    expect(await db.select().from(activities)).toMatchObject([{ kind: "meeting", outcome: "No show" }]);
  });

  test("a stage or a person with a new name is no change", async () => {
    const data = theirs();
    await start(data);
    await again(0);
    const its = await steps();
    data.stages[0]!.name = "First talk";
    data.users[1]!.name = "Jonas Reed-Lund";
    onPipedrive(data);
    await again(1);
    expect(await steps()).toHaveLength(its.length);
    const now = await steps();
    await again(2);
    expect(await steps()).toEqual(now);
  });

  test("what the company has no field for and the user may not see is told, and goes away", async () => {
    await start(theirs({ fields: STANDARD }), { hidden: ["v1/users", "deals/archived", "v2/activities"] }, ["call", "meeting", "task"]);
    expect((await again(0)).status).toBe("ok");
    const fields = ["people_source", "people_qualified", "people_campaign", "deals_source", "deals_archived"];
    expect([...new Set((await sourceOf()).missingRights!)].toSorted()).toEqual([...fields, "owners", "activity_call", "activity_meeting", "activity_task"].toSorted());
    onPipedrive(theirs());
    expect((await again(1)).status).toBe("ok");
    expect((await sourceOf()).missingRights).toBeNull();
    // A list of users that leaves some of them out.
    onPipedrive(theirs({ users: [], deals: [{ ...inPipedrive(DEALS[3]!), owner_id: 77 }] }));
    await again(2);
    expect((await sourceOf()).missingRights).toEqual(["owners"]);
  });

  test("a deal that was deleted is marked as gone, and a user who sees nothing any more removes nothing", async () => {
    const data = theirs();
    await start(data);
    await again(0);
    onPipedrive(data, { hidden: ["v2/organizations", "v2/persons", "v2/deals"] });
    expect((await again(1)).status).not.toBe("ok");
    expect([await count("deals", "deleted_at IS NULL"), await count("people")]).toEqual([DEALS.length, PEOPLE.length]);
    onPipedrive({ ...data, deals: data.deals.slice(0, 3) });
    await db.update(sources).set({ status: "connected" });
    await again(2);
    expect(await db.select().from(deals).where(eq(deals.externalId, "4"))).toMatchObject([{ deletedAt: expect.any(Date) }]);
  });

  test("when the limit for the day is used up, the next night goes on from there", async () => {
    const many = theirs({ deals: Array.from({ length: 60 }, (_, i) => ({ ...inPipedrive(DEALS[3]!), id: i + 1 })) });
    await start(many, { instead: ({ path, url }) => (path.endsWith("/v2/deals") && url.searchParams.has("cursor") ? refusal(429) : undefined) });
    expect((await again(0)).status).toBe("partial");
    expect(await count("deals")).toBe(50);
    const sent = onPipedrive(many);
    expect((await again(1)).status).toBe("ok");
    expect(await count("deals", "deleted_at IS NULL")).toBe(60);
    expect(sent.filter(({ path }) => path.endsWith("/v2/deals"))).toHaveLength(1);
  });
});

describe("from a file to the connection", () => {
  const routes = [...connectionRoutes, ...uploadRoutes];
  const plainSteps: Steps = { run: async (_name, work) => JSON.parse(JSON.stringify((await work()) ?? null)), sleep: async () => {} };
  const workflow = noted();
  async function send(method: string, path: string, body?: BodyInit, type = "application/json") {
    const response = await request(method, path, "owner", { ...(body && { body, headers: { "content-type": type } }) }, workflow.env, routes);
    return (await response.json()) as any;
  }
  const syncNow = (now = TUESDAY) => runSync(env, workflow.started.at(-1)!, plainSteps, openConnector, () => now);
  const FILES = {
    companies: { lines: ["ID,Name,Website", ...COMPANIES.map(({ n, name, domain }) => `${n},${name},${domain}`)], match: { externalId: "ID", name: "Name", domain: "Website" } },
    contacts: { lines: ["ID,Name,Email,Person created", ...PEOPLE.map(({ n, name, email, came }) => `${n},${name},${email},${came.slice(0, 10)}`)], match: { externalId: "ID", name: "Name", email: "Email", createdAt: "Person created" } },
    deals: { lines: ["ID,Title,Organization ID,Stage,Value,Deal created", ...DEALS.map((one) => `${one.n},"${one.name}",${one.company},Discovery,${one.steps[0]!.amount},${one.steps[0]!.at.slice(0, 10)}`)], match: { externalId: "ID", name: "Title", companyExternalId: "Organization ID", stage: "Stage", amount: "Value", createdAt: "Deal created" } },
  };
  async function upload(object: keyof typeof FILES, more: string[] = []): Promise<string> {
    const { id } = await send("POST", "/api/connections", JSON.stringify({ kind: "other_crm", route: "csv" }));
    const { fileId } = await send("POST", `/api/connections/${id}/files?object=${object}`, `${[...FILES[object].lines, ...more].join("\n")}\n`, "text/csv");
    expect(await send("POST", `/api/connections/${id}/imports`, JSON.stringify({ fileId, object, match: FILES[object].match }))).toEqual({ next: "syncing", id });
    expect((await syncNow()).status).toBe("ok");
    return id as string;
  }
  const connect = (key = TOKEN, address = `https://${HOST}/pipeline`) => send("POST", "/api/connections", JSON.stringify({ kind: "pipedrive", route: "direct", key, address }));
  beforeEach(async () => { await db.insert(user).values({ id: as("owner")!.id, name: "Maya", email: "maya@harborlane.example", role: "owner" }); });

  test("files under Another CRM from the same Pipedrive: the same records go on, and the guesses give way to the real past", async () => {
    onPipedrive(theirs());
    const id = await upload("companies");
    await upload("contacts");
    await upload("deals");
    const ids = async () => [await db.select().from(deals), await db.select().from(companies), await db.select().from(leads)].map((rows) => rows.map((row) => row.id).sort());
    const before = await ids();
    expect(await connect()).toEqual({ next: "syncing", id });
    expect(await db.select().from(sources)).toMatchObject([{ id, kind: "pipedrive", route: "direct", label: "Pipedrive", status: "connected" }]);
    expect((await syncNow()).status).toBe("ok");
    expect(await ids()).toEqual(before);
    expect(await count("deal_events", "origin = 'upload'")).toBe(0);
    expect((await steps()).filter((one) => one.deal === "Fernhill, second site" && one.field === "stage").map(({ from, to }) => [from, to])).toEqual([[null, "Discovery"], ["Discovery", "Lost"]]);
  });

  test("another CRM counts its records the same way, so files with other names behind the numbers stay where they are", async () => {
    onPipedrive(theirs({ organizations: COMPANIES.map(({ n }) => ({ id: n, name: `Someone else ${n}` })) }));
    const id = await upload("companies");
    expect((await connect()).id).not.toBe(id);
    expect((await db.select().from(sources).orderBy(sources.kind)).map(({ kind, route }) => [kind, route])).toEqual([["other_crm", "csv"], ["pipedrive", "direct"]]);
  });
  test("and so does a file with another form of ID in it", async () => {
    onPipedrive(theirs());
    const id = await upload("companies", ["x-77,Third Company,third.example"]);
    expect((await connect()).id).not.toBe(id);
  });

  test("a wrong token, a wrong address or a token of another company changes nothing", async () => {
    const id = await upload("companies"), before = await sourceOf(id);
    const sent = onPipedrive(theirs());
    expect((await connect("wrong".repeat(6))).error).toMatchObject({ code: "pipedrive_key_wrong" });
    expect((await connect("too short")).error).toMatchObject({ code: "pipedrive_key_form" });
    const asked = sent.length;
    for (const address of ["https://app.pipedrive.com", "https://harborlane.pipedrive.com.evil.example"]) expect((await connect(TOKEN, address)).error, address).toMatchObject({ code: "pipedrive_address" });
    expect(sent).toHaveLength(asked);
    onPipedrive(theirs(), { company: "fernhill" });
    expect((await connect()).error).toMatchObject({ code: "pipedrive_other_address" });
    expect(await db.select().from(sources)).toEqual([before]);
  });

  test("someone who was forgotten under the file doesn't come back", async () => {
    await env.DB.batch(addPrints(env.DB, [await recordPrint(env.ENCRYPTION_SECRET, "other_crm", "contacts", "1"), await recordPrint(env.ENCRYPTION_SECRET, "other_crm", "companies", "1")]));
    onPipedrive(theirs({ activities: [{ id: 9, type: "task", subject: "Call Ada Birch", owner_id: 1, add_time: "2027-01-05T15:00:00Z", due_date: null, due_time: null, done: true, marked_as_done_time: "2027-01-05T15:00:00Z", deal_id: null, person_id: 1, org_id: null }] }));
    await addSource("s1", { kind: "pipedrive", activityKinds: ["task"] }, settings);
    expect((await sync({ open: openConnector } as never)).status).toBe("ok");
    expect((await db.select().from(people)).map(({ name }) => name)).not.toContain("Ada Birch");
    expect(await count("leads")).toBe(PEOPLE.length - 1);
    expect(await db.select().from(activities)).toEqual([]);
    expect((await db.select().from(companies)).map(({ name }) => name).sort()).toEqual(["Fernhill Clinic", "Name removed"]);
  });
});
