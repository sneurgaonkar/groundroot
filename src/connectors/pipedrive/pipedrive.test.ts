import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { openConnector, tidyKey } from "../index.ts";
import { connectorChecks, GOOD, PLANTED, type CrmObject, type Fault } from "../test-checks.ts";
import { addWorkspace, context, db, json, source, timeOut } from "../test-helpers.ts";
import type { Action, Page } from "../types.ts";
import type { Json } from "../../db/schema.ts";
import { findFields, WANTED, type Field as Own } from "./fields.ts";
import { hostOf } from "./key.ts";
import { pipedriveConnector } from "./read.ts";
import { AT, change, code, guard, HOST, onPipedrive, pastsAsked, refusal, settings, sourceId, STANDARD, TOKEN, world, type DealRow, type Options, type Row, type World } from "./test-fake.ts";

beforeEach(() => addWorkspace({ currency: "USD" }));
afterEach(() => void vi.restoreAllMocks());

const open = async () => openConnector(context, await source("pipedrive", "direct", settings));
/** Every page, as a sync reads them, with a new connector for each. */
async function readAll(action: Action): Promise<Page<any>> {
  const all: Page<any> = { records: [], skipped: [], next: null, lacks: [] };
  let position: string | null = null, pages = 0;
  do {
    const page: Page<any> = await pipedriveConnector(db, settings).read(action, { position } as never) as Page<any>;
    all.records.push(...page.records);
    all.skipped.push(...page.skipped);
    all.lacks = [...new Set([...all.lacks!, ...(page.lacks ?? [])])];
    position = page.next;
    if (++pages > 20) throw new Error("no end");
  } while (position);
  return all;
}
const codeOf = (work: Promise<unknown>) => work.then(() => null, (error: { code?: string; name: string }) => error.code ?? error.name);
const company = (id: number, more: object = {}): Row => ({ id, name: `Company ${id}`, website: "https://www.brightwave.example/home", add_time: AT, update_time: AT, is_deleted: false, ...more });
const person = (id: number, more: object = {}): Row => ({ id, name: `Person ${id}`, emails: [{ value: "old@brightwave.example", primary: false }, { value: `Person${id}@Brightwave.example`, primary: true }], phones: [{ value: "PLANTED phone" }], notes: "PLANTED note", org_id: 1, owner_id: 1, add_time: AT, update_time: AT, ...more });
const deal = (id: number, more: Partial<DealRow> = {}): DealRow => ({ id, title: `Deal ${id}`, stage_id: 11, pipeline_id: 1, status: "open", value: 1200.5, currency: "USD", owner_id: 1, org_id: 1, person_id: 1, add_time: AT, update_time: AT, expected_close_date: null, won_time: null, lost_time: null, close_time: null, ...more });

const FAULTS: Record<Fault, Options> = { slow_down: { instead: () => refusal(429) }, time_out: { instead: timeOut }, wrong_key: { wrongToken: true }, no_permission: { hidden: ["v2/persons"] } };
const many = (make: (id: number) => Row, bad: Row) => [...Array.from({ length: GOOD }, (_, i) => make(i + 1)), bad];
const MANY: Record<CrmObject, () => Partial<World>> = {
  companies: () => ({ organizations: many(company, company(9999, { name: [PLANTED] })) }),
  contacts: () => ({ persons: many(person, person(9999, { name: PLANTED, custom_fields: { [code(2)]: "last week" } })) }),
  deals: () => ({ deals: many(deal, deal(9999, { title: PLANTED, value: "much" })) }),
};
connectorChecks({
  name: "Pipedrive",
  open: async (object, fault) => { onPipedrive(world(MANY[object]()), fault ? FAULTS[fault] : {}); return open(); },
  faults: { slow_down: "tool_slow_down", time_out: "tool_timeout", wrong_key: "pipedrive_key_wrong", no_permission: "pipedrive_no_api" },
});

describe("the address and the token", () => {
  test("any page of the company's Pipedrive gives its address, and so does its name alone", () => {
    for (const given of [HOST, `https://${HOST}`, ` https://${HOST}/pipeline/1/user/everyone?x=1#y `, "https://HarborLane.pipedrive.com/", "harborlane"]) expect(hostOf(given), given).toBe(HOST);
    for (const wrong of ["", "https://app.pipedrive.com/settings/api", "api.pipedrive.com", "app", "http://harborlane.pipedrive.com", "harborlane.pipedrive.com.evil.example", "https://harborlane.pipedrive.com@evil.example", "https://me:x@harborlane.pipedrive.com", "harborlane.pipedrive.com:8443", "https://evil.example/harborlane.pipedrive.com", "ftp://harborlane.pipedrive.com", "a.b.pipedrive.com", "harbor lane"]) {
      expect(() => hostOf(wrong), wrong).toThrowError(expect.objectContaining({ code: "pipedrive_address" }));
    }
  });

  test("the two are kept together, and a token has to look like one", () => {
    expect(JSON.parse(tidyKey("pipedrive", ` ${TOKEN}\n`, `https://${HOST}/deals`))).toEqual({ host: HOST, token: TOKEN });
    for (const wrong of ["", "short", `${TOKEN} x`, `https://${HOST}/settings/api`, "é".repeat(30), "a".repeat(201)]) expect(() => tidyKey("pipedrive", wrong, HOST), wrong).toThrowError(expect.objectContaining({ code: "pipedrive_key_form" }));
  });

  test("the token goes only to that address, in a header and never in the address", async () => {
    const sent = onPipedrive(world(MANY.companies()));
    const connector = await open();
    await connector.connect();
    expect(await connector.status()).toEqual({ state: "connected" });
    for (const action of ["companies.page", "contacts.page", "deals.page", "pipelines.page", "owners.page"] as const) await connector.read(action, { position: null });
    expect(new Set(sent.map(({ url }) => url.origin))).toEqual(new Set([`https://${HOST}`]));
    expect(sent.every(({ method, headers, url, body }) => method === "GET" && body === undefined && headers.get("x-api-token") === TOKEN && !headers.has("authorization") && !url.href.includes(TOKEN))).toBe(true);
  });

  test.each<[string, Options, string]>([
    ["another company's token", { company: "fernhill" }, "pipedrive_other_address"], ["a wrong token", { wrongToken: true }, "pipedrive_key_wrong"], ["a user who sees no organizations", { hidden: ["v2/organizations"] }, "pipedrive_no_api"],
    ["a company that isn't paid for", { instead: () => refusal(402) }, "pipedrive_closed"], ["a company with a new address", { instead: () => new Response(null, { status: 302, headers: { location: "https://evil.example" } }) }, "pipedrive_other_address"],
  ])("%s isn't taken", async (_what, options, expected) => {
    onPipedrive(world(), options);
    expect(await codeOf((await open()).connect())).toBe(expected);
  });
  test("a company whose name has capitals is the same one", async () => {
    onPipedrive(world(), { company: "HarborLane" });
    expect(await codeOf((await open()).connect())).toBeNull();
  });
});

const NOTHING = { ownerExternalId: null, region: null, contractStartsOn: null, renewsOn: null };
describe("records", () => {
  test("a company, with the industry in words", async () => {
    onPipedrive(world({ organizations: [company(1, { industry: 7, employee_count: 40 }), company(2, { name: "", employee_count: 2.5, industry: 99 }), company(3, { name: null, website: null }), company(4, { is_deleted: true })] }));
    expect((await readAll("companies.page")).records).toEqual([
      { externalId: "1", name: "Company 1", domain: "brightwave.example", employees: 40, segment: "Software", ...NOTHING },
      { externalId: "2", name: "brightwave.example", domain: "brightwave.example", employees: null, segment: null, ...NOTHING },
      { externalId: "3", name: "Unnamed company", domain: null, employees: null, segment: null, ...NOTHING },
    ]);
  });

  test("who looks after a company, where it is, and its contract", async () => {
    const own: World["fields"] = { ...world().fields, organizations: [...STANDARD.organizations, { code: code(5), name: "Region", type: "enum", custom: true, options: [{ id: 3, label: "North" }] }, { code: code(6), name: "Contract start", type: "date", custom: true }, { code: code(7), name: "Renewal date", type: "date", custom: true }] };
    const sent = onPipedrive(world({ fields: own, organizations: [
      company(1, { owner_id: 2, address: { value: "PLANTED street", country: "France" }, custom_fields: { [code(5)]: 3, [code(6)]: "2026-04-01", [code(7)]: "2027-04-01" } }), company(2, { address: { country: "France" }, custom_fields: {} }),
    ] }));
    expect((await readAll("companies.page")).records).toMatchObject([
      { ownerExternalId: "2", region: "North", contractStartsOn: "2026-04-01", renewsOn: "2027-04-01" }, { ownerExternalId: null, region: "France", contractStartsOn: null, renewsOn: null },
    ]);
    expect(sent.at(-1)!.url.searchParams.get("custom_fields")).toBe([5, 6, 7].map(code).join());
  });

  test("a person, with the company's own fields, and only those are asked for", async () => {
    const sent = onPipedrive(world({ persons: [person(1, { custom_fields: { [code(1)]: sourceId("Paid search"), [code(2)]: "2026-12-10", [code(3)]: "Winter offer", [code(9)]: "PLANTED" } }), person(2, { emails: [], org_id: null, custom_fields: { [code(1)]: 77 } })] }));
    const { records, lacks } = await readAll("contacts.page");
    expect(records).toEqual([
      { externalId: "1", name: "Person 1", email: "person1@brightwave.example", companyExternalId: "1", createdAt: "2026-12-01T15:00:00.000Z", qualifiedAt: "2026-12-10T05:00:00.000Z", source: "Google Ads", campaign: "Winter offer", createdByImport: false, mergedFrom: [], jobTitle: undefined, ownerExternalId: "1", optedOut: undefined },
      expect.objectContaining({ email: null, companyExternalId: null, source: null, qualifiedAt: null, campaign: null }),
    ]);
    expect(lacks).toEqual([]);
    expect(sent.find(({ path }) => path.endsWith("/persons"))!.url.searchParams.get("custom_fields")).toBe([code(1), code(2), code(3)].join(","));
    expect(JSON.stringify(records)).not.toContain("PLANTED");
  });

  test("by day, only who is new since then, the newest first", async () => {
    const since = "2027-01-12T07:00:00.000Z", made = (n: number, add_time: string) => person(n, { add_time });
    const sent = onPipedrive(world({ persons: [made(1, AT), made(2, "2027-01-12T09:00:00Z"), ...Array.from({ length: 120 }, (_, i) => made(10 + i, "2027-01-12T08:00:00Z"))] }));
    const read = (position: string | null) => pipedriveConnector(db, settings).read("contacts.page", { position, createdSince: since });
    const first = await read(null), second = await read(first.next);
    expect([first.records.length, first.records[0]!.externalId, second.records.length, second.next]).toEqual([100, "2", 21, null]);
    expect(Object.fromEntries(sent.find(({ path }) => path.endsWith("/persons"))!.url.searchParams)).toMatchObject({ limit: "100", sort_by: "add_time", sort_direction: "desc" });
  });

  test("the standard fields alone are enough, and what has no place is named", async () => {
    onPipedrive(world({ fields: STANDARD, persons: [person(1)], deals: [deal(1)] }));
    expect(await readAll("contacts.page")).toMatchObject({ records: [{ source: null, qualifiedAt: null, campaign: null }], lacks: ["people_source", "people_qualified", "people_campaign"] });
    expect(await readAll("deals.page")).toMatchObject({ records: [{ source: null }], lacks: ["deals_source"] });
    // Pipedrive's own channel will do, if the company filled in its list.
    onPipedrive(world({ fields: { ...STANDARD, deals: [...STANDARD.deals, { code: "channel", name: "Source channel", type: "enum", options: [{ id: 3, label: "Referral" }] }] }, deals: [deal(1, { channel: 3 })] }));
    expect(await readAll("deals.page")).toMatchObject({ records: [{ source: "Referral" }], lacks: [] });
  });

  test("a field is found by its name, the best name first, and only if the company made it and its type fits", () => {
    const field = (title: string, type: string, custom = true): Own => ({ slug: title, title, type, custom, options: new Map() });
    expect(findFields("persons", [field("Source", "enum"), field("Lead_Source", "set"), field("Qualified on", "varchar"), field("Campaign", "varchar", false)])).toMatchObject({ source: { title: "Lead_Source" }, qualified: null, campaign: null });
    for (const fields of Object.values(WANTED)) for (const { names } of Object.values(fields)) for (const name of names) expect(name).toBe(name.toLowerCase());
  });

  test("users, and the right to see them is one of its own", async () => {
    onPipedrive(world());
    expect((await readAll("owners.page")).records).toEqual([{ externalId: "1", name: "Maya Lind", email: "maya@harborlane.example", isActive: true }, { externalId: "2", name: "Jonas Reed", email: "jonas@harborlane.example", isActive: false }]);
    onPipedrive(world(), { hidden: ["v1/users"] });
    expect(await codeOf(readAll("owners.page"))).toBe("MissingRight");
  });
});

describe("deals", () => {
  const LATER = "2026-12-20T15:00:00Z";
  test("each pipeline gets a stage for won and one for lost, after its own", async () => {
    onPipedrive(world({ pipelines: [{ id: 1, name: "Sales", order_nr: 0 }, { id: 2, name: null, order_nr: 1, is_deleted: true }], stages: [{ id: 12, name: "Proposal", order_nr: 2, pipeline_id: 1 }, { id: 11, name: "Lead in", order_nr: 1, pipeline_id: 1 }, { id: 21, name: "Old", order_nr: 1, pipeline_id: 2, is_deleted: true }] }));
    const { records } = await readAll("pipelines.page");
    expect(records.map(({ externalId, name, isActive }) => [externalId, name, isActive])).toEqual([["1", "Sales", true], ["2", "Unnamed pipeline", false]]);
    expect(records[0].stages.map((one: any) => [one.externalId, one.name, one.position, one.isOpen, one.isWon])).toEqual([["11", "Lead in", 0, true, false], ["12", "Proposal", 1, true, false], ["won:1", "Won", 2, false, true], ["lost:1", "Lost", 3, false, false]]);
    expect(records[1].stages.map((one: any) => [one.name, one.isActive])).toEqual([["Old", false], ["Won", true], ["Lost", true]]);
  });

  test("a won deal with its money and its past", async () => {
    const sent = onPipedrive(world({ deals: [deal(1, {
      stage_id: 12, status: "won", won_time: LATER, close_time: LATER, update_time: LATER, owner_id: 2, expected_close_date: "2026-12-31", custom_fields: { [code(4)]: sourceId("Referral") },
      past: [change("status", "open", "won", LATER), change("stage_id", "11", "12", "2026-12-10T15:00:00Z"), change("value", "1000", "1200.5", LATER), change("user_id", "1", "2", LATER), change("title", "PLANTED", "x", LATER), change("expected_close_date", null, "2026-12-31", LATER)],
    })] }));
    const { records, lacks } = await readAll("deals.page"), start = "2026-12-01T15:00:00.000Z", end = "2026-12-20T15:00:00.000Z";
    expect(records).toEqual([{
      externalId: "1", name: "Deal 1", companyExternalId: "1", ownerRef: null, ownerExternalId: "2", stage: "Won", stageExternalId: "won:1", pipelineExternalId: "1", amount: 120_050, currency: "USD", createdAt: start, closedAt: end, closeDate: "2026-12-31", source: "Referral", isOpen: false, isWon: true, closeReason: null, people: [{ contactExternalId: "1", role: null }], morePeople: false,
      history: [
        { field: "stage", value: "Lead in", ref: "11", happenedAt: start }, { field: "amount", value: "100000", happenedAt: start }, { field: "close_date", value: null, happenedAt: start }, { field: "owner", value: null, ref: "1", happenedAt: start },
        { field: "stage", value: "Proposal", ref: "12", happenedAt: "2026-12-10T15:00:00.000Z" },
        { field: "stage", value: "Won", ref: "won:1", happenedAt: end }, { field: "amount", value: "120050", happenedAt: end }, { field: "close_date", value: "2026-12-31", happenedAt: end }, { field: "owner", value: null, ref: "2", happenedAt: end },
      ],
    }]);
    expect(lacks).toEqual([]);
    expect(pastsAsked(sent)).toEqual([1]);
  });

  test("the people on a deal: only one with several costs a question more", async () => {
    const all = [deal(1, { participants: [1] }), deal(2, { participants: [5, 1, 6] }), deal(3, { person_id: null, participants: [] }), deal(4, { person_id: null, participants: [7] })];
    const sent = onPipedrive(world({ deals: all }));
    const peopleOf = async () => { const { records, lacks } = await readAll("deals.page"); return [records.map(({ people, morePeople }) => [people?.map((one: any) => one.contactExternalId), morePeople]), lacks]; };
    expect(await peopleOf()).toEqual([[[["1"], false], [["1", "5", "6"], false], [[], false], [["7"], false]], []]);
    expect(sent.flatMap(({ path }) => /deals\/(\d+)\/participants$/.exec(path)?.[1] ?? [])).toEqual(["2", "4"]);
    // A user who may not see them. The deals come in, and it is said once.
    onPipedrive(world({ deals: all }), { hidden: ["/participants"] });
    expect(await peopleOf()).toEqual([[[["1"], false], [undefined, undefined], [[], false], [undefined, undefined]], ["deals_people"]]);
    // A Pipedrive that doesn't know the count: the one it names is there, and nobody is said to be gone.
    onPipedrive(world({ deals: all }), { extras: [] });
    expect(await peopleOf()).toEqual([[[["1"], true], [["1"], true], [[], true], [[], true]], []]);
  });

  test("why a deal was lost, and why it was won if the company has a field for it", async () => {
    const fields = { ...world().fields, deals: [...world().fields.deals, { code: code(8), name: "Win reason", type: "varchar", custom: true }] }, custom_fields = { [code(8)]: "Fast setup" };
    onPipedrive(world({ fields, deals: [deal(1, { status: "lost", lost_time: AT, lost_reason: "Too expensive", custom_fields }), deal(2, { status: "won", won_time: AT, custom_fields }), deal(3, { custom_fields })] }));
    expect((await readAll("deals.page")).records.map(({ closeReason }) => closeReason)).toEqual(["Too expensive", "Fast setup", null]);
  });

  test("job titles and who unsubscribed, where the company has them", async () => {
    const persons = [person(1, { job_title: "Head of Finance", marketing_status: "unsubscribed" }), person(2, { job_title: null, marketing_status: "no_consent" })];
    const read = async () => (await readAll("contacts.page")).records.map(({ jobTitle, optedOut }) => [jobTitle, optedOut]);
    const sent = onPipedrive(world({ persons }), { extras: ["marketing_status"] });
    expect(await read()).toEqual([["Head of Finance", true], [null, false]]);
    expect(sent.filter(({ path }) => path.endsWith("/persons"))).toHaveLength(1);
    // Refused, so it is asked again without.
    onPipedrive(world({ persons }));
    expect(await read()).toEqual([["Head of Finance", undefined], [null, undefined]]);
  });

  const stagesOf = async (more: Partial<DealRow>) => {
    onPipedrive(world({ deals: [deal(1, { update_time: "2027-01-05T15:00:00Z", ...more })] }));
    const [found] = (await readAll("deals.page")).records;
    return { ...found, steps: found.history.filter((one: any) => one.field === "stage").map((one: any) => [one.value, one.happenedAt.slice(0, 10)]) };
  };
  test("a deal that was lost and opened again goes back to its stage, and one that is moved while lost isn't lost twice", async () => {
    const past = [change("status", "open", "lost", "2026-12-10T15:00:00Z"), change("stage_id", "11", "12", "2026-12-12T15:00:00Z")];
    expect(await stagesOf({ stage_id: 12, status: "lost", lost_time: "2026-12-10T15:00:00Z", past })).toMatchObject({ steps: [["Lead in", "2026-12-01"], ["Lost", "2026-12-10"]], closedAt: "2026-12-10T15:00:00.000Z", isOpen: false, isWon: false });
    expect(await stagesOf({ stage_id: 12, past: [...past, change("status", "lost", "open", "2026-12-20T15:00:00Z")] })).toMatchObject({ steps: [["Lead in", "2026-12-01"], ["Lost", "2026-12-10"], ["Proposal", "2026-12-20"]], closedAt: null, isOpen: true });
  });
  test("what a deal was made with is its start and no change, and a deal that came in closed has no other past", async () => {
    expect(await stagesOf({ past: [change("stage_id", null, "11", AT), change("status", null, "open", AT), change("value", null, "1200.5", "2026-12-01T15:00:01Z")] })).toMatchObject({ steps: [["Lead in", "2026-12-01"]], history: [{ field: "stage" }, { field: "amount", value: "120050", happenedAt: "2026-12-01T15:00:00.000Z" }, { field: "close_date" }, { field: "owner" }] });
    expect(await stagesOf({ status: "won", won_time: "2026-03-05T15:00:00Z", past: [] })).toMatchObject({ steps: [["Won", "2026-12-01"]], closedAt: "2026-03-05T15:00:00.000Z" });
  });
  test("a stage that is gone, another currency, and a deal without a value, an owner or a company", async () => {
    onPipedrive(world({ deals: [deal(1, { stage_id: 99, currency: "JPY", value: 5000 }), deal(2, { value: null, owner_id: null, org_id: null })] }));
    expect((await readAll("deals.page")).records).toMatchObject([{ stage: "Unnamed stage", stageExternalId: "99", amount: 5000, currency: "JPY" }, { amount: null, ownerExternalId: null, companyExternalId: null }]);
  });

  test("the archive is read too, and a user who may not see it is told", async () => {
    const data = world({ deals: [deal(1)], archived: [deal(2)] });
    onPipedrive(data);
    expect((await readAll("deals.page")).records.map((one) => one.externalId)).toEqual(["1", "2"]);
    onPipedrive(data, { hidden: ["deals/archived"] });
    expect(await readAll("deals.page")).toMatchObject({ records: [{ externalId: "1" }], lacks: ["deals_archived"] });
  });
  test("refuses a place it didn't make", async () => {
    onPipedrive(world());
    for (const position of ["7", "x:1", "open"]) expect(await codeOf(pipedriveConnector(db, settings).read("deals.page", { position }))).toBe("tool_bad_answer");
  });
});

test("an answer in another form, or a refusal nobody expects, stops with words of our own", async () => {
  for (const [answer, expected] of [[() => json({ data: "x" }), "tool_bad_answer"], [() => json({}), "tool_bad_answer"], [() => refusal(400), "tool_refused"], [() => refusal(404), "pipedrive_other_address"], [() => refusal(500), "tool_unavailable"], [guard, "tool_slow_down"]] as const) {
    onPipedrive(world(), { instead: answer });
    expect(await codeOf(readAll("companies.page")), expected).toBe(expected);
  }
  // A list that never ends would go on for hours.
  onPipedrive(world(), { instead: ({ path }) => (path.endsWith("Fields") ? json({ data: [], additional_data: { next_cursor: "same" } }) : undefined) });
  expect(await codeOf(readAll("companies.page"))).toBe("tool_bad_answer");
});

describe("fields that an owner picked", () => {
  const field = (n: number, name: string, type: string, more: object = {}) => ({ code: code(n), name, type, custom: true, ...more });
  const AREAS = { options: [{ id: 1, label: "North" }, { id: 2, label: "West" }] };
  const fields = { ...STANDARD, organizations: [...STANDARD.organizations, field(21, "Area", "set", AREAS), field(22, "Ends", "date"), field(23, "Boss", "people"), field(24, "Home phone", "phone")], deals: [...STANDARD.deals, ...Array.from({ length: 16 }, (_, i) => field(30 + i, `Number ${i}`, "double"))] };
  const pick = (n: number, type: string) => ({ name: code(n), label: `Field ${n}`, type });
  const openWith = async (syncRulesJson: Json) => openConnector(context, { ...(await source("pipedrive", "direct", settings)), syncRulesJson });

  test("the list has only the company's own fields, without people and phone numbers", async () => {
    onPipedrive(world({ fields }));
    const all = await (await open()).read("fields", {});
    expect([all.companies.map(({ label, type }) => [label, type]), all.deals.length]).toEqual([[["Area", "choice"], ["Ends", "date"]], 16]);
  });

  test("come in by name, or with all the others if there are more than Pipedrive takes", async () => {
    const organizations = [company(1, { custom_fields: { [code(21)]: [1, 2], [code(22)]: "2027-06-01" } }), company(2, { custom_fields: {} })], deals = [deal(1, { custom_fields: { [code(30)]: 7 } })];
    const sent = onPipedrive(world({ fields, organizations, deals }));
    const rules = { companies: { region: pick(21, "choice"), renewal: pick(22, "date"), contractStart: pick(99, "date") }, extra: { companies: [], deals: Array.from({ length: 16 }, (_, i) => pick(30 + i, "number")) } };
    const connector = await openWith(rules), page = await connector.read("companies.page", { position: null });
    expect(page.records).toMatchObject([{ region: "North, West", renewsOn: "2027-06-01" }, { region: null, renewsOn: null }]);
    expect([page.records[0]!.contractStartsOn, page.lacks]).toEqual([undefined, ["picked_companies"]]);
    expect((await connector.read("deals.page", { position: null })).records[0]!.extra).toEqual({ [code(30)]: 7 });
    const asked = (what: string) => sent.find(({ path }) => path.endsWith(what))!.url.searchParams.get("custom_fields");
    expect([asked("/v2/organizations"), asked("/v2/deals")]).toEqual([[code(21), code(22)].join(","), null]);
  });
});
