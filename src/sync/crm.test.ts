// Owners, pipelines, stages, forms and activity from a CRM.
import { env } from "cloudflare:workers";
import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { ACTIVITY_KINDS, MissingRight, TryAgain, type DealChange } from "../connectors/types.ts";
import { emailFingerprint } from "../core/crypto.ts";
import { AppError } from "../core/errors.ts";
import { getWorkspace } from "../core/settings.ts";
import { activities, appErrors, companies, dealEvents, deals, forms, owners, people, pipelines, stages, syncCursors, syncRuns } from "../db/schema.ts";
import { dealTotals } from "../metrics/deals.ts";
import { addWorkspace, db } from "../ops/test-helpers.ts";
import { addPrints, recordPrint } from "../your-data/forgotten.ts";
import { activity, company, contact, deal, fakeConnector, owner, pipeline, type Script } from "./fake-connector.ts";
import { latestSyncs, syncActivity } from "./index.ts";
import { addSource, count, later, measured, noted, range, runOf, sourceOf, sync, TUESDAY } from "./test-kit.ts";
import { runSync } from "./run.ts";

beforeEach(async () => { await addWorkspace(); });

const NAMES = ["Discovery", "Demo", "Closed won", "Closed lost"];
const moved = (value: string, ref: string, happenedAt: string): DealChange => ({ field: "stage", value, ref, happenedAt });
/** One deal in the first pipeline, two stages far, owned by the second owner. */
const crm = (values: Partial<Script> = {}): Script => ({
  pipelines: [pipeline(1, NAMES), pipeline(2, ["Demo", "Paperwork", "Closed won", "Closed lost"])], owners: [owner(1), owner(2)], companies: [company(1), company(2)], contacts: [contact(1), contact(2)],
  deals: [deal(1, {
    ownerRef: null, ownerExternalId: "o2", stageExternalId: "pl1s2", pipelineExternalId: "pl1",
    history: [moved("Discovery", "pl1s1", "2027-01-04T15:00:00.000Z"), { field: "owner", value: null, ref: "o1", happenedAt: "2027-01-04T15:00:00.000Z" }, moved("Demo", "pl1s2", "2027-01-06T15:00:00.000Z"), { field: "owner", value: null, ref: "o2", happenedAt: "2027-01-07T15:00:00.000Z" }],
  })],
  forms: [{ externalId: "f1", name: "Book a demo", kind: "hubspot", isActive: true }], ...values,
});
const history = async (field: "stage" | "owner") => (await db.select().from(dealEvents).where(eq(dealEvents.field, field)).orderBy(asc(dealEvents.happenedAt))).map((one) => [one.oldValue, one.newValue]);
const theDeal = async () => (await db.select({ stage: deals.stage, owner: deals.ownerRef, stageRef: stages.externalId, pipelineRef: pipelines.externalId, ownerId: owners.externalId }).from(deals)
  .leftJoin(stages, eq(stages.id, deals.stageId)).leftJoin(pipelines, eq(pipelines.id, deals.pipelineId)).leftJoin(owners, eq(owners.id, deals.ownerId)))[0]!;

test("a sync brings pipelines, stages, owners and forms, and links the deal to them", async () => {
  await addSource();
  const tool = fakeConnector(crm());
  // Every step twice, as if Cloudflare repeated each one.
  expect(await runOf((await sync(tool, { twice: true })).runId)).toMatchObject({ status: "ok", rowsIn: 10, errorPlain: null });
  expect([...new Set(tool.reads.map(({ action }) => action))]).toEqual(["pipelines", "owners", "companies", "contacts", "deals", "forms"].flatMap((object) => [`${object}.page`]));
  expect((await db.select().from(stages).orderBy(stages.externalId)).slice(0, 4).map((one) => [one.name, one.position, one.isOpen, one.isWon, one.isActive])).toEqual([["Discovery", 0, true, false, true], ["Demo", 1, true, false, true], ["Closed won", 2, false, true, true], ["Closed lost", 3, false, false, true]]);
  expect(await db.select().from(owners).orderBy(owners.externalId)).toMatchObject([{ name: "Owner 1", isActive: true, emailHash: await emailFingerprint(env.ENCRYPTION_SECRET, "owner1@harborlane.example") }, { name: "Owner 2" }]);
  expect(await db.select().from(forms)).toMatchObject([{ name: "Book a demo", kind: "hubspot", isActive: true }]);
  expect(await theDeal()).toEqual({ stage: "Demo", owner: "Owner 2", stageRef: "pl1s2", pipelineRef: "pl1", ownerId: "o2" });
  expect(await history("owner")).toEqual([[null, "Owner 1"], ["Owner 1", "Owner 2"]]);
  expect(await sourceOf()).toMatchObject({ missingRights: null, lastOkAt: TUESDAY });
});

describe("a new name for a stage", () => {
  const names = ["Discovery", "Product tour", "Closed won", "Closed lost"];
  const renamed = () => {
    const before = crm();
    return crm({ pipelines: [pipeline(1, names), before.pipelines![1]!], deals: before.deals!.map((one) => ({ ...one, stage: "Product tour", history: one.history!.map((change) => (change.ref === "pl1s2" ? { ...change, value: "Product tour" } : change)) })) });
  };
  const events = () => db.select({ id: dealEvents.id, externalId: dealEvents.externalId, at: dealEvents.happenedAt }).from(dealEvents).orderBy(dealEvents.externalId);

  test("is the same stage: no new change, the same rows, and the new name in the whole history", async () => {
    await addSource();
    await sync(crm());
    const before = await events();
    await sync(renamed(), { now: later(1) });
    expect(await events()).toEqual(before);
    expect(await history("stage")).toEqual([[null, "Discovery"], ["Discovery", "Product tour"]]);
    expect(await theDeal()).toMatchObject({ stage: "Product tour", stageRef: "pl1s2" });
    expect(await count("stages")).toBe(8);
  });

  test("is there at once in deals that this sync didn't get to, and only in that pipeline", async () => {
    await addSource();
    const both = crm();
    both.deals = [both.deals![0]!, deal(2, { stageExternalId: "pl2s1", pipelineExternalId: "pl2", history: [moved("Demo", "pl2s1", "2027-01-05T15:00:00.000Z")] })];
    await sync(both);
    await sync({ ...renamed(), before: ({ action }) => { if (action === "deals.page") throw new AppError("tool_bad_answer"); } }, { now: later(1) });
    expect((await db.select().from(deals).orderBy(deals.externalId)).map(({ stage }) => stage)).toEqual(["Product tour", "Demo"]);
    expect((await history("stage")).map(([, after]) => after)).toEqual(["Discovery", "Demo", "Product tour"]);
  });

  test("works when two stages swap their names", async () => {
    await addSource();
    await sync(crm());
    await sync({ ...crm({ pipelines: [pipeline(1, ["Demo", "Discovery", "Closed won", "Closed lost"])] }), before: ({ action }) => { if (action === "deals.page") throw new AppError("tool_bad_answer"); } }, { now: later(1) });
    expect(await history("stage")).toEqual([[null, "Demo"], ["Demo", "Discovery"]]);
    expect(await theDeal()).toMatchObject({ stage: "Discovery" });
  });

  test("changes no number", async () => {
    await addSource();
    const day = 86_400_000, end = later(2).getTime();
    const totals = async () => dealTotals({ db, workspace: await getWorkspace(db) }, "s1", [{ from: end - 28 * day, to: end }], [end], [{ from: end - 28 * day, to: end }]);
    const won = crm({ deals: [...crm().deals!, deal(3, { stageExternalId: "pl1s3", pipelineExternalId: "pl1", stage: "Closed won", isOpen: false, isWon: true, closedAt: "2027-01-08T15:00:00.000Z", history: [moved("Demo", "pl1s2", "2027-01-04T15:00:00.000Z"), moved("Closed won", "pl1s3", "2027-01-08T15:00:00.000Z")] })] });
    await sync(won);
    const before = await totals();
    expect(before.closed).toEqual([{ won: 1, lost: 0 }]);
    await sync({ ...won, pipelines: [pipeline(1, NAMES).stages.map((stage) => ({ ...stage, name: `${stage.name} now` }))].map((of) => ({ ...pipeline(1, []), stages: of })) }, { now: later(1) });
    expect(await totals()).toEqual(before);
  });
});

test("a deal that moves to another pipeline keeps its history", async () => {
  await addSource();
  await sync(crm());
  const [one] = crm().deals!;
  const after = { ...one!, stage: "Paperwork", stageExternalId: "pl2s2", pipelineExternalId: "pl2", history: [...one!.history!, moved("Paperwork", "pl2s2", "2027-01-12T15:00:00.000Z")] };
  await sync(crm({ deals: [after] }), { now: later(1) });
  expect(await history("stage")).toEqual([[null, "Discovery"], ["Discovery", "Demo"], ["Demo", "Paperwork"]]);
  expect(await theDeal()).toMatchObject({ stage: "Paperwork", stageRef: "pl2s2", pipelineRef: "pl2" });
  // The first pipeline is deleted later. Its stages are out of use, and the history still says their names.
  await sync(crm({ pipelines: [crm().pipelines![1]!], deals: [after] }), { now: later(2) });
  expect((await db.select().from(pipelines).orderBy(pipelines.externalId)).map(({ isActive }) => isActive)).toEqual([false, true]);
  expect(await count("stages", "is_active = 0")).toBe(4);
  expect(await history("stage")).toEqual([[null, "Discovery"], ["Discovery", "Demo"], ["Demo", "Paperwork"]]);
});

test("a stage means what its own pipeline says, also when another one uses the same name", async () => {
  await addSource();
  const [sales, partners] = [pipeline(1, ["Demo", "Handover"]), pipeline(2, ["Demo", "Handover"])];
  partners!.stages[1] = { ...partners!.stages[1]!, isOpen: false, isWon: true };
  const at = (n: number, pl: number, more: object) => deal(n, { stage: "Demo", stageExternalId: `pl${pl}s1`, pipelineExternalId: `pl${pl}`, history: [moved("Demo", `pl${pl}s1`, "2027-01-04T15:00:00.000Z"), moved("Handover", `pl${pl}s2`, "2027-01-08T15:00:00.000Z"), moved("Demo", `pl${pl}s1`, "2027-01-09T15:00:00.000Z")], ...more });
  await sync(crm({ pipelines: [sales!, partners!], companies: range(3, company), deals: [at(1, 1, {}), at(2, 1, {}), at(3, 2, {})] }));
  const span = { from: Date.parse("2027-01-08T00:00:00Z"), to: Date.parse("2027-01-09T00:00:00Z") };
  expect((await dealTotals({ db, workspace: await getWorkspace(db) }, "s1", [span], [span.to], [span])).closed).toEqual([{ won: 1, lost: 0 }]);
});

test("a move to a stage with the same name in another pipeline is no change of stage", async () => {
  await addSource();
  await sync(crm());
  const [one] = crm().deals!;
  await sync(crm({ deals: [{ ...one!, stageExternalId: "pl2s1", pipelineExternalId: "pl2", history: [...one!.history!, moved("Demo", "pl2s1", "2027-01-12T15:00:00.000Z")] }] }), { now: later(1) });
  expect(await history("stage")).toEqual([[null, "Discovery"], ["Discovery", "Demo"]]);
  expect(await theDeal()).toMatchObject({ stage: "Demo", pipelineRef: "pl2" });
});

test("a stage or an owner that is gone keeps its name, out of use", async () => {
  await addSource();
  await sync(crm());
  const less = pipeline(1, NAMES);
  await sync(crm({ pipelines: [{ ...less, stages: less.stages.slice(1) }, crm().pipelines![1]!], owners: [owner(1)], forms: [], deals: [{ ...crm().deals![0]!, history: crm().deals![0]!.history!.map((one) => (one.ref === "pl1s1" ? { ...one, value: "pl1s1" } : one)) }] }), { now: later(1) });
  expect(await db.select().from(stages).where(eq(stages.externalId, "pl1s1"))).toMatchObject([{ name: "Discovery", isActive: false }]);
  expect(await db.select().from(owners).where(eq(owners.externalId, "o2"))).toMatchObject([{ name: "Owner 2", isActive: false }]);
  expect(await db.select().from(forms)).toMatchObject([{ isActive: false }]);
  expect(await history("stage")).toEqual([[null, "Discovery"], ["Discovery", "Demo"]]);
  expect(await theDeal()).toMatchObject({ owner: "Owner 2" });
  // Back again.
  await sync(crm(), { now: later(2) });
  expect(await count("stages", "is_active = 0") + await count("owners", "is_active = 0") + await count("forms", "is_active = 0")).toBe(0);
});

describe("a key with fewer rights", () => {
  const closed = (...objects: string[]): Script["before"] => ({ action }) => { if (objects.includes(action.slice(0, -".page".length))) throw new MissingRight(); };

  test("still brings companies, contacts and deals, ends well, and notes what is missing", async () => {
    await addSource("s1", { activityKinds: ["email", "call"] });
    const script = crm({ activity: [activity(1), activity(2, { externalId: "call:2", kind: "call" })] });
    const ran = await sync({ ...script, before: closed("owners", "forms", "activity_email") });
    expect(ran.status).toBe("ok");
    expect(await runOf(ran.runId)).toMatchObject({ status: "ok", errorPlain: null });
    expect(await sourceOf()).toMatchObject({ status: "connected", lastOkAt: TUESDAY, missingRights: ["owners", "forms", "activity_email"] });
    expect([await count("companies"), await count("people"), await count("deals"), await count("activities"), await count("app_errors")]).toEqual([2, 2, 1, 1, 0]);
    // No name, so no owner is shown and no change of owner is made up.
    expect(await theDeal()).toMatchObject({ owner: null, stage: "Demo" });
    expect(await history("owner")).toEqual([]);
    const { progress } = (await latestSyncs(db, ["s1"])).get("s1")!;
    expect(progress.map(({ object, done }) => [object, done])).toEqual(["pipelines", "companies", "contacts", "deals", "activity_call"].map((object) => [object, true]));
    // The key gets the rights: the next sync fills everything in.
    await sync(script, { now: later(1) });
    expect((await sourceOf()).missingRights).toBeNull();
    expect(await theDeal()).toMatchObject({ owner: "Owner 2" });
    expect(await count("activities")).toBe(2);
  });

  test("a right that was taken away removes nothing", async () => {
    await addSource("s1", { activityKinds: ["email"] });
    const script = crm({ activity: [activity(1)] });
    await sync(script);
    await sync({ ...script, before: closed("owners", "forms", "activity_email") }, { now: later(6) });
    expect([await count("owners", "is_active = 1"), await count("forms", "is_active = 1"), await count("activities")]).toEqual([2, 1, 1]);
  });

  test("no right to see deals is still a failure", async () => {
    await addSource();
    const ran = await sync({ ...crm(), before: ({ action }) => { if (action === "deals.page" || action === "pipelines.page") throw new AppError("hubspot_needs_deals"); } });
    expect(ran.status).toBe("partial");
    expect((await sourceOf()).lastOkAt).toBeNull();
  });
});

describe("activity", () => {
  const KINDS = [...ACTIVITY_KINDS];
  const byDay = async (script: Script | ReturnType<typeof fakeConnector>, now: Date) => {
    const starter = noted();
    await syncActivity(starter.env, db, now);
    const open = "open" in script ? script.open : fakeConnector(script).open;
    return { started: starter.started, result: starter.started[0] && await runSync(env as Env, starter.started[0], { run: async (_name, work) => JSON.parse(JSON.stringify(await work())), sleep: async () => {} }, open, () => now) };
  };

  test("is read only when an owner picked it", async () => {
    await addSource();
    const tool = fakeConnector(crm({ activity: range(5, (n) => activity(n)) }));
    await sync(tool);
    expect(tool.reads.filter(({ action }) => action.startsWith("activity"))).toEqual([]);
    expect((await byDay(tool, later(0, 60))).started).toEqual([]);
  });

  test("is linked to its owner, company, deal and first contact", async () => {
    await addSource("s1", { activityKinds: KINDS });
    await sync(crm({ activity: [activity(1, { contactExternalIds: ["p2", "p1"] }), activity(9, { externalId: "note:9", kind: "note", direction: null, subject: null, companyExternalId: "unknown", dealExternalId: null, contactExternalIds: [], ownerExternalId: null })] }), { twice: true });
    const [first, second] = await db.select({ row: activities, owner: owners.externalId, company: companies.externalId, deal: deals.externalId, person: people.externalId }).from(activities)
      .leftJoin(owners, eq(owners.id, activities.ownerId)).leftJoin(companies, eq(companies.id, activities.companyId)).leftJoin(deals, eq(deals.id, activities.dealId)).leftJoin(people, eq(people.id, activities.personId)).orderBy(activities.externalId);
    expect(first).toMatchObject({ row: { kind: "email", direction: "out", subject: "Subject 1", happenedAt: new Date("2027-01-11T16:00:00Z") }, owner: "o1", company: "c1", deal: "d1", person: "p2" });
    expect(second).toMatchObject({ row: { kind: "note", subject: null }, owner: null, company: null, deal: null, person: null });
  });

  test("what is picked while a sync runs comes in right after it, and nothing starts without a change", async () => {
    await addSource();
    const { env: using, started } = noted();
    const script = crm({ activity: [activity(1), activity(2, { externalId: "call:2", kind: "call" })] });
    /** An owner saves other ticks while the deals are read. */
    const during = (kinds: string): Script => ({ ...script, before: async ({ action }) => { if (action === "deals.page") await env.DB.prepare("UPDATE sources SET activity_kinds = ?1").bind(kinds).run(); } });
    const next = (now: Date) => runSync(using, started.at(-1)!, { run: async (_name, work) => work(), sleep: async () => {} }, fakeConnector(script).open, () => now);
    await sync(script, { using });
    expect(started).toEqual([]);
    await sync(during('["call"]'), { using, now: later(1), twice: true });
    expect(started).toMatchObject([{ sourceId: "s1", work: "sync", only: "activity" }]);
    expect(await count("activities")).toBe(0);
    await next(later(1));
    expect(await count("activities", "kind = 'call'")).toBe(1);
    // It read what was picked, so it starts no other one.
    expect(started).toHaveLength(1);
    // A tick that was taken away while it ran deletes at once too.
    await sync(during("[]"), { using, now: later(2) });
    expect(started).toHaveLength(2);
    await next(later(2));
    expect([await count("activities"), started.length]).toEqual([0, 2]);
  });

  test("the same problem with several kinds is told once", async () => {
    await addSource("s1", { activityKinds: ["call", "meeting", "task"] });
    const ran = await sync({ ...crm(), before: ({ action }) => { if (action.startsWith("activity_")) throw new AppError("tool_refused"); } });
    const text = (await runOf(ran.runId)).errorPlain!;
    expect(text.split("\n")).toHaveLength(1);
    expect(text).toMatch(/^Calls in your CRM, Meetings in your CRM, and Tasks in your CRM: nothing came in\. /);
  });

  test("goes back 26 weeks once, then brings only what changed, and looks for deleted ones on Mondays", async () => {
    await addSource("s1", { activityKinds: ["email"] });
    const at = "2027-01-04T10:00:00.000Z";
    const script = crm({ activity: [activity(1, { happenedAt: "2025-01-01T00:00:00.000Z" }), ...range(12, (n) => activity(n, { changedAt: at }), 2)] });
    const tool = fakeConnector(script);
    const asked = () => tool.reads.filter(({ action }) => action === "activity_email.page").at(-1);
    await sync(tool);
    expect(asked()).toMatchObject({ from: "2026-07-13", since: null });
    expect(await count("activities")).toBe(12);
    // Two are deleted. A read of what is new can't know, so nothing goes yet.
    script.activity = script.activity!.slice(0, -2);
    await sync(tool, { now: later(1) });
    expect(asked()).toMatchObject({ since: new Date(TUESDAY.getTime() - 26 * 3_600_000).toISOString() });
    expect(await count("activities")).toBe(12);
    script.activity.push(activity(20, { changedAt: later(1, 100).toISOString() }));
    const { result } = await byDay(tool, later(1, 180));
    expect(result).toEqual({ status: "ok" });
    expect(asked()).toMatchObject({ since: new Date(later(1).getTime() - 3_600_000).toISOString() });
    expect(await count("activities")).toBe(13);
    // Tuesday and six days: the next Monday.
    await sync(tool, { now: later(6) });
    expect(asked()).toMatchObject({ since: null });
    expect(await count("activities")).toBe(11);
  });

  test("during the day it leaves the nightly sync's row, status and date alone", async () => {
    await addSource("s1", { activityKinds: ["email", "call"] });
    const script = crm({ activity: [activity(1)] });
    await sync({ ...script, before: ({ action }) => { if (action === "owners.page") throw new MissingRight(); } });
    const tool = fakeConnector(script);
    const { started } = await byDay(tool, later(0, 200));
    expect(started).toMatchObject([{ only: "activity", work: "sync" }]);
    // New contacts come along. Companies, deals and the other contacts wait for the night.
    expect(tool.reads.map(({ action }) => action)).toEqual(["contacts.page", "activity_email.page", "activity_call.page"]);
    expect(await count("sync_runs")).toBe(1);
    expect(await sourceOf()).toMatchObject({ lastOkAt: TUESDAY, missingRights: ["owners"] });
    // It fails all day long. The nights decide whether the tool needs attention.
    for (let n = 1; n < 5; n++) await byDay({ before: () => { throw new AppError("tool_bad_answer"); } }, later(n, 200));
    expect((await sourceOf()).status).toBe("connected");
    expect(await db.select().from(syncRuns)).toMatchObject([{ status: "ok" }]);
    // A refused key is refused at any time.
    await byDay({ status: { state: "broken", code: "hubspot_key_wrong" }, before: () => { throw new AppError("hubspot_key_wrong"); } }, later(6, 200));
    expect((await sourceOf()).status).toBe("needs_attention");
  });

  test("new contacts come in by day, ahead of the email that answers them, and nothing else is touched", async () => {
    await addSource("s1", { activityKinds: ["email"] });
    const script = { ...crm({ contacts: range(3, (n) => contact(n)), activity: [activity(1)] }), pageSize: 2 };
    await sync(script);
    const cursor = async () => (await db.select().from(syncCursors)).find((one) => one.object === "contacts");
    const before = [await cursor(), await count("people"), await count("leads")];
    expect(before.slice(1)).toEqual([3, 3]);
    // Three are new, one of them asked to be forgotten, and an old one is gone at the tool.
    script.contacts = [contact(2), contact(3), ...range(3, (n) => contact(n, { companyExternalId: null, createdAt: later(0, 100).toISOString() }), 11)];
    await env.DB.batch(addPrints(env.DB, [await recordPrint(env.ENCRYPTION_SECRET, "hubspot", "contacts", "p13")]));
    script.activity!.push(activity(11, { companyExternalId: null, dealExternalId: null, contactExternalIds: ["p11"], happenedAt: later(0, 120).toISOString(), changedAt: later(0, 120).toISOString() }));
    const tool = fakeConnector(script);
    for (let n = 0; n < 2; n++) expect((await byDay(tool, later(0, 200 + n))).result).toEqual({ status: "ok" });
    expect(tool.reads.slice(0, 2)).toMatchObject([{ action: "contacts.page", position: null, createdSince: new Date(TUESDAY.getTime() - 3_600_000).toISOString() }, { action: "contacts.page", position: "2" }]);
    expect((await db.select().from(people)).map((one) => one.externalId).sort()).toEqual(["p1", "p11", "p12", "p2", "p3"]);
    expect(await count("leads")).toBe(5);
    const [answer] = await db.select({ person: people.externalId }).from(activities).innerJoin(people, eq(people.id, activities.personId)).where(eq(activities.externalId, "email:11"));
    expect(answer).toEqual({ person: "p11" });
    expect(await cursor()).toEqual(before[0]);
    // The night reads all of them, and takes away who is gone.
    await sync(script, { now: later(1) });
    expect((await db.select().from(people)).map((one) => one.externalId).sort()).toEqual(["p11", "p12", "p2", "p3"]);
  });

  test("activity still comes in by day when the new contacts can't be read, and before the first night none are asked for", async () => {
    await addSource("s1", { activityKinds: ["email"] });
    const first = fakeConnector(crm({ activity: [activity(1)] }));
    await byDay(first, later(0, 10));
    expect(first.reads.map(({ action }) => action)).toEqual(["activity_email.page"]);
    await sync(crm({ activity: [activity(1)] }), { now: later(0, 20) });
    for (const error of [new TryAgain("tool_slow_down", 5), new AppError("tool_bad_answer")]) {
      const { result } = await byDay({ ...crm({ activity: [activity(1), activity(2, { changedAt: later(0, 190).toISOString() })] }), before: ({ action }) => { if (action === "contacts.page") throw error; } }, later(0, 200));
      expect(result).toEqual({ status: "ok" });
    }
    expect(await count("activities")).toBe(2);
    expect((await db.select().from(appErrors)).map(({ code }) => code).sort()).toEqual(["tool_bad_answer", "tool_slow_down"]);
  });

  test("goes when the owner takes a kind away, and comes back whole when it is picked again", async () => {
    await addSource("s1", { activityKinds: ["email", "call"] });
    const script = crm({ activity: [...range(700, (n) => activity(n)), activity(1, { externalId: "call:1", kind: "call" })] });
    await sync(script);
    expect(await count("activities")).toBe(701);
    await env.DB.prepare("UPDATE sources SET activity_kinds = '[\"call\"]'").run();
    await sync(script, { now: later(1) });
    expect([await count("activities"), await count("activities", "kind = 'call'")]).toEqual([1, 1]);
    expect((await db.select().from(syncCursors)).map(({ object }) => object).filter((object) => object.startsWith("activity_email"))).toEqual([]);
    await env.DB.prepare("UPDATE sources SET activity_kinds = '[\"call\",\"email\"]'").run();
    const tool = fakeConnector(script);
    await sync(tool, { now: later(2) });
    expect(tool.reads.find(({ action }) => action === "activity_email.page")).toMatchObject({ since: null });
    expect(await count("activities")).toBe(701);
  });

  test("a slow answer is waited out, and a long first load goes on from the same place", async () => {
    await addSource("s1", { activityKinds: ["email"] });
    const ran = await sync(crm({ pageSize: 50, activity: range(120, (n) => activity(n)), before: ({ action, nth }) => { if (action === "activity_email.page" && nth === 2) throw new TryAgain("tool_slow_down", 20); } }));
    expect(ran).toMatchObject({ status: "ok", slept: [20] });
    expect(await count("activities")).toBe(120);
  });

  test("a full page stays within D1's limits", async () => {
    await addSource("s1", { activityKinds: ["email"] });
    const { using, most, queries } = measured();
    await sync(crm({ pageSize: 200, activity: range(1000, (n) => activity(n, { subject: "x".repeat(500), contactExternalIds: range(10, (i) => `p${i}`) })) }), { using });
    expect(await count("activities")).toBe(1000);
    expect(most.bound).toBeLessThanOrEqual(100);
    expect(most.valueBytes).toBeLessThan(2_000_000);
    expect(queries()).toBeLessThan(250);
  });

  test("of someone who asked to be forgotten stays out", async () => {
    await addSource("s1", { activityKinds: ["email"] });
    await env.DB.batch(addPrints(env.DB, [await recordPrint(env.ENCRYPTION_SECRET, "hubspot", "contacts", "p1")]));
    await sync(crm({ activity: [activity(1), activity(2, { contactExternalIds: ["p1", "p2"], subject: "Lunch with Person 1" }), activity(3, { contactExternalIds: [] })] }));
    expect((await db.select().from(activities).orderBy(activities.externalId)).map(({ externalId, subject }) => [externalId, subject])).toEqual([["email:2", "Name removed"], ["email:3", "Subject 3"]]);
  });
});
