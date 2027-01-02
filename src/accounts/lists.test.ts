import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { NETWORK_LIST, WEST_LIST } from "../../sample/account-lists.ts";
import { hadDeal, listRows, traitsOf, wonCompanies } from "../../sample/account-lists-key.ts";
import { generateSample } from "../../sample/generate.ts";
import { loadSample, removeSample } from "../../sample/index.ts";
import { MOST_ON_LIST } from "../core/api/account-lists.ts";
import { localDay } from "../core/dates.ts";
import { accountListCompanies, accountLists, auditEvents, companies, facts, leads, user, workspace } from "../db/schema.ts";
import { add, addCompany, addDeal, addPerson, addTeam, addToCalendar, at, db, NOW, ZONE } from "../followups/test-kit.ts";
import { formatValue, readAccountList, readSimilar } from "../metrics/index.ts";
import { addWorkspace, request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { domainFrom } from "./list-file.ts";
import { accountListRoutes } from "./list-routes.ts";

type Who = (typeof ROLES_AND_NOBODY)[number];
const send = async (method: string, path: string, body?: unknown, role: Who = "editor") => {
  const init = body === undefined ? {} : typeof body === "string" ? { body, headers: { "content-type": "text/csv" } } : { body: JSON.stringify(body), headers: { "content-type": "application/json" } };
  const response = await request(method, path, role, init, env, accountListRoutes);
  return { status: response.status, body: (await response.json()) as any };
};
const look = async (id: string) => (await send("GET", `/api/account-lists/${id}`)).body;
const FILTER = { segments: [], regions: [], minEmployees: null, maxEmployees: null, ownerId: null, withoutDeal: false };
const make = (id: string, more: object = {}) => send("POST", `/api/account-lists/${id}`, { name: "Spring", ownerId: null, filter: null, ...more });
const on = async (id: string) => (await db.select({ id: accountListCompanies.companyId }).from(accountListCompanies).where(eq(accountListCompanies.listId, id))).map((one) => one.id).sort();
const settings = async () => (await db.select().from(workspace))[0]!;

beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ["Date"] }); });
afterEach(() => { vi.useRealTimers(); });

describe("the sample's lists", () => {
  const rows = generateSample(localDay(NOW, ZONE), ZONE);
  beforeEach(async () => { await addWorkspace({ timeZone: ZONE }); await db.insert(user).values({ id: "person-editor", name: "Mock editor", email: "editor@quillmere.example", role: "editor" }); await loadSample(env, await settings(), NOW); });

  test.each([WEST_LIST, NETWORK_LIST])("%s: every line and every total is what the rows say", async (id) => {
    const numbers = await readAccountList({ db, workspace: await settings(), now: NOW }, id);
    const expected = listRows(rows, id, NOW, ZONE);
    expect(expected.length).toBeGreaterThan(5);
    expect(numbers.rows.map((one) => ({ id: one.id, people: one.people, lastContact: one.lastContact, meetings: one.meetings, openDeals: one.openDeals, openValue: one.openValue ?? 0 })).sort((a, b) => (a.id < b.id ? -1 : 1))).toEqual(expected);
    const sum = (key: "people" | "meetings" | "openDeals" | "openValue") => expected.reduce((all, one) => all + one[key], 0);
    const from = numbers.weeks.at(-1)!.from;
    expect(numbers.totals).toEqual({ companies: expected.length, people: sum("people"), meetings: sum("meetings"), openDeals: sum("openDeals"), openValue: sum("openValue"), inTouch: expected.filter((one) => one.lastContact && one.lastContact >= from).length });
    // The weeks add up to the same meetings.
    expect(numbers.weeks.reduce((all, one) => all + one.meetings, 0)).toBe(numbers.totals.meetings);
    expect(numbers.weeks).toHaveLength(12);
    expect(numbers.weeks.map((one) => one.running)).toEqual([true, ...Array.from({ length: 11 }, () => false)]);
    // The page says the same numbers.
    const page = await look(id);
    expect(page.rows).toHaveLength(expected.length);
    expect(page.totals).toMatchObject({ companies: String(expected.length), meetings: formatValue(sum("meetings"), "count", null), openValue: formatValue(sum("openValue"), "money", "USD") });
    expect(page.rows.every((one: any) => one.fit !== null)).toBe(true);
  });

  test("the list from a filter has exactly the companies that fit it", async () => {
    const page = await look(WEST_LIST);
    expect(page.filter).toMatchObject({ segments: ["Clinic group"], regions: ["West"], minEmployees: 150 });
    const { status, body } = await make("again", { filter: { ...FILTER, segments: ["clinic group"], regions: ["west"], minEmployees: 150 } });
    expect([status, body.companies]).toEqual([200, page.rows.length]);
    expect(await on(body.id)).toEqual(await on(WEST_LIST));
    expect(body.id).toBe("smp_again");
  });

  test("every suggestion says what it shares with enough won customers, and it is true", async () => {
    const won = wonCompanies(rows).map((id) => traitsOf(rows, id));
    for (const list of [WEST_LIST, NETWORK_LIST]) {
      const { status, body } = await send("GET", `/api/account-lists/${list}/similar`, undefined, "reader");
      expect([status, body.state, body.won]).toEqual([200, "ok", won.length]);
      expect(body.companies.length).toBeGreaterThan(3);
      const members = await on(list);
      for (const one of body.companies) {
        const own = traitsOf(rows, one.id);
        expect(one.shares.length).toBeGreaterThanOrEqual(2);
        for (const { what, value } of one.shares) expect(own[what as keyof typeof own]).toBe(value);
        expect(one.customers).toBe(won.filter((other) => one.shares.every(({ what, value }: any) => other[what as keyof typeof other] === value)).length);
        expect(one.customers).toBeGreaterThanOrEqual(3);
        expect([hadDeal(rows, one.id), members.includes(one.id)]).toEqual([false, false]);
        expect(JSON.stringify(one)).not.toMatch(/score/i);
      }
    }
  });

  test("the sample's lists go with the sample", async () => {
    await removeSample(env);
    expect([await db.select().from(accountLists), await db.select().from(accountListCompanies)]).toEqual([[], []]);
  });
});

describe("your own lists", () => {
  beforeEach(async () => { await addTeam(); for (const name of ["oak", "elm", "fir"]) await addCompany(name, { deal: name === "oak" ? {} : false }); });

  test("who may see and change them", async () => {
    await make("l1");
    const calls: [string, string, unknown?][] = [["GET", "/api/account-lists"], ["GET", "/api/account-lists/l1"], ["GET", "/api/account-lists/l1/similar"], ["POST", "/api/account-lists/l1", { name: "A", ownerId: null, filter: null }], ["POST", "/api/account-lists/l1/companies", { companyIds: ["c-oak"] }], ["POST", "/api/account-lists/l1/take-off", { companyIds: ["c-oak"] }], ["POST", "/api/account-lists/l1/file", "Company,Website\noak Clinic,oak.example\n"], ["DELETE", "/api/account-lists/l1"]];
    for (const [method, path, body] of calls) for (const role of ROLES_AND_NOBODY) {
      const allowed = role && (method === "GET" || role !== "reader");
      if (allowed) continue;
      expect([method, path, role, (await send(method, path, body, role)).status]).toEqual([method, path, role, role ? 403 : 401]);
    }
    for (const [method, path, body] of calls) expect([path, (await send(method, path, body, method === "GET" ? "reader" : "editor")).status]).toEqual([path, 200]);
  });

  test("made, changed and filled: doing it twice leaves the same", async () => {
    for (let i = 0; i < 2; i++) expect((await make("l1", { ownerId: "person-reader" })).status).toBe(200);
    for (let i = 0; i < 2; i++) expect((await send("POST", "/api/account-lists/l1/companies", { companyIds: ["c-oak", "c-elm", "c-elm"] })).status).toBe(200);
    expect(await on("l1")).toEqual(["c-elm", "c-oak"]);
    expect((await send("GET", "/api/account-lists")).body).toMatchObject({ canEdit: true, lists: [{ id: "l1", name: "Spring", owner: { id: "person-reader", name: "Mock reader" }, companies: 2 }] });
    expect((await make("l1", { name: "Summer" })).body.companies).toBe(2);
    for (let i = 0; i < 2; i++) expect((await send("POST", "/api/account-lists/l1/take-off", { companyIds: ["c-oak"] })).status).toBe(200);
    expect(await on("l1")).toEqual(["c-elm"]);
    for (let i = 0; i < 2; i++) expect((await send("DELETE", "/api/account-lists/l1")).status).toBe(200);
    expect(await db.select().from(accountListCompanies)).toEqual([]);
    expect(new Set((await db.select({ action: auditEvents.action }).from(auditEvents)).map((one) => one.action))).toEqual(new Set(["account_list.save", "account_list.add", "account_list.take_off", "account_list.remove"]));
  });

  test("what can't be done says so, and changes nothing", async () => {
    await make("l1");
    expect((await make("l2", { ownerId: "nobody" })).body.error.code).toBe("account_list_owner_gone");
    expect((await make("l2", { filter: FILTER })).status).toBe(400);
    expect((await make("l2", { filter: { ...FILTER, minEmployees: 50, maxEmployees: 10 } })).status).toBe(400);
    expect((await send("POST", "/api/account-lists/l1/companies", { companyIds: ["c-oak", "c-gone"] })).body.error.code).toBe("account_list_company_gone");
    expect((await send("POST", "/api/account-lists/l9/companies", { companyIds: ["c-oak"] })).status).toBe(404);
    expect((await send("GET", "/api/account-lists/l9")).status).toBe(404);
    expect((await send("GET", "/api/account-lists/l9/similar")).status).toBe(404);
    expect([await on("l1"), (await db.select().from(accountLists)).length]).toEqual([[], 1]);
  });

  test("a list holds so many and no more", async () => {
    await db.$client.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${MOST_ON_LIST + 1}) INSERT INTO companies (id, created_at, updated_at, source_id, external_id, name, employees) SELECT 'x' || i, 0, 0, 'crm', 'x' || i, 'Larchmere ' || i, i FROM n`).run();
    expect((await make("l1", { filter: { ...FILTER, minEmployees: 1 } })).body.error.code).toBe("account_list_full");
    expect(await db.select().from(accountLists)).toEqual([]);
    expect((await make("l1", { filter: { ...FILTER, minEmployees: 2 } })).body.companies).toBe(MOST_ON_LIST);
    expect((await send("POST", "/api/account-lists/l1/companies", { companyIds: ["x1"] })).body.error.code).toBe("account_list_full");
    // Who is on it already takes no more room.
    expect((await send("POST", "/api/account-lists/l1/companies", { companyIds: ["x2"] })).status).toBe(200);
  });

  test("a filter goes by what the CRM says, and by companies without any deal", async () => {
    await db.update(companies).set({ segment: " Clinic group", region: "West", employees: 80, ownerId: "zoe" }).where(eq(companies.id, "c-elm"));
    await db.update(companies).set({ region: "West" }).where(eq(companies.id, "c-oak"));
    const members = async (id: string, filter: object) => { await make(id, { filter: { ...FILTER, ...filter } }); return on(id); };
    expect(await members("a", { regions: ["west"] })).toEqual(["c-elm", "c-oak"]);
    expect(await members("b", { regions: ["West"], withoutDeal: true })).toEqual(["c-elm"]);
    expect(await members("c", { segments: ["clinic group"], minEmployees: 50, maxEmployees: 99, ownerId: "zoe" })).toEqual(["c-elm"]);
    expect((await look("c")).filter.owner).toBe("Zoe Mock");
    // It was filled once.
    await db.update(companies).set({ region: "West" }).where(eq(companies.id, "c-fir"));
    expect(await on("a")).toEqual(["c-elm", "c-oak"]);
    expect((await make("a", { filter: { ...FILTER, regions: ["West"] } })).body.companies).toBe(2);
  });

  test("one line: contact either way, one meeting for the calendar and the CRM, and other currencies apart", async () => {
    await make("l1");
    await send("POST", "/api/account-lists/l1/companies", { companyIds: ["c-oak", "c-elm"] });
    await add("email", "03-01 10:00", "oak");
    await add("meeting", "03-02 10:00", "oak");
    await addToCalendar("m1", "03-02 10:00", ["guest"], { companyId: "c-oak" });
    await addToCalendar("m2", "03-20 10:00", ["guest"], { companyId: "c-oak" }); // not yet
    await add("meeting", "03-03 10:00", "oak", { outcome: "No show" });
    await add("email", "03-04 10:00", "oak", { direction: "in", subject: "Accepted: Demo" });
    await addPerson("oak2", "c-oak");
    await addPerson("inside", "c-oak", { isInternal: true });
    await addDeal("oak-eur", { companyId: "c-oak", amount: 500_000, currency: "EUR" });
    await addDeal("oak-won", { companyId: "c-oak", isOpen: false, isWon: true });
    await addDeal("oak-out", { companyId: "c-oak", amount: 900_000, deletedAt: new Date(0) });
    const page = await look("l1");
    expect(page.rows[0]).toMatchObject({ id: "c-oak", people: 2, lastContact: "2027-03-02", meetings: 1, isCustomer: true, deal: { count: 2, value: null } });
    expect(page.rows[1]).toMatchObject({ id: "c-elm", people: 1, lastContact: null, meetings: 0, isCustomer: false, deal: null, fit: null });
    expect(page.totals).toEqual({ companies: "2", people: "3", inTouch: "1", meetings: "1", openDeals: "2", openValue: formatValue(0, "money", "USD") });
    expect(page.weeks[1]).toMatchObject({ from: "2027-03-01", inTouch: "1", meetings: "1", running: false });
    expect(page.notes.join(" ")).toContain("1 open deal is in another currency");
    expect(page.notes.join(" ")).toContain("2 companies have no industry in your CRM");
    expect(page.notes.join(" ")).toContain("You can add one in Brain");
  });

  test("the fit says no as soon as one fact does", async () => {
    await make("l1");
    await send("POST", "/api/account-lists/l1/companies", { companyIds: ["c-oak"] });
    await db.update(companies).set({ employees: 10, segment: "Clinic group" }).where(eq(companies.id, "c-oak"));
    await db.insert(facts).values([{ id: "f1", key: "ideal_customer.segment", type: "ideal_customer", statement: "We sell to clinic groups.", valueJson: { segment: "Clinic group" }, status: "approved" }, { id: "f2", key: "ideal_customer.size", type: "ideal_customer", statement: "With 30 staff or more.", valueJson: { min_employees: 30 }, status: "approved" }] as never);
    expect((await look("l1")).rows[0].fit).toEqual({ answer: "no", why: "Your CRM says 10 people work there." });
  });
});

describe("a file", () => {
  beforeEach(async () => { await addTeam(); for (const name of ["oak", "elm", "fir"]) await addCompany(name, { deal: false }); await make("l1"); });
  const upload = (text: string) => send("POST", "/api/account-lists/l1/file", text);

  test("finds companies by website, then by full name, and tells what it doesn't know", async () => {
    await addCompany("elm2", { deal: false });
    await db.update(companies).set({ name: "elm Clinic" }).where(eq(companies.id, "c-elm2"));
    const { status, body } = await upload("Company,Website\nAnything,https://www.Oak.example/about\nFIR clinic,\nelm clinic,\nNobody Knows,nobody.example\n,\n");
    expect([status, body]).toEqual([200, { added: 2, already: 0, unknown: { count: 1, names: ["Nobody Knows"] }, unclear: { count: 1, names: ["elm clinic"] } }]);
    expect(await on("l1")).toEqual(["c-fir", "c-oak"]);
    expect((await upload("Website\noak.example\nelm.example\n")).body).toMatchObject({ added: 1, already: 1 });
  });
  test("goes by work emails if that is all there is, and never by a mail service", async () => {
    await db.update(companies).set({ domain: "gmail.com" }).where(eq(companies.id, "c-elm"));
    expect((await upload("Email,Role\nsomeone@oak.example,Buyer\nother@oak.example,User\nx@gmail.com,User\n")).body).toMatchObject({ added: 1, unknown: { count: 0 } });
    expect(await on("l1")).toEqual(["c-oak"]);
  });
  test("refuses what isn't a list of companies", async () => {
    expect((await upload("Color,Shape\nred,round\n")).body.error.code).toBe("account_file_no_company");
    expect((await upload("")).status).toBe(400);
    expect(await on("l1")).toEqual([]);
  });
  test("reads a website however it is written", () => {
    expect(["https://www.oak.example/a?b", "oak.example", "OAK.example:443", "www.oak.example", "gmail.com", "Oak Clinic", "oak", "javascript:alert(1)"].map(domainFrom)).toEqual(["oak.example", "oak.example", "oak.example", "oak.example", null, null, null, null]);
  });
});

describe("companies like the ones you won", () => {
  const company = async (name: string, segment: string | null, employees: number | null, source: string | null, won: boolean) => {
    await addCompany(name, { deal: won ? { isOpen: false, isWon: true, source } : false });
    await db.update(companies).set({ segment, employees }).where(eq(companies.id, `c-${name}`));
    if (!won && source) await db.insert(leads).values({ id: `l-${name}`, sourceId: "crm", externalId: `l-${name}`, companyId: `c-${name}`, source, createdOn: at("02-01 09:00") });
  };
  beforeEach(async () => { await addTeam(); await make("l1"); });

  test("two won customers are no pattern, and three are", async () => {
    await company("w1", "Clinic group", 120, "Partner", true);
    await company("w2", "Clinic group", 140, "Ads", true);
    await company("free", "clinic GROUP", 110, "Partner", false);
    expect(await readSimilar(db, "l1", false)).toMatchObject({ state: "few", won: 2, companies: [] });
    await company("w3", "Clinic group", 200, "Partner", true);
    expect((await readSimilar(db, "l1", false)).companies).toEqual([{ id: "c-free", name: "free Clinic", domain: "free.example", customers: 3, shares: [{ what: "industry", value: "clinic GROUP" }, { what: "size", value: "100 to 249 people" }] }]);
  });
  test("those that share the most come first, and one thing in common isn't enough", async () => {
    for (const n of [1, 2, 3]) await company(`w${n}`, "Clinic group", 120, "Partner", true);
    await company("two", "Clinic group", 20, "Partner", false);
    await company("all", "Clinic group", 130, "Partner", false);
    await company("one", "Clinic group", 20, "Ads", false);
    await company("blank", null, null, null, false);
    await company("lost", "Clinic group", 120, "Partner", false);
    await addDeal("lost", { companyId: "c-lost", isOpen: false, isWon: false });
    // A deal that an owner left out of the numbers was still a deal.
    await company("out", "Clinic group", 120, "Partner", false);
    await addDeal("out", { companyId: "c-out", deletedAt: new Date(0) });
    await company("mail", "Clinic group", 120, "Partner", false);
    await db.update(companies).set({ domain: "gmail.com" }).where(eq(companies.id, "c-mail"));
    const { companies: found, total } = await readSimilar(db, "l1", false);
    expect([found.map((one) => [one.id, one.shares.length]), total]).toEqual([[["c-all", 3], ["c-two", 2]], 2]);
    await send("POST", "/api/account-lists/l1/companies", { companyIds: ["c-all"] });
    expect((await readSimilar(db, "l1", false)).companies.map((one) => one.id)).toEqual(["c-two"]);
  });
  test("says what the CRM doesn't give", async () => {
    for (const n of [1, 2, 3]) await company(`w${n}`, null, 120, "Partner", true);
    expect((await send("GET", "/api/account-lists/l1/similar")).body.notes).toEqual(["Your CRM doesn't give an industry for any company you won, so that isn't compared. An owner can pick the fields under Connections."]);
  });
});
