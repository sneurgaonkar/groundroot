import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { openConnector, tidyKey } from "../index.ts";
import { connectorChecks, GOOD, PLANTED, type CrmObject, type Fault } from "../test-checks.ts";
import { addWorkspace, context, db, json, source, timeOut } from "../test-helpers.ts";
import type { Action, Page } from "../types.ts";
import type { Json } from "../../db/schema.ts";
import { findFields, WANTED } from "./fields.ts";
import { toChanges } from "./map.ts";
import { attioConnector } from "./read.ts";
import { AT, box, byAttio, country, day, id, idOf, mail, member, money, onAttio, pastsAsked, person, READS, refusal, select, settings, site, stageAt, STANDARD, text, to, TOKEN, world, type Options, type Row, type World } from "./test-fake.ts";

beforeEach(() => addWorkspace({ currency: "USD" }));
afterEach(() => void vi.restoreAllMocks());

const open = async () => openConnector(context, await source("attio", "direct", settings));
/** Every page, as a sync reads them, with a new connector for each. */
async function readAll(action: Action): Promise<Page<any>> {
  const all: Page<any> = { records: [], skipped: [], next: null, lacks: [] };
  let position: string | null = null, pages = 0;
  do {
    const page: Page<any> = await attioConnector(db, settings).read(action, { position } as never) as Page<any>;
    all.records.push(...page.records);
    all.skipped.push(...page.skipped);
    all.lacks = page.lacks;
    position = page.next;
    if (++pages > 20) throw new Error("no end");
  } while (position);
  return all;
}
const codeOf = (work: Promise<unknown>) => work.then(() => null, (error: { code?: string; name: string }) => error.code ?? error.name);
const company = (n: number, values: Row["values"] = {}): Row => ({ id: idOf("companies", n), created_at: AT, values: { name: [text(`Company ${n}`)], domains: [site("brightwave.example")], ...values } });
const contact = (n: number, values: Row["values"] = {}): Row => ({ id: idOf("people", n), created_at: AT, values: { name: [person(`Person ${n}`)], email_addresses: [mail(`Person${n}@Brightwave.example`)], company: [to("companies", 1)], created_by: [member(1)], ...values } });
const deal = (n: number, values: Row["values"] = {}, past?: Row["past"]): Row => ({ id: idOf("deals", n), created_at: AT, values: { name: [text(`Deal ${n}`)], stage: [stageAt(1, "Lead")], value: [money(1200.5)], owner: [member(1)], associated_company: [to("companies", 1)], ...values }, ...(past && { past }) });

const FAULTS: Record<Fault, Options> = {
  slow_down: { instead: () => json({ status_code: 429, type: "rate_limit_error", code: "rate_limit_exceeded", message: "Made up" }, 429, { "retry-after": new Date(Date.now() + 5_000).toUTCString() }) },
  time_out: { instead: timeOut }, wrong_key: { scopes: null }, no_permission: { scopes: READS.filter((one) => !one.startsWith("record")) },
};
const many = (make: (n: number) => Row, bad: Row) => [...Array.from({ length: GOOD }, (_, i) => make(i + 1)), bad];
const MANY: Record<CrmObject, () => Partial<World>> = {
  companies: () => ({ companies: many(company, company(9999, { name: [{ value: [PLANTED] }] })) }),
  contacts: () => ({ people: many(contact, contact(9999, { name: [person(PLANTED)], qualified_on: [day("last week")] })) }),
  deals: () => ({ deals: many(deal, deal(9999, { name: [text(PLANTED)], value: [money("much" as never)] })) }),
};
connectorChecks({
  name: "Attio",
  open: async (object, fault) => { onAttio(world(MANY[object]()), fault ? FAULTS[fault] : {}); return open(); },
  faults: { slow_down: "tool_slow_down", time_out: "tool_timeout", wrong_key: "attio_key_wrong", no_permission: "attio_needs_records" },
  numberOf: (one) => String(Number(one.slice(-12))),
});

describe("the token", () => {
  test("loses the space around it, and has to look like one", () => {
    expect(tidyKey("attio", ` ${TOKEN}\n`)).toBe(TOKEN);
    for (const wrong of ["", "short", `${TOKEN} x`, "https://app.attio.com/harbor-lane/settings", "é".repeat(30), "a".repeat(501)]) expect(() => tidyKey("attio", wrong), wrong).toThrowError(expect.objectContaining({ code: "attio_key_form" }));
  });

  test("goes only to Attio, in a header and never in an address", async () => {
    const sent = onAttio(world(MANY.companies()));
    const connector = await open();
    await connector.connect();
    expect(await connector.status()).toEqual({ state: "connected" });
    await connector.read("companies.page", { position: null });
    expect(new Set(sent.map(({ url }) => url.origin))).toEqual(new Set(["https://api.attio.com"]));
    expect(sent.every(({ headers, url }) => headers.get("authorization") === `Bearer ${TOKEN}` && !url.href.includes(TOKEN))).toBe(true);
  });

  test.each([
    [null, "attio_key_wrong"], [["object_configuration:read"], "attio_needs_records"], [["record_permission:read"], "attio_needs_objects"],
    [[...READS, "note:read-write"], "attio_key_writes"], [["record_permission:read-write", "object_configuration:read"], "attio_key_writes"],
  ])("with the scopes %j gives %s", async (scopes, code) => {
    onAttio(world(), { scopes });
    expect(await codeOf((await open()).connect())).toBe(code);
  });

  test("that someone later lets write keeps working, and one that ended is noticed", async () => {
    onAttio(world(), { scopes: [...READS, "note:read-write"] });
    expect((await (await open()).status()).state).toBe("connected");
    onAttio(world(), { scopes: null });
    expect((await (await open()).status()).state).not.toBe("connected");
  });
});

const NOTHING = { ownerExternalId: null, region: null, contractStartsOn: null, renewsOn: null };
describe("records", () => {
  test("a company, with the company's own attributes where it has them", async () => {
    onAttio(world({ companies: [company(1, { name: [text("Brightwave")], industry: [select("Software")], employees: [{ value: 40 }] }), company(2, { name: [], employees: [{ value: 2.5 }] }), company(3, { name: [], domains: [] })] }));
    expect((await readAll("companies.page")).records).toEqual([
      { externalId: idOf("companies", 1), name: "Brightwave", domain: "brightwave.example", employees: 40, segment: "Software", ...NOTHING },
      { externalId: idOf("companies", 2), name: "brightwave.example", domain: "brightwave.example", employees: null, segment: null, ...NOTHING },
      { externalId: idOf("companies", 3), name: "Unnamed company", domain: null, employees: null, segment: null, ...NOTHING },
    ]);
  });

  test("who looks after a company, where it is, and its contract", async () => {
    onAttio(world({ companies: [
      company(1, { account_owner: [member(2)], territory: [select("North")], primary_location: [country("FR")], contract_start: [day("2026-04-01")], renewal_date: [day("2027-04-01")] }),
      company(2, { primary_location: [country("FR")], renewal_date: [{ value: "next spring" }] }),
    ] }));
    expect((await readAll("companies.page")).records).toMatchObject([
      { ownerExternalId: idOf("members", 2), region: "North", contractStartsOn: "2026-04-01", renewsOn: "2027-04-01" },
      { ownerExternalId: null, region: "France", contractStartsOn: null, renewsOn: null },
    ]);
  });

  test("a person, and one that Attio added by itself, which is no new lead", async () => {
    onAttio(world({ people: [contact(1, { job_title: [text("Head of Finance")], owner: [member(2)], opted_out: [box(true)], lead_source: [select("Organic Search")], qualified_on: [day("2026-12-10")], campaign: [text("Winter offer")] }), contact(2, { created_by: [byAttio], company: [], email_addresses: [] })] }));
    const { records, lacks } = await readAll("contacts.page");
    expect(records).toEqual([
      { externalId: idOf("people", 1), name: "Person 1", email: "person1@brightwave.example", companyExternalId: idOf("companies", 1), createdAt: "2026-12-01T15:00:00.123Z", qualifiedAt: "2026-12-10T05:00:00.000Z", source: "Organic search", campaign: "Winter offer", createdByImport: false, mergedFrom: [], jobTitle: "Head of Finance", ownerExternalId: idOf("members", 2), optedOut: true },
      expect.objectContaining({ email: null, companyExternalId: null, createdByImport: true, source: null, jobTitle: null, ownerExternalId: null, optedOut: false }),
    ]);
    expect(lacks).toEqual([]);
    // Without a field for it, Attio can't say who opted out. That isn't the same as nobody.
    onAttio(world({ people: [contact(1)], attributes: STANDARD }));
    expect((await readAll("contacts.page")).records[0].optedOut).toBeUndefined();
  });

  test("by day, only who is new since then", async () => {
    const sent = onAttio(world({ people: [contact(1), { ...contact(2), created_at: "2027-01-12T09:00:00.000000000Z" }] }));
    expect(await attioConnector(db, settings).read("contacts.page", { position: null, createdSince: "2027-01-12T07:00:00.000Z" })).toMatchObject({ records: [{ externalId: idOf("people", 2) }], next: null });
    expect(sent.at(-1)!.body).toEqual({ limit: 200, offset: 0, sorts: [{ attribute: "created_at", direction: "asc" }], filter: { created_at: { $gte: "2027-01-12T07:00:00.000Z" } } });
  });

  test("the standard attributes alone are enough, and what has no place is named", async () => {
    onAttio(world({ attributes: STANDARD, people: [contact(1)], deals: [deal(1)] }));
    expect(await readAll("contacts.page")).toMatchObject({ records: [{ source: null, qualifiedAt: null, campaign: null }], lacks: ["people_source", "people_qualified", "people_campaign"] });
    expect(await readAll("deals.page")).toMatchObject({ records: [{ closeDate: null, source: null }], lacks: ["deals_closeDate", "deals_source"] });
  });

  test("an attribute is found by its name or its slug, the best name first, and only with a fitting type", () => {
    const attribute = (slug: string, type: string, title = slug) => ({ id: slug, slug, title, type });
    expect(findFields("people", [attribute("source", "select"), attribute("x1", "select", "Lead Source"), attribute("qualified_on", "text"), attribute("campaign", "checkbox")])).toMatchObject({ source: { slug: "x1" }, qualified: null, campaign: null });
    expect(findFields("deals", [attribute("close_date", "date", "Renamed"), attribute("x2", "date", "Expected close-date")])).toMatchObject({ closeDate: { slug: "close_date" } });
    for (const fields of Object.values(WANTED)) for (const { names } of Object.values(fields)) for (const name of names) expect(name).toBe(name.toLowerCase());
  });
});

describe("paging", () => {
  test("goes on in the middle of many records of one moment, as after an import", async () => {
    const sent = onAttio(world({ companies: Array.from({ length: 450 }, (_, i) => company(i + 1)) }));
    const { records } = await readAll("companies.page");
    expect(new Set(records.map(({ externalId }) => externalId)).size).toBe(450);
    expect(sent.filter(({ method }) => method === "POST").map(({ body }) => [body.offset, body.filter ?? null])).toEqual([[0, null], [200, { created_at: { $gte: "2026-12-01T15:00:00.123Z" } }], [400, { created_at: { $gte: "2026-12-01T15:00:00.123Z" } }]]);
  });
  test("refuses a place it didn't make, and an order that isn't the one it asked for", async () => {
    onAttio(world());
    for (const position of ["7", "2026-12-01T15:00:00.123Z", "2026-12-01T15:00:00.123Z|-1", "x|0"]) expect(await codeOf(attioConnector(db, settings).read("companies.page", { position }))).toBe("tool_bad_answer");
    const wrong = Array.from({ length: 200 }, (_, i) => ({ id: { record_id: idOf("companies", i + 1) }, created_at: i === 5 ? "2026-11-01T00:00:00.000000000Z" : AT, values: {} }));
    onAttio(world(), { instead: ({ method }) => (method === "POST" ? json({ data: wrong }) : undefined) });
    expect(await codeOf(attioConnector(db, settings).read("companies.page", { position: null }))).toBe("tool_bad_answer");
  });
});

describe("deals", () => {
  const LATER = "2026-12-20T15:00:00.000000000Z";
  test("a deal with its stage, its money and its past", async () => {
    const sent = onAttio(world({ deals: [deal(1, { source: [select("Referral")] }, { stage: [stageAt(1, "Lead"), stageAt(3, "Won 🎉", LATER)], value: [money(1000), money(1200.5, LATER)], close_date: [day("2026-12-31")], owner: [member(1), member(2, LATER)] })] }));
    const { records, lacks } = await readAll("deals.page");
    expect(records).toEqual([{
      externalId: idOf("deals", 1), name: "Deal 1", companyExternalId: idOf("companies", 1), ownerRef: null, ownerExternalId: idOf("members", 2), stage: "Won 🎉", stageExternalId: idOf("stages", 3), pipelineExternalId: "deals",
      closeReason: null, amount: 120_050, currency: "USD", createdAt: "2026-12-01T15:00:00.123Z", closedAt: "2026-12-20T15:00:00.123Z", closeDate: "2026-12-31", source: "Referral", isOpen: false, isWon: true,
      history: [
        { field: "stage", value: "Lead", ref: idOf("stages", 1), happenedAt: "2026-12-01T15:00:00.123Z" }, { field: "amount", value: "100000", happenedAt: "2026-12-01T15:00:00.123Z" }, { field: "owner", value: null, ref: idOf("members", 1), happenedAt: "2026-12-01T15:00:00.123Z" }, { field: "close_date", value: "2026-12-31", happenedAt: "2026-12-01T15:00:00.123Z" },
        { field: "stage", value: "Won 🎉", ref: idOf("stages", 3), happenedAt: "2026-12-20T15:00:00.123Z" }, { field: "amount", value: "120050", happenedAt: "2026-12-20T15:00:00.123Z" }, { field: "owner", value: null, ref: idOf("members", 2), happenedAt: "2026-12-20T15:00:00.123Z" },
      ],
    }]);
    expect(lacks).toEqual([]);
    // The close date is as it was from the start, which needs no question.
    expect(pastsAsked(sent)).toEqual(["stage", "value", "owner"]);
  });

  test("the people on a deal, and why it was lost or won", async () => {
    const reasons = { lost_reason: [select("Too expensive")], win_reason: [text("Fast setup")] };
    onAttio(world({ deals: [
      deal(1, { ...reasons, stage: [stageAt(4, "Lost")], associated_people: [to("people", 1), to("people", 2), to("people", 1)] }), deal(2, { ...reasons, stage: [stageAt(3, "Won 🎉")], associated_people: [] }), deal(3, reasons),
    ] }));
    expect((await readAll("deals.page")).records.map(({ closeReason, people }) => [closeReason, people])).toEqual([
      ["Too expensive", [1, 2].map((n) => ({ contactExternalId: idOf("people", n), role: null }))], ["Fast setup", []], [null, undefined],
    ]);
  });

  test("a deal that came in closed, as from a list, counts on its close date", async () => {
    onAttio(world({ deals: [deal(1, { stage: [stageAt(4, "Lost")], close_date: [day("2026-03-05")] }), deal(2, { stage: [stageAt(4, "Lost")] })] }));
    expect((await readAll("deals.page")).records.map(({ closedAt, isOpen, isWon }) => [closedAt, isOpen, isWon])).toEqual([["2026-03-05T05:00:00.000Z", false, false], ["2026-12-01T15:00:00.123Z", false, false]]);
  });

  test("a deal in another currency, without a value or without an owner we know", async () => {
    onAttio(world({ deals: [deal(1, { value: [money(5000, AT, "JPY")] }), deal(2, { value: [], owner: [{ ...member(1), referenced_actor_type: "app" }], associated_company: [] })] }));
    expect((await readAll("deals.page")).records).toMatchObject([{ amount: 5000, currency: "JPY" }, { amount: null, currency: "USD", ownerExternalId: null, companyExternalId: null }]);
  });

  test("emptied is a change of its own, and a stage is never empty", () => {
    const about = { currency: "USD", timeZone: "America/New_York" }, until = { active_until: LATER };
    expect(toChanges("close_date", [{ ...day("2027-01-31"), ...until }], about)).toEqual([{ field: "close_date", value: "2027-01-31", happenedAt: "2026-12-01T15:00:00.123Z" }, { field: "close_date", value: null, happenedAt: "2026-12-20T15:00:00.000Z" }]);
    expect(toChanges("amount", [{ ...money(1), ...until }, money(2, LATER)], about)).toHaveLength(2);
    expect(toChanges("stage", [{ ...stageAt(1, "Lead"), ...until }], about)).toHaveLength(1);
  });

  test("one pipeline, with stages known by their names", async () => {
    const stages = async (names: { title: string; celebrates?: boolean; archived?: boolean }[]) => {
      onAttio(world({ stages: names.map((one, i) => ({ n: i + 1, ...one })) }));
      const { records, lacks } = await readAll("pipelines.page");
      return [records[0].stages.map((one: any) => [one.name, one.isOpen, one.isWon, one.isActive]), lacks];
    };
    expect(await stages([{ title: "Lead" }, { title: "Old", archived: true }, { title: "Won 🎉", celebrates: true }, { title: "Lost" }])).toEqual([[["Lead", true, false, true], ["Old", true, false, false], ["Won 🎉", false, true, true], ["Lost", false, false, true]], []]);
    // No name says it, so the one that Attio celebrates does.
    expect(await stages([{ title: "Talking" }, { title: "Live", celebrates: true }])).toEqual([[["Talking", true, false, true], ["Live", false, true, true]], ["stages_lost"]]);
    expect(await stages([{ title: "Talking", celebrates: true }, { title: "Live", celebrates: true }, { title: "Closed" }])).toEqual([[["Talking", true, false, true], ["Live", true, false, true], ["Closed", false, false, true]], ["stages_won", "stages_lost", "stages_closed"]]);
  });

  test("switched off: no deals and no pipeline, and the rest comes in", async () => {
    onAttio(world({ companies: [company(1)], deals: [deal(1)] }), { dealsOff: true });
    expect([await codeOf(readAll("deals.page")), await codeOf(readAll("pipelines.page"))]).toEqual(["MissingRight", "MissingRight"]);
    expect((await readAll("companies.page")).records).toHaveLength(1);
  });
});

test("owners come from the members, and their list is a right of its own", async () => {
  const members = [{ id: { workspace_id: id("0", 1), workspace_member_id: idOf("members", 1) }, first_name: "Maya", last_name: "Lind", email_address: "maya@harborlane.example", access_level: "admin" }, { id: { workspace_member_id: idOf("members", 2) }, first_name: "Jonas", last_name: null, email_address: "jonas@harborlane.example", access_level: "suspended" }];
  onAttio(world({ members }));
  expect((await readAll("owners.page")).records).toEqual([{ externalId: idOf("members", 1), name: "Maya Lind", email: "maya@harborlane.example", isActive: true }, { externalId: idOf("members", 2), name: "Jonas", email: "jonas@harborlane.example", isActive: false }]);
  onAttio(world({ members }), { scopes: READS.slice(0, 2) });
  expect(await codeOf(readAll("owners.page"))).toBe("MissingRight");
});

test("an answer in another form, or a refusal nobody expects, stops with words of our own", async () => {
  for (const [answer, code] of [[() => json({ data: "x" }), "tool_bad_answer"], [() => json({}), "tool_bad_answer"], [() => refusal(400), "tool_refused"], [() => refusal(403), "tool_no_permission"], [() => refusal(404), "tool_refused"], [() => refusal(500), "tool_unavailable"]] as const) {
    onAttio(world(), { instead: answer });
    const given = await codeOf(readAll("companies.page"));
    expect(given, code).toBe(code);
  }
});

describe("attributes that an owner picked", () => {
  const attributes = { ...STANDARD, companies: [...STANDARD.companies, { slug: "area", title: "Area", type: "select" }, { slug: "ends", type: "timestamp" }, { slug: "gone", type: "text", archived: true }, { slug: "hq", type: "location" }], deals: [...STANDARD.deals, { slug: "fee", type: "currency" }, { slug: "pilot", type: "checkbox" }, { slug: "admin_token", type: "text" }] };
  const pick = (name: string, type: string) => ({ name, label: name, type });
  const openWith = async (syncRulesJson: Json) => openConnector(context, { ...(await source("attio", "direct", settings)), syncRulesJson });

  test("the list leaves out what is archived, read anyway, or about people and places", async () => {
    onAttio(world({ attributes }));
    const all = await (await open()).read("fields", {});
    expect([all.companies, all.deals].map((list) => list.map(({ name, type, warning }) => [name, type, warning]))).toEqual([[["area", "choice", null], ["categories", "choice", null], ["ends", "date", null]], [["admin_token", "text", "secret"], ["fee", "number", null], ["pilot", "yesno", null]]]);
    onAttio(world({ attributes }), { dealsOff: true });
    expect((await (await open()).read("fields", {})).deals).toEqual([]);
  });

  test("come in with all their answers, and one that is gone is named", async () => {
    const rows = { attributes, companies: [company(1, { area: [select("North"), select("West")], ends: [{ attribute_type: "timestamp", value: "2027-06-01T16:00:00.000000000Z" }] }), company(2)], deals: [deal(1, { fee: [money(99.5)], pilot: [box(false)] })] };
    const rules = { companies: { region: pick("area", "choice"), renewal: pick("ends", "date"), contractStart: pick("gone", "date") }, extra: { companies: [], deals: [pick("fee", "number"), pick("pilot", "yesno")] } };
    onAttio(world(rows));
    const connector = await openWith(rules), page = await connector.read("companies.page", { position: null });
    expect(page.records).toMatchObject([{ region: "North, West", renewsOn: "2027-06-01" }, { region: null, renewsOn: null }]);
    expect([page.records[0]!.contractStartsOn, page.lacks]).toEqual([undefined, ["picked_companies"]]);
    const deals = await connector.read("deals.page", { position: null });
    expect([deals.records[0]!.extra, deals.lacks?.includes("picked_deals")]).toEqual([{ fee: 99.5, pilot: false }, false]);
  });
});
