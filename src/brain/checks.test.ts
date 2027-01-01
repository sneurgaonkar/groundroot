import { env } from "cloudflare:workers";
import { beforeEach, expect, test } from "vitest";
import { loadSample } from "../../sample/load.ts";
import { dailyMetrics, deals, leads, pipelines, sources, stages, type Json } from "../db/schema.ts";
import { runDueJobs } from "../ops/scheduler.ts";
import { checkBrain } from "./checks.ts";
import { readDecisions } from "./decisions.ts";
import { all, approved, call, db, seedPeople } from "./test-helpers.ts";

const ZONE = { timeZone: "America/New_York" };
const NOW = new Date("2027-03-01T10:30:00Z");
beforeEach(seedPeople);
const run = async () => { await checkBrain(db, ZONE, NOW); return (await readDecisions(db)).reverse(); };
const source = (id: string, more: Partial<typeof sources.$inferInsert> = {}) => db.insert(sources).values({ id, kind: "hubspot", route: "direct", label: id, status: "connected", allowedActions: [], ...more });
const deal = (id: string, sourceId: string, stage: string, isWon: boolean) => db.insert(deals).values({ id, sourceId, externalId: id, name: "Deal", stage, createdOn: new Date("2026-01-01"), isOpen: false, isWon });

test("the untouched sample raises no question", async () => {
  await loadSample(env, ZONE, NOW);
  expect(await run()).toEqual([]);
});

test("a fact past its review date is asked about once per date, and still stands", async () => {
  await approved("tone.old", "We are formal.", { reviewBy: "2027-02-28" });
  await approved("tone.today", "We are kind.", { reviewBy: "2027-03-01" });
  const [first, ...more] = await run();
  expect(more).toEqual([]);
  expect(first).toMatchObject({ kind: "review", facts: ["tone.old"], question: 'Is this still right? "We are formal."', a: { then: expect.stringContaining("next review in 6 months") }, b: { then: expect.stringContaining("retired") } });
  expect(first!.evidence).toContainEqual({ label: "Its review was due", text: "Feb 28, 2027" });
  expect(await run()).toHaveLength(1);
  await call("answerDecision", { id: first!.id, body: { answer: "a", reason: null } });
  expect(await run()).toEqual([]);
  expect((await all("select status, review_by > '2027-06-01' as later from facts where key = 'tone.old'"))).toEqual([{ status: "approved", later: 1 }]);
});

test.each<[string, [string, string, Json], [string, string, Json], boolean]>([
  ["one competitor, two contract lengths", ["competitor.a", "A.", { name: "Brindlecrew", years: 3 }], ["competitor.b", "B.", { name: "brindlecrew ", years: 1 }], true],
  ["two competitors", ["competitor.a", "A.", { name: "Brindlecrew", years: 3 }], ["competitor.b", "B.", { name: "Ovelshift", years: 1 }], false],
  ["the same name with different details", ["competitor.a", "A.", { name: "Brindlecrew", years: 3 }], ["competitor.b", "B.", { name: "Brindlecrew", users: 1 }], false],
  ["the same sentence with another price", ["price.a", "The Standard plan is $9 a month.", null], ["price.b", "The standard plan is $1,200.50  a month.", null], true],
  ["the same sentence with the same price", ["price.a", "It is $9.", null], ["price.b", "It is $9.", null], false],
  ["different sentences", ["price.a", "Standard is $9.", null], ["price.b", "Group is $12.", null], false],
  ["the same sentence in another type", ["price.a", "It is $9.", null], ["proof.b", "It is $12.", null], false],
  ["one target for two quarters", ["target.leads_2027_01_01_to_2027_03_31", "We want 140 in Q1.", { in_all: 140, from: "2027-01-01", to: "2027-03-31" }], ["target.leads_2027_04_01_to_2027_06_30", "We want 160 in Q2.", { in_all: 160, from: "2027-04-01", to: "2027-06-30" }], false],
  ["two targets for the same time", ["target.leads", "We want 45 a month.", { per_month: 45 }], ["target.new_people", "We want 50 a month.", { per_month: 50 }], true],
  ["one stage for won and lost", ["definition.won", "W", { crm_field: "deal_stage", equals: "Closed" }], ["definition.lost", "L", { crm_field: "deal_stage", equals: "closed" }], true],
])("contradictions: %s", async (_, a, b, expected) => {
  for (const [key, statement, valueJson] of [a, b]) await approved(key, statement, { valueJson });
  const found = await run();
  expect(found.map((item) => item.kind)).toEqual(expected ? ["contradiction"] : []);
  if (!expected) return;
  const [left] = found;
  await call("answerDecision", { id: left!.id, body: { answer: "a", reason: null } });
  expect(await all("select statement from facts where status = 'approved'")).toEqual([{ statement: left!.a.label }]);
});

test("a CRM that closes deals in another stage questions the definition", async () => {
  await approved("definition.won", "Won is won.", { valueJson: { crm_field: "deal_stage", equals: "Closed won" } });
  await db.batch([source("crm"), source("old", { status: "disconnected" }), deal("1", "crm", "Closed Won", true), deal("2", "crm", "Demo", false), deal("3", "old", "Signed", true)]);
  expect(await run()).toEqual([]);
  await deal("4", "crm", "Signed", true);
  const [found] = await run();
  expect(found).toMatchObject({ kind: "data", facts: ["definition.won"], evidence: [{ label: "The fact" }, { label: "Signed", text: "1 won deal" }] });
});

test("a closing stage with a new name asks nothing, unless its pipeline has another one", async () => {
  await approved("definition.won", "Won is won.", { valueJson: { crm_field: "deal_stage", equals: "Closed won" } });
  await source("crm");
  await db.insert(pipelines).values({ id: "pl", sourceId: "crm", externalId: "1", name: "Sales", position: 0 });
  const stage = (id: string, name: string) => db.insert(stages).values({ id, sourceId: "crm", externalId: id, pipelineId: "pl", name, position: 0, isOpen: false, isWon: true });
  await stage("st1", "Signed");
  await deal("1", "crm", "Signed", true);
  await db.update(deals).set({ pipelineId: "pl", stageId: "st1" });
  expect(await run()).toEqual([]);
  await stage("st2", "Closed won");
  expect(await run()).toMatchObject([{ kind: "data", facts: ["definition.won"] }]);
});

test("two connected tools more than 10% apart are asked about, on days both have", async () => {
  await db.batch([source("ga", { label: "Analytics" }), source("csv", { label: "Upload", route: "csv" }), source("smp_source", { route: "sample" })]);
  const put = (sourceId: string, day: string, value: number, isFinal = true) => db.insert(dailyMetrics).values({ id: `${sourceId}${day}`, sourceId, externalId: day, day, source: "google_ads", metric: "ad_spend", dimensionsJson: {}, value, isFinal });
  await db.batch([put("ga", "2027-02-20", 100), put("csv", "2027-02-20", 90), put("ga", "2027-02-10", 5000), put("smp_source", "2027-02-20", 1), put("ga", "2027-02-21", 1, false), put("csv", "2027-02-21", 9999)]);
  expect(await run()).toEqual([]); // Exactly 10%.
  await env.DB.prepare("update daily_metrics set value = 89 where source_id = 'csv' and day = '2027-02-20'").run();
  expect(await run()).toMatchObject([{ kind: "counts", facts: [], question: expect.stringContaining("11% apart"), a: { label: "Upload", then: "Your answer is saved. No fact or number changes." }, b: { label: "Analytics" } }]);
});

test("imported contacts and old ones don't count against a tool", async () => {
  await db.batch([source("one"), source("two")]);
  const lead = (id: string, sourceId: string, createdOn: string, createdByImport = false) => db.insert(leads).values({ id, sourceId, externalId: id, createdOn: new Date(createdOn), createdByImport });
  await db.batch([lead("1", "one", "2027-02-20"), lead("2", "two", "2027-02-20"), lead("3", "two", "2026-02-20"), lead("4", "two", "2027-02-20", true), lead("5", "two", "2027-03-01T09:00:00Z")]);
  expect(await run()).toEqual([]);
  await lead("6", "two", "2027-02-21");
  expect(await run()).toMatchObject([{ question: expect.stringContaining("new contacts, and they are 50% apart") }]);
});

test("it runs by itself after the night's syncs", async () => {
  await env.DB.prepare("update workspace set created_at = 0").run();
  await approved("tone.old", "We are formal.", { reviewBy: "2027-02-01" });
  await runDueJobs(env, NOW);
  expect(await all("select last_ok_at is not null as ok from jobs where name = 'check_facts'")).toEqual([{ ok: 1 }]);
  expect(await readDecisions(db)).toHaveLength(1);
});
