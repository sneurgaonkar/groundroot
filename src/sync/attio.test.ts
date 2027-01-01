// Attio from end to end: the real connector, sync and numbers, with only the tool itself made up.
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { uploadRoutes } from "../connectors/csv/routes.ts";
import { openConnector } from "../connectors/index.ts";
import { connectionRoutes } from "../connectors/routes.ts";
import { day, idOf, mail, member, money, onAttio, pastsAsked, person, select, settings, site, stageAt, STANDARD, text, to, TOKEN, world, type Options, type World } from "../connectors/attio/test-fake.ts";
import { activities, companies, deals, leads, people, sources, user } from "../db/schema.ts";
import { as, db, request } from "../ops/test-helpers.ts";
import { addPrints, recordPrint } from "../your-data/forgotten.ts";
import { runSync, type Steps } from "./run.ts";
import { addOurs, COMPANIES, DEALS, OWNERS, PEOPLE, sameAsHubspot, STAGES, steps, type Deal } from "./test-company.ts";
import { addSource, count, later, noted, sourceOf, sync, TUESDAY } from "./test-kit.ts";

beforeEach(async () => { await addOurs(); });
afterEach(() => void vi.restoreAllMocks());

const stageNumber = (name: string) => 1 + STAGES.findIndex(({ id }) => id === name);
/** Only the steps where this one thing changed. */
const changes = <T>(one: Deal, of: (step: Deal["steps"][number]) => T, make: (value: T, at: string) => object) => one.steps.filter((step, i) => i === 0 || of(step) !== of(one.steps[i - 1]!)).map((step) => make(of(step), step.at) as Record<string, unknown>);
const ns = (at: string) => at.replace("Z", ".000000000Z");
const exact = (value: object, at: string) => ({ ...value, active_from: ns(at) });
const inAttio = (own: Partial<World> = {}): World => world({
  companies: COMPANIES.map(({ n, name, domain, employees }) => ({ id: idOf("companies", n), created_at: "2026-01-01T00:00:00.000000000Z", values: { name: [text(name)], domains: [site(domain)], employees: [{ value: employees }], industry: [select("Services")] } })),
  people: PEOPLE.map(({ n, name, email, came, source, taken, company }) => ({ id: idOf("people", n), created_at: ns(came), values: { name: [person(name)], email_addresses: [mail(email)], created_by: [member(1)], company: company ? [to("companies", company)] : [], lead_source: [select(source)], qualified_on: taken ? [day(taken)] : [], campaign: [] } })),
  deals: DEALS.map((one) => ({
    id: idOf("deals", one.n), created_at: ns(one.steps[0]!.at), values: { name: [text(one.name)], associated_company: [to("companies", one.company)], source: [select(one.source)] },
    past: {
      stage: changes(one, ({ stage }) => stage, (stage, at) => exact(stageAt(stageNumber(stage), stage), at)), value: changes(one, ({ amount }) => amount, (amount, at) => exact(money(amount), at)), close_date: changes(one, ({ close }) => close, (close, at) => exact(day(close), at)),
      owner: [exact(member(one.owner), one.steps[0]!.at), ...(one.moved ? [exact(member(one.moved.to), one.moved.at)] : [])],
    },
  })),
  members: OWNERS.map(({ n, first, last }) => ({ id: { workspace_member_id: idOf("members", n) }, first_name: first, last_name: last, email_address: `${first.toLowerCase()}@harborlane.example`, access_level: "member" })),
  stages: STAGES.map(({ id }, i) => ({ n: i + 1, title: id })),
  ...own,
});

test("the same company gives the same numbers through HubSpot and through Attio", () => sameAsHubspot("attio", settings, () => void onAttio(inAttio())));

describe("day after day", () => {
  const start = async (data: World, options?: Options, kinds: string[] = []) => { const sent = onAttio(data, options); await addSource("s1", { kind: "attio", activityKinds: kinds }, settings); return sent; };
  const again = (days: number) => sync({ open: openConnector } as never, { now: later(days) });
  const TABLES = ["companies", "people", "leads", "deals", "deal_events", "owners", "pipelines", "stages", "activities"];
  const sizes = () => Promise.all(TABLES.map((table) => count(table)));

  test("a second sync adds nothing twice, and asks for the past of a deal only if something changed", async () => {
    const data = inAttio();
    const sent = await start(data);
    expect((await again(0)).status).toBe("ok");
    const [before, its] = [await sizes(), await steps()];
    // What a deal was made with needs no question: the value itself says since when it has been so.
    expect(pastsAsked(sent)).toHaveLength(8);

    const second = onAttio(data);
    // A Wednesday, and then a Monday, when everything is read again.
    for (const days of [1, 6]) expect((await again(days)).status).toBe("ok");
    expect(await sizes()).toEqual(before);
    expect(await steps()).toEqual(its);
    expect(pastsAsked(second)).toEqual([]);

    data.deals[3]!.past!.stage!.push(exact(stageAt(2, "Proposal"), "2027-01-19T15:00:00Z"));
    const third = onAttio(data);
    await again(8);
    expect(pastsAsked(third)).toEqual(["stage"]);
    expect((await steps()).filter((one) => one.deal === "Brightwave, add-on" && one.field === "stage").map(({ from, to }) => [from, to])).toEqual([[null, "Discovery"], ["Discovery", "Proposal"]]);
  });

  test("a close date that someone empties is a change, and a stage or a person with a new name is none", async () => {
    const data = inAttio();
    await start(data);
    await again(0);
    const its = await steps();
    data.deals[3]!.past!.close_date![0]!.active_until = "2027-01-12T15:00:00.000000000Z";
    data.stages[0]!.title = "First talk";
    data.members[1]!.last_name = "Reed-Lund";
    onAttio(data);
    await again(1);
    const now = await steps();
    expect(now).toHaveLength(its.length + 1);
    expect(now.filter((one) => one.deal === "Brightwave, add-on").map(({ field, from, to }) => [field, from, to])).toEqual([["amount", null, "250000"], ["close_date", null, "2027-03-01"], ["created", null, null], ["owner", null, "Jonas Reed-Lund"], ["stage", null, "First talk"], ["close_date", "2027-03-01", null]]);
    await again(2);
    expect(await steps()).toEqual(now);
  });

  test("by day, someone new comes in along with the calls, once, and nobody else is touched", async () => {
    const night = inAttio();
    await start(night, {}, ["call"]);
    expect((await again(0)).status).toBe("ok");
    const before = await sizes(), at = ns(later(0, 100).toISOString().slice(0, 19) + "Z");
    const sent = onAttio({ ...night, people: [...night.people.map((one, i) => (i === 0 ? { ...one, values: { ...one.values, name: [person("Changed Name")] } } : one)), { id: idOf("people", 90), created_at: at, values: { name: [person("Ulla Brandt")], created_by: [member(1)] } }] });
    for (const minutes of [900, 1000]) expect((await sync({ open: openConnector } as never, { now: later(0, minutes), only: "activity" })).status).toBe("ok");
    expect(sent.filter(({ path }) => path.endsWith("/people/records/query")).map(({ body }) => body.filter)).toEqual([0, 0].map(() => ({ created_at: { $gte: "2027-01-12T07:00:00.000Z" } })));
    expect(await sizes()).toEqual(before.map((size, i) => (["people", "leads"].includes(TABLES[i]!) ? size + 1 : size)));
    const names = (await db.select().from(people)).map(({ name }) => name);
    expect(names).toContain("Ulla Brandt");
    expect(names).not.toContain("Changed Name");
  });

  test("with deals switched off, everything else comes in and the page is told", async () => {
    await start(inAttio(), { dealsOff: true });
    expect((await again(0)).status).toBe("ok");
    expect([await count("companies"), await count("leads"), await count("deals")]).toEqual([COMPANIES.length, PEOPLE.length, 0]);
    expect((await sourceOf()).missingRights).toEqual(["pipelines", "deals"]);
    // Deals that were read before they were switched off stay.
    onAttio(inAttio());
    await again(1);
    expect((await sourceOf()).missingRights).toBeNull();
    onAttio(inAttio(), { dealsOff: true });
    expect((await again(2)).status).toBe("ok");
    expect(await count("deals", "deleted_at IS NULL")).toBe(DEALS.length);
  });

  test("what the company has no attribute for is told, and goes away once it has one", async () => {
    await start(inAttio({ attributes: STANDARD, stages: [{ n: 1, title: "Discovery" }, { n: 2, title: "Proposal" }] }), { scopes: ["record_permission:read", "object_configuration:read"] }, ["call", "meeting", "task"]);
    expect((await again(0)).status).toBe("ok");
    const all = ["stages_won", "stages_lost", "people_source", "people_qualified", "people_campaign", "deals_closeDate", "deals_source"];
    expect((await sourceOf()).missingRights!.toSorted()).toEqual([...all, "owners", "activity_call", "activity_meeting", "activity_task"].toSorted());
    // A sync by day looks only at activity, and what is known about the rest stays.
    onAttio(inAttio());
    await sync({ open: openConnector } as never, { now: later(0, 600), only: "activity" });
    expect((await sourceOf()).missingRights!.toSorted()).toEqual([...all, "owners"].toSorted());
    expect((await again(1)).status).toBe("ok");
    expect((await sourceOf()).missingRights).toBeNull();
  });

  test("a deal that was deleted is marked as gone, and a token that may not read any more removes nothing", async () => {
    const data = inAttio();
    await start(data);
    await again(0);
    onAttio(data, { scopes: ["object_configuration:read"] });
    expect((await again(1)).status).not.toBe("ok");
    expect((await sourceOf()).status).toBe("needs_attention");
    expect([await count("deals", "deleted_at IS NULL"), await count("people")]).toEqual([DEALS.length, PEOPLE.length]);
    onAttio({ ...data, deals: data.deals.slice(0, 3) });
    await db.update(sources).set({ status: "connected" });
    await again(2);
    expect(await db.select().from(deals).where(eq(deals.externalId, idOf("deals", 4)))).toMatchObject([{ deletedAt: expect.any(Date) }]);
  });
});

test("one sync makes only so many requests, and the next goes on from there", async () => {
  await addSource("s1", { kind: "attio" }, settings);
  const at: (string | null)[] = [];
  const open = async () => ({ read: async (action: string, { position }: { position: string | null }) => {
    if (action !== "companies.page") return { records: [], skipped: [], next: null };
    at.push(position);
    return { records: [], skipped: [], next: at.length < 3 ? `place ${at.length}` : null, asked: 4_500 };
  } });
  expect(await sync({ open } as never)).toMatchObject({ status: "partial" });
  expect(at).toEqual([null, "place 1"]);
  await sync({ open } as never, { now: later(1) });
  expect(at).toEqual([null, "place 1", "place 2"]);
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
    companies: { lines: ["Record ID,Company,Domain", ...COMPANIES.map(({ n, name, domain }) => `${idOf("companies", n)},${name},${domain}`)], match: { externalId: "Record ID", name: "Company", domain: "Domain" } },
    contacts: { lines: ["Record ID,Name,Email,Created at,Campaign", ...PEOPLE.map(({ n, name, email, came }) => `${idOf("people", n)},${name},${email},${came.slice(0, 10)},${n === 1 ? "Winter offer" : ""}`)], match: { externalId: "Record ID", name: "Name", email: "Email", createdAt: "Created at", campaign: "Campaign" } },
    deals: { lines: ["Record ID,Deal,Company ID,Stage,Value,Created at", ...DEALS.map((one) => `${idOf("deals", one.n)},"${one.name}",${idOf("companies", one.company)},Discovery,${one.steps[0]!.amount},${one.steps[0]!.at.slice(0, 10)}`)], match: { externalId: "Record ID", name: "Deal", companyExternalId: "Company ID", stage: "Stage", amount: "Value", createdAt: "Created at" } },
  };
  async function upload(object: keyof typeof FILES, more: string[] = []): Promise<string> {
    const { id } = await send("POST", "/api/connections", JSON.stringify({ kind: "other_crm", route: "csv" }));
    const { fileId } = await send("POST", `/api/connections/${id}/files?object=${object}`, `${[...FILES[object].lines, ...more].join("\n")}\n`, "text/csv");
    expect(await send("POST", `/api/connections/${id}/imports`, JSON.stringify({ fileId, object, match: FILES[object].match }))).toEqual({ next: "syncing", id });
    expect((await syncNow()).status).toBe("ok");
    return id as string;
  }
  const connect = (key = TOKEN) => send("POST", "/api/connections", JSON.stringify({ kind: "attio", route: "direct", key }));
  beforeEach(async () => { await db.insert(user).values({ id: as("owner")!.id, name: "Maya", email: "maya@harborlane.example", role: "owner" }); });

  test("files under Another CRM from the same Attio: the same records go on, and the guesses give way to the real past", async () => {
    onAttio(inAttio({ attributes: { ...inAttio().attributes, people: STANDARD.people } }));
    const id = await upload("companies");
    await upload("contacts");
    await upload("deals");
    const before = [await db.select().from(deals), await db.select().from(companies), await db.select().from(leads)].map((rows) => rows.map((row) => row.id).sort());
    expect(await connect()).toEqual({ next: "syncing", id });
    expect(await db.select().from(sources)).toMatchObject([{ id, kind: "attio", route: "direct", label: "Attio", status: "connected" }]);
    expect((await syncNow()).status).toBe("ok");
    expect([await db.select().from(deals), await db.select().from(companies), await db.select().from(leads)].map((rows) => rows.map((row) => row.id).sort())).toEqual(before);
    // This Attio has no campaign, so what the file knew stays.
    expect(await db.select().from(leads).where(eq(leads.externalId, idOf("people", 1)))).toMatchObject([{ campaign: "Winter offer" }]);
    expect(await count("deal_events", "origin = 'upload'")).toBe(0);
    expect((await steps()).filter((one) => one.deal === "Fernhill, second site" && one.field === "stage").map(({ from, to }) => [from, to])).toEqual([[null, "Discovery"], ["Discovery", "Closed Lost"]]);
  });

  test("files from elsewhere, or with one record from elsewhere, stay where they are", async () => {
    onAttio(inAttio({ companies: [] }));
    const id = await upload("companies");
    expect((await connect()).id).not.toBe(id);
    expect((await db.select().from(sources).orderBy(sources.kind)).map(({ kind, route }) => [kind, route])).toEqual([["attio", "direct"], ["other_crm", "csv"]]);
  });
  test("and so does a file with another form of ID in it", async () => {
    onAttio(inAttio());
    const id = await upload("companies", ["77,Third Company,third.example"]);
    expect((await connect()).id).not.toBe(id);
  });

  test("a wrong token, one that may write, or one that reads too little changes nothing", async () => {
    const id = await upload("companies"), before = await sourceOf(id);
    onAttio(inAttio());
    expect((await connect("wrong".repeat(6))).error).toMatchObject({ code: "attio_key_wrong" });
    expect((await connect("too short")).error).toMatchObject({ code: "attio_key_form" });
    onAttio(inAttio(), { scopes: ["record_permission:read-write", "object_configuration:read"] });
    expect((await connect()).error).toMatchObject({ code: "attio_key_writes" });
    onAttio(inAttio(), { scopes: ["record_permission:read"] });
    expect((await connect()).error).toMatchObject({ code: "attio_needs_objects" });
    expect(await db.select().from(sources)).toEqual([before]);
  });

  test("someone who was forgotten under the file doesn't come back", async () => {
    await env.DB.batch(addPrints(env.DB, [await recordPrint(env.ENCRYPTION_SECRET, "other_crm", "contacts", idOf("people", 1)), await recordPrint(env.ENCRYPTION_SECRET, "other_crm", "companies", idOf("companies", 1))]));
    onAttio(inAttio({ tasks: [{ id: { task_id: idOf("attributes", 90) }, content_plaintext: "Call Ada Birch", deadline_at: null, is_completed: true, completed_at: "2027-01-05T15:00:00Z", linked_records: [{ target_object_id: "people", target_record_id: idOf("people", 1) }], assignees: [], created_at: "2027-01-05T15:00:00Z" }] }));
    await addSource("s1", { kind: "attio", activityKinds: ["task"] }, settings);
    expect((await sync({ open: openConnector } as never)).status).toBe("ok");
    expect((await db.select().from(people)).map(({ name }) => name)).not.toContain("Ada Birch");
    expect(await count("leads")).toBe(PEOPLE.length - 1);
    expect(await db.select().from(activities)).toEqual([]);
    expect((await db.select().from(companies)).map(({ name }) => name).sort()).toEqual(["Fernhill Clinic", "Name removed"]);
  });
});
