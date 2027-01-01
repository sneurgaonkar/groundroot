import { introspectWorkflow } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { sealSettings } from "../connectors/index.ts";
import { TryAgain } from "../connectors/types.ts";
import { syncView } from "../core/contract.ts";
import { decryptText, emailFingerprint } from "../core/crypto.ts";
import { AppError } from "../core/errors.ts";
import { alerts, appErrors, companies, dailyMetrics, dealEvents, deals, jobs, leads, people, settingsSnapshots, sources, syncCursors, syncRuns, user } from "../db/schema.ts";
import { addWorkspace, db } from "../ops/test-helpers.ts";
import { company, contact, day, deal, fakeConnector, type Script } from "./fake-connector.ts";
import { forgetPosition, handleDeadRuns, isBusy, lastSyncErrors, latestSyncs, startSync } from "./index.ts";
import { addSource, count, later, noted, range, runOf, sourceOf, sync, syncUntil, TUESDAY } from "./test-kit.ts";

beforeEach(async () => { await addWorkspace(); });

const crm = (n = 25): Script => ({ companies: range(n, company), contacts: range(n, (i) => contact(i)), deals: range(n, (i) => deal(i)), pageSize: 10 });
const TABLES = ["companies", "people", "leads", "deals", "deal_events", "daily_metrics"];
/** Everything but the times rows were touched and the randomly encrypted emails. */
async function snapshot() {
  const found: Record<string, unknown[]> = {};
  for (const table of TABLES) found[table] = (await env.DB.prepare(`SELECT * FROM ${table} ORDER BY source_id, external_id`).all()).results.map(({ updated_at: _u, ...row }) => row);
  return found;
}
const eventsOf = async (externalId: string) => (await db.select({ field: dealEvents.field, old: dealEvents.oldValue, new: dealEvents.newValue, at: dealEvents.happenedAt, origin: dealEvents.origin })
  .from(dealEvents).innerJoin(deals, eq(deals.id, dealEvents.dealId)).where(eq(deals.externalId, externalId)).orderBy(asc(dealEvents.happenedAt), asc(dealEvents.externalId)));

test("a sync saves companies, people, leads and deals, linked to each other", async () => {
  await db.insert(user).values([{ id: "u1", name: "Maya", email: "maya@quillmere.example", role: "owner" }, { id: "u2", name: "Leo", email: "leo@gmail.com", role: "owner" }, { id: "u3", name: "Ana", email: "ana@agency.example", role: "reader" }]);
  await addSource();
  const ran = await sync({
    companies: [company(1)],
    contacts: [contact(1, { qualifiedAt: "2027-01-06T10:00:00.000Z", campaign: "spring" }), contact(2), contact(3, { email: "Sam@Quillmere.example" }), contact(4, { email: "x@gmail.com" }), contact(5, { email: "y@agency.example" }), contact(6, { email: null })],
    deals: [deal(1, { amount: null, closedAt: "2027-01-08T00:00:00.000Z", isOpen: false, isWon: true })],
  });
  expect(ran.status).toBe("ok");
  const [one] = await db.select().from(companies);
  expect(one).toMatchObject({ sourceId: "s1", externalId: "c1", name: "Company 1", domain: "company1.example", employees: 1, segment: "Small" });
  const persons = await db.select().from(people).orderBy(people.externalId);
  expect(persons.map((person) => [person.externalId, person.companyId, person.isInternal])).toEqual([["p1", one!.id, false], ["p2", null, false], ["p3", null, true], ["p4", null, false], ["p5", null, false], ["p6", null, false]]);
  expect(persons[0]!.emailHash).toBe(await emailFingerprint(env.ENCRYPTION_SECRET, "person1@company1.example"));
  expect(await decryptText(env.ENCRYPTION_SECRET, `person:${persons[0]!.id}`, persons[0]!.emailEncrypted!)).toBe("person1@company1.example");
  expect(persons[5]).toMatchObject({ emailHash: null, emailEncrypted: null });
  expect(await db.select().from(leads).where(eq(leads.externalId, "p1"))).toMatchObject([{ companyId: one!.id, qualifiedOn: new Date("2027-01-06T10:00:00Z"), source: "LinkedIn", campaign: "spring", createdByImport: false }]);
  expect(await db.select().from(deals)).toMatchObject([{ companyId: one!.id, amount: null, isOpen: false, isWon: true, ownerRef: "rep-1", closeDate: "2027-04-15", deletedAt: null }]);
  expect(await runOf(ran.runId)).toMatchObject({ status: "ok", rowsIn: 8, rowsSkipped: 0, errorPlain: null, workflowId: ran.runId, finished: TUESDAY });
  expect(await sourceOf()).toMatchObject({ status: "connected", lastOkAt: TUESDAY });
});

test("syncing twice, or repeating every step, adds nothing and changes nothing", async () => {
  await addSource();
  const script = { ...crm(), deals: range(25, (n) => deal(n, n % 2 ? {} : { history: [{ field: "stage", value: "Discovery", happenedAt: "2027-01-04T15:00:00.000Z" }, { field: "stage", value: "Demo", happenedAt: "2027-01-06T15:00:00.000Z" }] })) } satisfies Script;
  await sync(script, { twice: true });
  const first = await snapshot();
  expect(first.companies).toHaveLength(25);
  expect(first.people).toHaveLength(25);
  expect(first.leads).toHaveLength(25);
  expect(first.deals).toHaveLength(25);
  const again = await sync(script, { now: later(1) });
  expect(await snapshot()).toEqual(first);
  expect(await runOf(again.runId)).toMatchObject({ status: "ok", rowsIn: 75 });
  // What did change is updated in place, and a known person's email still opens.
  await sync({ ...script, contacts: [...script.contacts!.slice(1), contact(1, { name: "New Name", email: "new@company1.example" })] }, { now: later(2) });
  const [changed] = await db.select().from(people).where(eq(people.externalId, "p1"));
  expect(changed!.name).toBe("New Name");
  expect(await decryptText(env.ENCRYPTION_SECRET, `person:${changed!.id}`, changed!.emailEncrypted!)).toBe("new@company1.example");
  expect(await count("people")).toBe(25);
});

test("a repeated step doesn't count its page twice", async () => {
  await addSource();
  const ran = await sync({ ...crm(), skipped: { contacts: [{ ref: "p99", why: "It has no created date." }] } }, { twice: true });
  expect(await runOf(ran.runId)).toMatchObject({ status: "partial", rowsIn: 75, rowsSkipped: 1 });
});

test("a sync that is stopped anywhere continues from the same place, with the right counts", async () => {
  const finish = await (async () => { await addSource("whole"); await sync(crm(), { id: "whole" }); return (await sync(crm(), { id: "whole" })).steps.indexOf("finish"); })();
  expect(finish).toBeGreaterThan(5);
  // What comes after it makes the reports and looks for new choices, and by then the sync itself is done.
  for (let stop = 1; stop <= finish; stop++) {
    const id = `s${stop}`;
    await addSource(id);
    const tool = fakeConnector(crm());
    await syncUntil(stop, tool, { id });
    const read = tool.reads.length;
    const unfinished = (await db.select().from(syncCursors).where(eq(syncCursors.sourceId, id))).filter((one) => one.position?.startsWith("{"));
    // The lock of the dead run ends after an hour.
    await expect(sync(tool, { id, now: later(0, 59) })).rejects.toThrow("busy");
    const ran = await sync(tool, { id, now: later(1) });
    expect([stop, ran.status]).toEqual([stop, "ok"]);
    const where = `source_id = '${id}'`;
    for (const table of ["companies", "people", "leads", "deals"]) expect(await count(table, where)).toBe(25);
    expect(await count("deal_events", where)).toBe(25 * 5);
    // Every record counts once, however the read was split.
    expect(await runOf(ran.runId)).toMatchObject({ rowsIn: 75, status: "ok" });
    const here = unfinished.map((one) => JSON.parse(one.position!)).find((one) => !one.done);
    if (here) expect(tool.reads.slice(read).map((one) => one.position)).toContain(here.at);
    if (here) expect(tool.reads.slice(read).filter((one) => one.action === `${unfinished.find((one) => !JSON.parse(one.position!).done)!.object}.page`)[0]!.position).toBe(here.at);
  }
});

test("a read that began in an earlier run dates the numbers by its start", async () => {
  await addSource();
  await syncUntil(9, crm());
  await sync(crm(), { now: later(1) });
  expect((await sourceOf()).lastOkAt).toEqual(TUESDAY);
});

describe("failures", () => {
  const slow = (times: number, wait: number | null = null): Script["before"] => ({ action, nth }) => { if (action === "contacts.page" && nth > 1 && nth <= 1 + times) throw new TryAgain("tool_slow_down", wait); };

  test("a slow-down is waited out as long as the tool asks, or longer each time", async () => {
    await addSource();
    const asked = await sync({ ...crm(), before: slow(4, 42) });
    expect(asked).toMatchObject({ status: "ok", slept: [42, 42, 42, 42] });
    const growing = await sync({ ...crm(), before: slow(4) }, { now: later(1) });
    expect(growing.status).toBe("ok");
    growing.slept.forEach((seconds, n) => { expect(seconds).toBeGreaterThanOrEqual(15 * 3 ** n); expect(seconds).toBeLessThanOrEqual(Math.ceil(15 * 3 ** n * 1.5)); });
  });

  test("while it waits, the lock lasts longer than the wait", async () => {
    await addSource();
    const second: boolean[] = [];
    await sync({ ...crm(), before: slow(1, 3600) }, { whileAsleep: async () => void second.push(await startSync(noted().env, db, "s1", later(0, 119))) });
    expect(second).toEqual([false]);
  });

  test("five tries, bad records and a time-out end as partial, with a list of what is missing", async () => {
    await addSource();
    const bad = range(25, (n) => ({ ref: n === 1 ? "odd one@company.example" : `p${900 + n}`, why: "It has no created date." }));
    const ran = await sync({ ...crm(), skipped: { contacts: bad }, before: (read) => { slow(9)!(read); if (read.action === "deals.page") throw new TryAgain("tool_timeout"); } });
    expect(ran.status).toBe("partial");
    expect(ran.slept).toHaveLength(8); // four waits between five tries, twice
    const run = await runOf(ran.runId);
    expect(run).toMatchObject({ status: "partial", rowsIn: 35, rowsSkipped: 25 });
    const lines = run.errorPlain!.split("\n");
    expect(lines[0]).toBe("Contacts: only the first 10 contacts came in. HubSpot kept asking us to slow down. The next sync goes on from there.");
    expect(lines[1]).toBe("25 contacts were left out.");
    expect(lines[2]).toBe("- A record whose ID we can't show: It has no created date.");
    expect(lines.filter((line) => line.startsWith("- p"))).toHaveLength(19);
    expect(lines.at(-2)).toBe("- and 5 more");
    expect(lines.at(-1)).toBe("Deals: nothing came in. HubSpot didn't answer in time, five tries in a row. The next sync goes on from there.");
    // The numbers aren't complete, so they don't get a new "as of".
    expect(await sourceOf()).toMatchObject({ status: "connected", lastOkAt: null });
    // The next night goes on where contacts stopped, and still says what that read left out.
    const next = await sync(crm(), { now: later(1) });
    expect(await runOf(next.runId)).toMatchObject({ status: "partial", rowsIn: 75, rowsSkipped: 25 });
    expect(await count("people")).toBe(25);
  });

  test("a run that only left out bad records has fresh numbers", async () => {
    await addSource();
    expect((await sync({ ...crm(), skipped: { deals: [{ ref: "Row 4", why: "It has no stage." }] } })).status).toBe("partial");
    expect((await sourceOf()).lastOkAt).toEqual(TUESDAY);
  });

  test("a tool that asks for more than an hour is left alone until the next sync", async () => {
    await addSource();
    const ran = await sync({ ...crm(), before: slow(1, 3601) });
    expect(ran).toMatchObject({ status: "partial", slept: [] });
  });

  test("a refused key needs attention at once, and a good sync ends that", async () => {
    await addSource();
    const ran = await sync({ ...crm(), status: { state: "broken", code: "x" }, before: () => { throw new AppError("sync_no_file"); } });
    expect(ran.status).toBe("failed");
    expect(await sourceOf()).toMatchObject({ status: "needs_attention", lastOkAt: null });
    expect(await lastSyncErrors(db, ["s1"])).toEqual(new Map([["s1", "sync_no_file"]]));
    expect(await db.select().from(alerts)).toMatchObject([{ kind: "sync_stopped", subject: "s1", closedAt: null }]);
    await sync(crm(), { now: later(0, 5) });
    expect((await sourceOf()).status).toBe("connected");
    expect((await db.select().from(alerts))[0]!.closedAt).not.toBeNull();
    expect(await lastSyncErrors(db, ["s1"])).toEqual(new Map());
  });

  test("a permission missing for one kind of record doesn't stop the others", async () => {
    await addSource();
    const ran = await sync({ ...crm(), before: ({ action }) => { if (action === "companies.page") throw new AppError("no_access"); } });
    expect(ran.status).toBe("partial");
    expect((await sourceOf()).status).toBe("connected");
    expect(await count("deals")).toBe(25);
    expect((await runOf(ran.runId)).errorPlain).toContain("Companies: nothing came in. Your role doesn't allow that.");
  });

  test("a connector that can't even be opened needs attention", async () => {
    await addSource();
    const ran = await sync({ open: async () => { throw new AppError("decrypt_failed"); }, reads: [] });
    expect(ran.status).toBe("failed");
    expect((await sourceOf()).status).toBe("needs_attention");
  });

  test("three failed nights in a row stop it, and three failures in one night don't", async () => {
    await addSource();
    const down: Script = { ...crm(), before: () => { throw new TryAgain("tool_unavailable", 1); } };
    for (const minutes of [0, 61, 122]) await sync(down, { now: later(0, minutes) });
    expect((await sourceOf()).status).toBe("connected");
    await sync(down, { now: later(1) });
    expect((await sourceOf()).status).toBe("connected");
    await sync(down, { now: later(2) });
    expect((await sourceOf()).status).toBe("needs_attention");
    expect(await db.select().from(alerts)).toMatchObject([{ kind: "sync_stopped", subject: "s1" }]);
  });

  test("an error with customer text in it is stored as a code", async () => {
    await addSource();
    const ran = await sync({ ...crm(), before: ({ action }) => { if (action === "contacts.page") throw new Error("person1@company1.example"); } });
    expect((await runOf(ran.runId)).errorPlain).toBe("Contacts: nothing came in. Something went wrong on our side. The next sync tries again.");
    expect(await db.select().from(appErrors)).toMatchObject([{ code: "internal", route: "job:sync" }]);
  });

  test("a place the tool no longer knows is given up, so the next sync starts over", async () => {
    await addSource();
    await syncUntil(2, crm());
    const stale: Script = { ...crm(), before: ({ position, action }) => { if (action === "companies.page" && position === "10") throw new AppError("bad_input"); } };
    expect((await sync(stale, { now: later(1) })).status).toBe("partial");
    expect((await sync(crm(), { now: later(2) })).status).toBe("ok");
    expect(await count("companies")).toBe(25);
  });

  test("a tool that sends the same page for ever is stopped", async () => {
    await addSource();
    const tool = fakeConnector(crm());
    const open: typeof tool.open = async (...args) => {
      const real = await tool.open(...args);
      return { ...real, read: async (action: any, params: any) => (action === "companies.page" && params.position ? { records: [], skipped: [], next: params.position } : real.read(action, params)) as any };
    };
    const ran = await sync({ open, reads: [] });
    expect((await runOf(ran.runId)).errorPlain).toContain("The tool sent the same page over and over.");
  });
});

describe("the history of a deal", () => {
  const T = (d: number) => `2027-01-0${d}T15:00:00.000Z`;
  test("comes from the tool, with old values, and only once", async () => {
    await addSource();
    const history = [
      { field: "stage" as const, value: "Discovery", happenedAt: T(4) }, { field: "amount" as const, value: "1000000", happenedAt: T(4) },
      { field: "amount" as const, value: "1240000", happenedAt: T(6) }, { field: "amount" as const, value: "1240000", happenedAt: T(7) }, { field: "stage" as const, value: "Demo", happenedAt: T(7) },
    ];
    await sync({ deals: [deal(1, { history })] });
    const expected = [
      { field: "amount", old: null, new: "1000000", at: new Date(T(4)), origin: "crm" }, { field: "close_date", old: null, new: "2027-04-15", at: new Date(T(4)), origin: "crm" },
      { field: "created", old: null, new: null, at: new Date(T(4)), origin: "crm" }, { field: "owner", old: null, new: "rep-1", at: new Date(T(4)), origin: "crm" },
      { field: "stage", old: null, new: "Discovery", at: new Date(T(4)), origin: "crm" }, { field: "amount", old: "1000000", new: "1240000", at: new Date(T(6)), origin: "crm" },
      { field: "stage", old: "Discovery", new: "Demo", at: new Date(T(7)), origin: "crm" },
    ];
    expect(await eventsOf("d1")).toEqual(expected);
    // Later the tool sends only the newest change of each field. Nothing saved is lost.
    await sync({ deals: [deal(1, { history: [history[2]!, history[4]!] })] }, { now: later(1) });
    expect(await eventsOf("d1")).toEqual(expected);
  });

  test("builds up from what changed when the tool has none", async () => {
    await addSource();
    await sync({ deals: [deal(1), deal(2, { amount: null, stage: "Closed won", closedAt: T(8), isOpen: false, isWon: true })] });
    expect((await eventsOf("d1")).map((one) => [one.field, one.new, one.origin])).toEqual([["amount", "1240000", "upload"], ["close_date", "2027-04-15", "upload"], ["created", null, "upload"], ["owner", "rep-1", "upload"], ["stage", "Demo", "upload"]]);
    expect((await eventsOf("d2")).map((one) => [one.field, one.at.toISOString()])).toEqual([["close_date", T(4)], ["created", T(4)], ["owner", T(4)], ["stage", T(8)]]);
    await sync({ deals: [deal(1, { stage: "Proposal", amount: null }), deal(2, { amount: null, stage: "Closed won", closedAt: T(8), isOpen: false, isWon: true })] }, { now: later(1), twice: true });
    expect((await eventsOf("d1")).slice(5)).toEqual([{ field: "amount", old: "1240000", new: null, at: later(1), origin: "upload" }, { field: "stage", old: "Demo", new: "Proposal", at: later(1), origin: "upload" }]);
    expect(await eventsOf("d2")).toHaveLength(4);
  });
});

describe("switching the route", () => {
  const history = [{ field: "stage" as const, value: "Discovery", happenedAt: "2027-01-04T15:00:00.000Z" }, { field: "stage" as const, value: "Demo", happenedAt: "2027-01-06T15:00:00.000Z" }];
  test("to a pasted key or a file keeps every row and the deal history", async () => {
    await addSource();
    const script = { ...crm(), deals: range(25, (n) => deal(n, { history })) };
    await sync(script);
    const before = await snapshot();
    for (const [n, route] of (["direct", "csv"] as const).entries()) {
      await db.batch([db.update(sources).set({ route, secretEncrypted: await sealSettings(env, "s1", { file: { id: "f1", object: "deals" } }) }), forgetPosition(db, "s1")]);
      expect((await sync({ ...script, deals: script.deals.map((one) => ({ ...one, history: route === "csv" ? null : one.history })) }, { now: later(n + 1) })).status).toBe("ok");
      expect(await snapshot()).toEqual(before);
    }
  });

  test("to a file that words the same deals differently makes no false history", async () => {
    await addSource();
    const names = ["stage-17", "stage-18", "stage-19"];
    await sync({ deals: range(30, (n) => deal(n, { stage: names[n % 3]!, ownerRef: n % 2 ? null : "4411", history: [{ field: "stage", value: names[n % 3]!, happenedAt: "2027-01-04T15:00:00.000Z" }] })) });
    const before = await count("deal_events");
    const worded = (n: number, values = {}) => deal(n, { stage: ["Demo", "Proposal", "Contract"][n % 3]!, ownerRef: "Leo Park", ...values });
    const upload = async (id: string) => db.batch([db.update(sources).set({ route: "csv", secretEncrypted: await sealSettings(env, "s1", { file: { id, object: "deals" } }) }), forgetPosition(db, "s1")]);
    await upload("f1");
    // Stopped partway: what is left is still compared with the other route's words, even if a new file comes in between.
    await syncUntil(2, { deals: range(30, (n) => worded(n)), pageSize: 10 }, { now: later(1) });
    await upload("f2");
    const real = { 1: { amount: 5 }, 2: { closeDate: "2027-05-01" }, 3: { stage: "Closed won", isOpen: false, isWon: true, closedAt: later(1).toISOString() } } as Record<number, object>;
    expect((await sync({ deals: range(30, (n) => worded(n, real[n])), pageSize: 10 }, { now: later(2) })).status).toBe("ok");
    expect(await count("deal_events")).toBe(before + 3);
    expect((await db.select().from(dealEvents).where(eq(dealEvents.origin, "upload"))).map((one) => [one.field, one.newValue]).sort()).toEqual([["amount", "5"], ["close_date", "2027-05-01"], ["stage", "Closed won"]]);
    // The stage text did change, quietly. From the next file on, every change counts again.
    expect((await db.select().from(deals).where(eq(deals.externalId, "d4")))[0]).toMatchObject({ stage: "Proposal", ownerRef: "Leo Park" });
    await upload("f3");
    await sync({ deals: range(30, (n) => worded(n, n === 4 ? { stage: "Contract", ownerRef: "Ana Ruiz" } : real[n])) }, { now: later(3) });
    expect((await eventsOf("d4")).slice(-2)).toMatchObject([{ field: "owner", old: "Leo Park", new: "Ana Ruiz" }, { field: "stage", old: "Proposal", new: "Contract" }]);
    expect(await count("deal_events")).toBe(before + 5);
  });

  test("from a file to the tool puts the real history in place of our guesses", async () => {
    await addSource("s1", { route: "csv" }, { file: { id: "f1", object: "deals" } });
    await sync({ deals: [deal(1)] });
    await db.batch([db.update(sources).set({ route: "direct" }), forgetPosition(db, "s1")]);
    await sync({ deals: [deal(1, { history })] }, { now: later(1) });
    expect((await eventsOf("d1")).filter((one) => one.field === "stage").map((one) => [one.old, one.new, one.origin])).toEqual([[null, "Discovery", "crm"], ["Discovery", "Demo", "crm"]]);
    expect((await eventsOf("d1")).some((one) => one.origin === "upload")).toBe(false);
  });
});

test("a file loads only its own kind of record, never removes any, and an old position isn't used for a new file", async () => {
  await addSource("s1", { route: "csv", kind: "other_crm" }, { file: { id: "f1", object: "companies" } });
  const first = fakeConnector(crm(30));
  await syncUntil(2, first);
  await db.update(sources).set({ secretEncrypted: await sealSettings(env, "s1", { file: { id: "f2", object: "companies" } }) });
  const second = fakeConnector({ ...crm(5), counts: { companies: 999 } });
  expect((await sync(second, { now: new Date("2027-01-18T09:00:00Z") })).status).toBe("ok"); // a Monday
  expect(second.reads).toEqual([{ action: "companies.page", position: null }]);
  expect(await count("companies")).toBe(10);
  expect(await count("people")).toBe(0);
});

test("a file without an upload says what to do", async () => {
  await addSource("s1", { route: "csv" }, {});
  const ran = await sync(crm());
  expect(await runOf(ran.runId)).toMatchObject({ status: "failed", errorPlain: "There is no uploaded file to read. Open Connections and upload one." });
});

describe("daily numbers", () => {
  const web = { kind: "google_analytics" };
  const phones = day("2027-01-05", { metric: "device_sessions", dimensions: { device: "Phone" } });
  const ranges = (tool: ReturnType<typeof fakeConnector>) => tool.reads.map(({ from, to }) => [from, to]);
  test("load 26 weeks first, then the last five days again, and further back after a gap", async () => {
    await addSource("s1", web);
    const tool = fakeConnector({ days: [day("2027-01-11"), phones] });
    await sync(tool);
    await sync(tool, { now: later(1) });
    await sync(tool, { now: later(11) });
    expect(ranges(tool)).toEqual([["2026-07-13", "2027-01-11"], ["2027-01-07", "2027-01-12"], ["2027-01-07", "2027-01-22"]]);
    await forgetPosition(db, "s1");
    await sync(tool, { now: later(12) });
    expect(ranges(tool)[3]![0]).toBe("2026-07-20");
  });

  test("a number added two days late shows up with the next sync, and an owner can have more days read again", async () => {
    await addSource("s1", web);
    const script: Script = { days: [day("2026-12-20"), day("2027-01-09"), day("2027-01-11"), phones] };
    await sync(script);
    script.days!.push(day("2027-01-09", { metric: "key_events", value: 1 }), day("2026-12-20", { metric: "key_events", value: 1 }));
    await sync(script, { now: later(1) });
    const found = async () => (await db.select({ day: dailyMetrics.day }).from(dailyMetrics).where(eq(dailyMetrics.metric, "key_events")).orderBy(dailyMetrics.day)).map((row) => row.day);
    expect(await found()).toEqual(["2027-01-09"]);
    await db.update(sources).set({ reloadDays: 30 });
    await sync(script, { now: later(2) });
    expect(await found()).toEqual(["2026-12-20", "2027-01-09"]);
  });

  test("days a tool held back while its syncs worked are read as soon as it has them", async () => {
    await addSource("s1", web);
    const script: Script = { days: [day("2027-01-11"), phones] };
    await sync(script);
    for (let n = 1; n <= 14; n++) await sync(script, { now: later(n) });
    script.days!.push(day("2027-01-13"), day("2027-01-25"));
    await sync(script, { now: later(15) });
    expect(await count("daily_metrics")).toBe(4);
  });

  test("what a campaign is set to is kept for each day, and a repeat changes nothing", async () => {
    await addSource("s1", { kind: "ad_spend" }, { key: "k", sheet: { id: "1MadeUpSheetForTests0001", name: "Ad costs", tab: "Spend", object: "days", match: {}, fixed: {} } });
    const spend = day("2027-01-11", { source: "linkedin_ads", metric: "ad_spend", dimensions: { campaign: "Spring", currency: "USD" } });
    const set = (date: string, status: "running" | "paused") => ({ day: date, source: "linkedin_ads", campaignId: "77", name: "Spring", status, budget: 30_000, currency: "USD" });
    const script: Script = { days: [spend], settings: [set("2027-01-11", "running")] };
    await sync(script, { twice: true });
    script.settings = [set("2027-01-12", "paused")];
    await sync(script, { now: later(1), twice: true });
    const rows = await db.select().from(settingsSnapshots).orderBy(settingsSnapshots.day);
    expect(rows).toMatchObject([
      { sourceId: "s1", day: "2027-01-11", campaignRef: "linkedin_ads|77", name: "Spring", status: "running", budget: 30_000, currency: "USD" },
      { day: "2027-01-12", status: "paused" },
    ]);
  });

  test("a website that was read before we kept visitors, pages and devices is read from the start once more", async () => {
    await addSource("s1", web);
    const script: Script = { days: [day("2027-01-05")] };
    const tool = fakeConnector(script);
    await sync(tool);
    script.days = [day("2027-01-05"), phones];
    await sync(tool, { now: later(1) });
    await sync(tool, { now: later(2) });
    // The third one is an ordinary read again: five days back from the first day without visits.
    expect(ranges(tool)).toEqual([["2026-07-13", "2027-01-11"], ["2026-07-13", "2027-01-12"], ["2027-01-01", "2027-01-13"]]);
  });

  test("visits from AI assistants are split from the first day for a new website, and from the next whole week for one we knew", async () => {
    await addSource("s1", web);
    const script: Script = { days: [day("2027-01-05"), phones] };
    const tool = fakeConnector(script);
    const asked = () => tool.reads.map((read) => (read as { assistantsFrom?: string }).assistantsFrom);
    await sync(tool); // nothing was here before
    await sync(tool, { now: later(1) }); // visits, and no day that was split: as after an update
    await sync(tool, { now: later(5) });
    script.days!.push(day("2027-01-18", { metric: "ai_sessions", dimensions: { assistant: "All others" }, value: 0 }));
    await sync(tool, { now: later(9) });
    await sync(tool, { now: later(20) });
    // Mondays, but for the very first day.
    expect(asked()).toEqual(["2026-07-13", "2027-01-11", "2027-01-11", "2027-01-18", "2027-01-18"]);
  });

  test("a revised number replaces the old one, and one that is gone goes, but not when nothing comes back", async () => {
    await addSource("s1", web);
    const script: Script = { days: [phones, day("2027-01-05"), day("2027-01-11"), day("2027-01-11", { dimensions: { channel: "Direct" }, value: 3, isFinal: false })] };
    await sync(script);
    script.days = [phones, day("2027-01-05", { value: 99 }), day("2027-01-11", { value: 12.5 })];
    await sync(script, { now: later(1) });
    const rows = await db.select({ day: dailyMetrics.day, value: dailyMetrics.value, dimensions: dailyMetrics.dimensionsJson, final: dailyMetrics.isFinal }).from(dailyMetrics).where(eq(dailyMetrics.metric, "sessions")).orderBy(dailyMetrics.day);
    // January 5 is outside the five days, so it stays as it was.
    expect(rows).toEqual([{ day: "2027-01-05", value: 10, dimensions: { channel: "Email" }, final: true }, { day: "2027-01-11", value: 12.5, dimensions: { channel: "Email" }, final: true }]);
    script.days = [];
    await sync(script, { now: later(2) });
    expect(await count("daily_metrics")).toBe(3);
  });

  test("the same campaign on two platforms stays two numbers", async () => {
    await addSource("s1", { kind: "ad_spend", route: "csv" }, { file: { id: "f", object: "days" } });
    const spend = (source: string) => day("2024-02-01", { source, metric: "ad_spend", dimensions: { currency: "USD", campaign: "spring" }, value: 18_400 });
    await sync({ days: [spend("linkedin_ads"), spend("google_ads")] }); // years old, and still read
    expect(await count("daily_metrics")).toBe(2);
  });
});

describe("records that are gone from the tool", () => {
  test("a deal is marked, a person goes, a lead stays, and a company stays while something points to it", async () => {
    await addSource();
    await sync(crm());
    const script = { ...crm(), companies: range(23, company), contacts: range(24, (n) => contact(n)), deals: range(23, (n) => deal(n)) };
    await sync(script, { now: later(1), twice: true });
    expect(await count("deals", "deleted_at IS NOT NULL")).toBe(2);
    expect(await count("deal_events", "field = 'deleted'")).toBe(2);
    expect((await eventsOf("d25")).at(-1)).toMatchObject({ field: "deleted", at: later(1), origin: "crm" });
    expect(await count("people")).toBe(24);
    expect(await count("leads")).toBe(25);
    expect(await count("companies")).toBe(25);
    await sync(script, { now: later(2) });
    expect(await count("deal_events", "field = 'deleted'")).toBe(2);
    // The deal is back, so it was never gone.
    await sync(crm(), { now: later(3) });
    expect(await count("deals", "deleted_at IS NOT NULL")).toBe(0);
    expect(await count("deal_events", "field = 'deleted'")).toBe(0);
  });

  test("contacts merged at the tool count as one lead, also when they are merged again", async () => {
    await addSource();
    await sync({ companies: range(4, company), contacts: range(4, (n) => contact(n)) });
    // HubSpot gives the merged contact a new ID and lists the old ones.
    const once = { companies: range(4, company), contacts: [contact(1), contact(2), contact(9, { mergedFrom: ["p3", "p4"] })] };
    await sync(once, { now: later(1), twice: true });
    expect(await count("leads")).toBe(3);
    expect(await count("people")).toBe(3);
    await sync({ ...once, contacts: [contact(1), contact(10, { mergedFrom: ["p2", "p3", "p4", "p9"] })] }, { now: later(2) });
    expect((await db.select({ id: leads.externalId }).from(leads)).map((row) => row.id).sort()).toEqual(["p1", "p10"]);
  });

  test("a merge touches neither a contact that is still there nor another source", async () => {
    await addSource();
    await addSource("s2", { kind: "other_crm", route: "csv" }, { file: { id: "f", object: "contacts" } });
    await db.insert(leads).values({ id: "other", sourceId: "s2", externalId: "p3", createdOn: later(0) });
    await sync({ companies: range(9, company), contacts: [contact(1), contact(9, { mergedFrom: ["p1", "p3"] })] });
    expect((await db.select({ id: leads.externalId }).from(leads)).map((row) => row.id).sort()).toEqual(["p1", "p3", "p9"]);
  });

  test("an unused company goes", async () => {
    await addSource();
    await sync({ companies: range(3, company) });
    await sync({ companies: range(2, company) }, { now: later(1) });
    expect(await count("companies")).toBe(2);
  });

  test("too many at once is not believed: they stay, and the run says so", async () => {
    await addSource();
    await sync({ ...crm(60) });
    const ran = await sync({ ...crm(60), deals: range(47, (n) => deal(n)), contacts: [] }, { now: later(1) });
    expect(ran.status).toBe("partial");
    expect(await count("deals", "deleted_at IS NULL")).toBe(60);
    expect(await count("people")).toBe(60);
    const text = (await runOf(ran.runId)).errorPlain!;
    expect(text).toContain("60 of 60 contacts are no longer in HubSpot. That is a lot at once, so we kept them here.");
    expect(text).toContain("13 of 60 deals");
    // 12 of 60 is a fifth, which is still believed.
    await sync({ ...crm(60), deals: range(48, (n) => deal(n)) }, { now: later(2) });
    expect(await count("deals", "deleted_at IS NULL")).toBe(48);
  });

  test("nothing is removed when a record was left out, because it may be the missing one", async () => {
    await addSource();
    await sync(crm());
    await sync({ ...crm(24), skipped: { deals: [{ ref: "d25", why: "It has no stage." }] } }, { now: later(1) });
    expect(await count("deals", "deleted_at IS NOT NULL")).toBe(0);
    expect(await count("people")).toBe(24);
  });
});

test("on Monday the number of records is compared, and a gap over 1% opens an alert until it is gone", async () => {
  await addSource();
  const monday = (week: number) => new Date(Date.UTC(2027, 0, 18 + 7 * week, 9));
  const script = { ...crm(100), pageSize: 50 };
  await sync({ ...script, counts: { contacts: 500 } }); // a Tuesday
  expect(await db.select().from(alerts)).toEqual([]);
  await sync({ ...script, counts: { companies: 100, contacts: 101, deals: 99 } }, { now: monday(0) });
  // 100 of 101 is within 1%, and 99 against 100 is just over it.
  expect(await db.select().from(alerts)).toMatchObject([{ kind: "sync_gap", subject: "s1", closedAt: null }]);
  await sync({ ...script, counts: { contacts: 101 } }, { now: monday(1) });
  expect((await db.select().from(alerts))[0]!.closedAt).not.toBeNull();
  await sync({ ...script, counts: { contacts: 102 }, before: ({ action }) => { if (action === "count") throw new AppError("no_access"); } }, { now: monday(2) });
  expect((await runOf((await db.select().from(syncRuns).orderBy(asc(syncRuns.started))).at(-1)!.id)).status).toBe("ok");
  expect(await db.select().from(appErrors)).toMatchObject([{ code: "no_access", route: "job:sync_count" }]);
});

describe("one at a time", () => {
  test("a second start is refused while one runs, and the lock says who is busy", async () => {
    await addSource();
    const { env: using, started } = noted();
    expect(await Promise.all([1, 2, 3].map(() => startSync(using, db, "s1", TUESDAY)))).toEqual(expect.arrayContaining([true, false, false]));
    expect(started).toHaveLength(1);
    const busy = async (now: Date) => (await db.select({ id: sources.id }).from(sources).where(isBusy(db, "s1", now))).length > 0;
    expect([await busy(TUESDAY), await busy(later(0, 61))]).toEqual([true, false]);
  });

  test("what can't be synced is refused", async () => {
    await addSource("off", { status: "disconnected" });
    await addSource("smp", { route: "sample", kind: "sample" });
    await addSource("chat", { kind: "slack" });
    for (const id of ["off", "smp", "chat", "nobody"]) await expect(startSync(noted().env, db, id, TUESDAY)).rejects.toMatchObject({ code: "not_found" });
    expect(await count("sync_runs")).toBe(0);
  });

  test("a sync that can't be started says so and frees its lock", async () => {
    await addSource();
    const broken = { ...env, SYNC: { create: async () => { throw new Error("person1@company1.example"); } } } as unknown as Env;
    await expect(startSync(broken, db, "s1", TUESDAY)).rejects.toMatchObject({ code: "sync_not_started" });
    expect(await db.select().from(syncRuns)).toMatchObject([{ status: "failed", errorPlain: "The sync couldn't be started." }]);
    expect(await startSync(noted().env, db, "s1", TUESDAY)).toBe(true);
  });

  test("a page that was being read when the tool was disconnected or the choice changed is not saved", async () => {
    for (const [id, change] of [["a", () => db.update(jobs).set({ lockToken: "someone-else" }).run()], ["b", () => forgetPosition(db, "b").run()]] as const) {
      await addSource(id);
      const ran = await sync({ ...crm(), before: async ({ action, nth }) => { if (action === "companies.page" && nth === 2) await change(); } }, { id });
      expect([id, ran.status]).toEqual([id, id === "a" ? "stopped" : "partial"]);
      expect(await count("companies", `source_id = '${id}'`)).toBe(10);
    }
  });

  test("a sync stops at its next step when the tool is disconnected, and leaves it disconnected", async () => {
    await addSource();
    const ran = await sync({ ...crm(), before: async ({ action, nth }) => { if (action === "contacts.page" && nth === 1) await db.update(sources).set({ status: "disconnected", secretEncrypted: null }); } });
    expect(ran.status).toBe("stopped");
    expect(await sourceOf()).toMatchObject({ status: "disconnected", lastOkAt: null });
    expect((await runOf(ran.runId)).status).toBe("failed");
    expect(await db.select().from(alerts)).toEqual([]);
  });

  test("a run that died is marked, and one that is alive isn't", async () => {
    await addSource();
    await startSync(noted().env, db, "s1", TUESDAY);
    await handleDeadRuns(noted().env, db, later(0, 59));
    expect((await db.select().from(syncRuns))[0]!.status).toBe("running");
    await handleDeadRuns(noted().env, db, later(0, 61));
    expect(await db.select().from(syncRuns)).toMatchObject([{ status: "failed", errorPlain: "The sync stopped partway. The next one goes on from the same place." }]);
  });
});

test("the page can show the newest run with its progress", async () => {
  await addSource();
  await addSource("never");
  await sync(crm(), { now: later(-1) });
  await syncUntil(12, crm());
  const view = (await latestSyncs(db, ["s1", "never"])).get("s1")!;
  syncView.parse(view);
  expect(view).toMatchObject({ status: "running", rowsIn: 25, finished: null, missing: null, progress: [{ object: "pipelines", done: true }, { object: "owners", done: true }, { object: "companies", label: "Companies", done: true }, { object: "contacts", done: false }, { object: "deals", done: false }, { object: "forms", done: false }] });
  await sync(crm(), { now: later(1) });
  expect((await latestSyncs(db, ["s1"])).get("s1")!.progress.every((one) => one.done)).toBe(true);
  expect((await latestSyncs(db, ["never"])).size + (await latestSyncs(db, [])).size).toBe(0);
});

test("the real Workflow carries a sync out and ends with a reason in plain words", async () => {
  await addSource("s1", { route: "csv" }, {});
  await using workflow = await introspectWorkflow(env.SYNC);
  await workflow.modifyAll(async (m) => { await m.disableRetryDelays(); });
  await startSync(env, db, "s1");
  const [instance] = await workflow.get();
  await instance!.waitForStatus("complete");
  expect(await db.select().from(syncRuns)).toMatchObject([{ status: "failed", errorPlain: "There is no uploaded file to read. Open Connections and upload one." }]);
  expect(await db.select().from(jobs)).toMatchObject([{ name: "sync:s1", lockToken: null, lastErrorCode: "sync_no_file" }]);
});
