// The kept history must give the same answers as the live one, and must never
// be used once anything it was made from has changed.
import { env } from "cloudflare:workers";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import { beforeEach, describe, expect, test } from "vitest";
import { loadSample, removeSample } from "../../sample/load.ts";
import type { Db } from "../db/index.ts";
import { companies, dealEvents, deals, dealSteps, pipelines, stages, workspace } from "../db/schema.ts";
import { runDueJobs } from "../ops/scheduler.ts";
import { addWorkspace, db, freshInstall } from "../ops/test-helpers.ts";
import { deal as crmDeal, owner, pipeline } from "../sync/fake-connector.ts";
import { addSource, count, later, sync, TUESDAY } from "../sync/test-kit.ts";
import { dealRows, dealTotals, stageRows, stageTotals, type DealPart } from "./deals.ts";
import { keepHistories } from "./history.ts";
import { buildReport, METRICS, presetPeriod, readBoard, readBridge, type MetricsContext } from "./index.ts";

const DAY = 86_400_000;
const PARTS: DealPart[] = ["created", "new", "raised", "lowered", "won", "lost", "closed", "pushed", "pushed_count", "open"];
let ctx: MetricsContext;

/** Everything that src/metrics/deals.ts can be asked about one source. */
async function askAll(sourceId = "s1", now = TUESDAY.getTime()): Promise<unknown[]> {
  const spans = [...Array.from({ length: 8 }, (_, i) => ({ from: now - (i + 1) * 7 * DAY, to: now - i * 7 * DAY })), { from: now - 200 * DAY, to: now }];
  const moments = spans.flatMap(({ from, to }) => [from, to]);
  const page = { after: null, size: 500 };
  const placed = await stageTotals(ctx, sourceId, now);
  return [
    await dealTotals(ctx, sourceId, spans, moments, spans), await dealTotals(ctx, sourceId, spans, moments, spans, "segment"),
    ...(await Promise.all(PARTS.flatMap((part) => [spans[0]!, spans[3]!, spans[8]!].map((span) => dealRows(ctx, sourceId, part, span, page))))),
    placed, await stageTotals(ctx, sourceId, now - 30 * DAY), ...(await Promise.all(placed.map(({ key }) => stageRows(ctx, sourceId, now, key, page)))),
  ];
}
const isFresh = async () => (await count("deal_histories", "is_fresh = 1")) > 0;
const keep = () => keepHistories(ctx);
/** The answers from the deals themselves, with the kept ones out of the way. */
async function live(sourceId?: string, now?: number) {
  const { results } = await env.DB.prepare("SELECT id FROM deal_histories WHERE is_fresh = 1").all<{ id: string }>();
  await env.DB.prepare("UPDATE deal_histories SET is_fresh = 0").run();
  const answers = await askAll(sourceId, now);
  for (const { id } of results) await env.DB.prepare("UPDATE deal_histories SET is_fresh = 1 WHERE id = ?1").bind(id).run();
  return answers;
}
/** If this shows in an answer, the kept steps were read. */
const spoil = () => env.DB.prepare("UPDATE deal_steps SET a1 = a1 + 1").run();

/** The same numbers on every run. */
function dice(seed: number) {
  let state = seed;
  return (below: number) => { state = (state * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((state / 2_147_483_648) * below); };
}
/** Deals with every oddity we know: no history, only uploads, changes at one moment or out of order, stages nobody knows, deleted, another currency. */
async function randomDeals(seed: number, sourceId = "s1", many = 60): Promise<void> {
  const roll = dice(seed);
  const pick = <T>(list: readonly T[]): T => list[roll(list.length)]!;
  const id = (name: string) => `${sourceId}-${seed}-${name}`;
  const same = (name: string) => ({ id: id(name), sourceId, externalId: id(name) });
  const when = () => new Date(TUESDAY.getTime() - roll(210) * DAY - pick([0, 0, 1, 5_000, 3_600_000]));
  await db.insert(companies).values([{ ...same("c1"), name: "Larkhollow", segment: "Clinics" }, { ...same("c2"), name: "Wrenfield" }]);
  await db.insert(pipelines).values(["p1", "p2"].map((name, position) => ({ ...same(name), name, position, isActive: true })));
  // "Signed" is won in one pipeline and open in the other.
  const names = [["Demo", 1, 0], ["Signed", 0, 1], ["Dropped", 0, 0]] as const;
  const list = ["p1", "p2"].flatMap((of) => names.map(([name, open, won], position) => ({ ...same(`${of}-${name}`), pipelineId: id(of), name, position, isOpen: of === "p2" && name === "Signed" ? true : open === 1, isWon: of === "p2" ? false : won === 1 })));
  await db.insert(stages).values(list);
  const words = ["Demo", "Signed", "Dropped", "Closed won", "closed-lost", "Never heard of"];
  for (let n = 0; n < many; n++) {
    const state = pick(["open", "open", "won", "lost"]), createdOn = when();
    const of = pick([null, "p1", "p2"]);
    await db.insert(deals).values({
      ...same(`d${n}`), name: `Deal ${n}`, companyId: pick([null, id("c1"), id("c2")]), source: pick([null, "Referral", "Events"]), stage: pick(words), pipelineId: of && id(of),
      amount: pick([null, 0, 100, 5_000, 70_000]), currency: pick(["USD", "USD", "USD", "USD", "EUR"]), createdOn, isOpen: state === "open", isWon: state === "won",
      closedAt: state === "open" ? null : pick([null, when(), when()]), deletedAt: pick([null, null, null, null, when()]),
    });
    const origin = pick(["crm", "crm", "upload"]);
    const moments = [when(), when(), when()];
    const events = Array.from({ length: pick([0, 1, 3, 6, 9]) }, (_, i) => {
      const field = pick(["created", "stage", "stage", "amount", "amount", "close_date", "close_date", "owner", "deleted"] as const);
      const value = () => (field === "stage" ? pick(words) : field === "amount" ? pick([null, "0", "300", "5000", "90000"]) : field === "close_date" ? pick([null, "2026-10-31", "2026-12-15", "2027-01-31", "2027-03-01"]) : null);
      return { ...same(`e${n}-${i}`), dealId: id(`d${n}`), field, oldValue: value(), newValue: value(), happenedAt: field === "created" ? createdOn : pick(moments), origin };
    });
    for (const one of events) await db.insert(dealEvents).values(one);
  }
}

beforeEach(async () => {
  await freshInstall();
  await addWorkspace();
  const [row] = await db.select().from(workspace);
  ctx = { db, workspace: row!, now: TUESDAY };
});

describe("the kept history says the same as the live one", () => {
  test.each([1, 2, 3, 4, 5, 6])("for random deals, number %i", { timeout: 60_000 }, async (seed) => {
    await addSource();
    await addSource("s2", { kind: "salesforce" });
    await randomDeals(seed);
    await randomDeals(seed + 100, "s2", 15);
    expect(await keep()).toBe(2);
    for (const id of ["s1", "s2"]) {
      const kept = await askAll(id);
      expect(kept).toEqual(await live(id));
      expect(JSON.stringify(kept).length).toBeGreaterThan(5_000);
    }
    // More of the same, and the difference is written on top of what was there.
    await randomDeals(seed + 200, "s1", 10);
    await env.DB.prepare("DELETE FROM deal_events WHERE rowid % 7 = 0").run();
    await env.DB.prepare("DELETE FROM deals WHERE rowid % 5 = 0 AND id NOT IN (SELECT deal_id FROM deal_events)").run();
    await env.DB.prepare("UPDATE stages SET is_won = 1, is_open = 0 WHERE name = 'Demo' AND rowid % 2 = 0").run();
    expect(await keep()).toBe(2);
    for (const id of ["s1", "s2"]) expect(await askAll(id)).toEqual(await live(id));
  });

  test("for the sample company, with every number, the bridge and the reports", { timeout: 60_000 }, async () => {
    const now = new Date("2027-03-16T15:00:00Z");
    await loadSample(env, ctx.workspace, now);
    ctx = { ...ctx, now };
    const all = async () => [...await askAll("smp_source", now.getTime()), ...await Promise.all((["last_week", "last_4_weeks", "quarter_to_date"] as const).flatMap((id) => { const period = presetPeriod(ctx, id); return [readBoard(ctx, METRICS, period), readBridge(ctx, period)]; })), ...await Promise.all((["pipeline", "funnel"] as const).map((id) => buildReport(ctx, id)))];
    const before = await all();
    expect(await keep()).toBe(1);
    expect(await all()).toEqual(before);
    await removeSample(env);
    expect([await count("deal_histories"), await count("deal_steps")]).toEqual([0, 0]);
  });
});

test("the kept steps are what a page reads, until something changes", async () => {
  await addSource();
  await randomDeals(1);
  const right = await askAll();
  await keep();
  await spoil();
  expect(await askAll()).not.toEqual(right);
  await env.DB.prepare("UPDATE stages SET is_open = 1 - is_open").run();
  await env.DB.prepare("UPDATE stages SET is_open = 1 - is_open").run();
  expect(await askAll()).toEqual(right);
  // Made again, the wrong rows are put right.
  expect(await keep()).toBe(1);
  expect(await isFresh()).toBe(true);
  expect(await askAll()).toEqual(right);
});

/** Changing one of these alone leaves the steps as they are. For a new column, decide: does the ledger read it? Then it belongs in the trigger. */
const NO_PART: Record<string, string[]> = {
  deals: ["created_at", "updated_at", "company_id", "name", "owner_ref", "close_date", "source", "owner_id", "stage_id", "close_reason", "extra_json"],
  deal_events: ["created_at", "updated_at"],
  stages: ["created_at", "updated_at", "position", "is_active"],
};
describe("whatever changes, the kept history ends", () => {
  const rowOf = (table: string) => env.DB.prepare(`SELECT * FROM ${table} ORDER BY rowid LIMIT 1`).first<Record<string, unknown>>();
  beforeEach(async () => { await addSource(); await addSource("s2"); await randomDeals(1, "s1", 25); await randomDeals(2, "s2", 3); await keep(); });

  test.each([deals, dealEvents, stages].map((table) => [getTableConfig(table).name, getTableConfig(table)] as const))("each column of %s, a new row and a deleted one", async (name, { columns }) => {
    // Links to other tables are not what this looks at.
    const change = async (sql: string, ...values: unknown[]) => { await env.DB.batch([env.DB.prepare("PRAGMA defer_foreign_keys = ON"), env.DB.prepare(sql).bind(...values), env.DB.prepare("SELECT 1")]); };
    const row = (await rowOf(name))!;
    for (const { name: column, dataType } of columns) {
      if (column === "id") continue; // others point to it, and nothing changes one
      const value = column === "source_id" ? "s2" : column === "deal_id" ? (await env.DB.prepare("SELECT id FROM deals WHERE id <> ?1 LIMIT 1").bind(row[column]).first<string>("id")) : column === "pipeline_id" ? (await env.DB.prepare("SELECT id FROM pipelines WHERE id IS NOT ?1 LIMIT 1").bind(row[column] ?? null).first<string>("id"))
        : column === "owner_id" || column === "company_id" || column === "stage_id" ? null : dataType === "boolean" ? 1 - Number(row[column]) : dataType === "string" ? `${row[column]}x` : Number(row[column] ?? 0) + DAY;
      expect(await isFresh(), column).toBe(true);
      await change(`UPDATE ${name} SET "${column}" = ?1 WHERE id = ?2`, value, row.id);
      const ends = !NO_PART[name]!.includes(column);
      expect(await isFresh(), `${name}.${column} changed. Is it in the trigger of migration 0008, or in NO_PART here?`).toBe(!ends);
      if (!ends) expect(await askAll(), column).toEqual(await live());
      await change(`UPDATE ${name} SET "${column}" = ?1 WHERE id = ?2`, row[column], row.id);
      await keep();
    }
    // Writing the same again, as every sync does, ends nothing.
    await change(`UPDATE ${name} SET ${columns.map((one) => `"${one.name}" = "${one.name}"`).join(", ")}`);
    expect(await isFresh()).toBe(true);

    const names = columns.map((one) => `"${one.name}"`).join(", ");
    const copied = columns.map((one) => (["id", "external_id"].includes(one.name) ? `"${one.name}" || '-2'` : `"${one.name}"`)).join(", ");
    await change(`INSERT INTO ${name} (${names}) SELECT ${copied} FROM ${name} WHERE id = ?1`, row.id);
    expect(await isFresh()).toBe(false);
    await keep();
    await change(`INSERT OR REPLACE INTO ${name} (${names}) SELECT ${names} FROM ${name} WHERE id = ?1`, `${String(row.id)}-2`);
    expect(await isFresh()).toBe(false);
    await keep();
    await change(`DELETE FROM ${name} WHERE id = ?1`, `${String(row.id)}-2`);
    expect(await isFresh()).toBe(false);
    await keep();
    expect(await askAll()).toEqual(await live());
  });

  test("another currency, other rules, and deals with other row numbers", async () => {
    await spoil();
    const wrong = await askAll(), right = await live();
    expect(wrong).not.toEqual(right);
    await env.DB.prepare("UPDATE deal_histories SET rules = 'of an older version'").run();
    expect(await askAll()).toEqual(right);
    expect(await keep()).toBe(2);
    await env.DB.prepare("UPDATE deal_histories SET last_deal = last_deal + 1").run();
    await spoil();
    expect(await askAll()).toEqual(right);
    expect(await keep()).toBe(2);
    ctx = { ...ctx, workspace: { ...ctx.workspace, currency: "EUR" } };
    const euros = await askAll();
    expect(euros).not.toEqual(right);
    expect(euros).toEqual(await live());
    expect(await keep()).toBe(2);
    expect(await askAll()).toEqual(euros);
  });
});

describe("making it", () => {
  beforeEach(async () => { await addSource(); await randomDeals(3); });
  /** The same database, with something that happens around its batch. */
  const around = (batch: (statements: D1PreparedStatement[]) => Promise<unknown>): MetricsContext => {
    const using = { prepare: (text: string) => env.DB.prepare(text), batch };
    return { ...ctx, db: new Proxy(db, { get: (real, key) => (key === "$client" ? using : Reflect.get(real, key)) }) as Db };
  };
  const write = () => env.DB.prepare("UPDATE deals SET amount = 123456, stage = 'Signed' WHERE rowid % 3 = 0").run();

  test("a sync that writes just before or just after is never missed", async () => {
    await keepHistories(around(async (list) => { await write(); return env.DB.batch(list); }));
    expect(await isFresh()).toBe(true);
    expect(await askAll()).toEqual(await live());
    await env.DB.prepare("UPDATE stages SET is_open = 1 WHERE is_won = 0").run();
    await keepHistories(around(async (list) => { await env.DB.batch(list); return env.DB.prepare("UPDATE deals SET amount = 99 WHERE rowid % 2 = 0").run(); }));
    expect(await isFresh()).toBe(false);
    expect(await askAll()).toEqual(await live());
  });

  test("one that dies partway leaves nothing that looks finished", async () => {
    await keep();
    const steps = await db.select().from(dealSteps);
    await write();
    const right = await askAll();
    await expect(keepHistories(around((list) => env.DB.batch([...list, env.DB.prepare("SELECT json('not json')")])))).rejects.toThrow();
    expect(await isFresh()).toBe(false);
    expect(await db.select().from(dealSteps)).toEqual(steps);
    expect(await askAll()).toEqual(right);
  });

  test("two at once, and one again, give the same", async () => {
    const right = await askAll();
    await Promise.all([keep(), keep(), keep()]);
    expect(await askAll()).toEqual(right);
    expect(await keep()).toBe(0);
  });
});

test("an install without deals has nothing to keep", async () => {
  expect(await keep()).toBe(0);
  await addSource();
  expect(await keep()).toBe(0);
  expect((await askAll())[0]).toMatchObject({ firstAt: null, otherCurrency: 0, withoutHistory: 0 });
});

test("a sync leaves a fresh one behind, and the clock makes it after any other change", async () => {
  await addSource("s1", { createdAt: later(-1) });
  const records = { owners: [owner(1)], pipelines: [pipeline(1, ["Demo", "Won"])], deals: [crmDeal(1), crmDeal(2)] };
  await sync(records);
  expect(await count("deals")).toBe(2);
  expect(await isFresh()).toBe(true);
  // A second one that brings nothing new writes nothing.
  const before = await env.DB.prepare("SELECT updated_at FROM deal_histories").first("updated_at");
  await sync(records, { now: later(1) });
  expect(await env.DB.prepare("SELECT updated_at FROM deal_histories").first("updated_at")).toBe(before);
  await env.DB.prepare("UPDATE deals SET amount = 5").run();
  expect(await isFresh()).toBe(false);
  await runDueJobs(env, later(1, 30), { core: [], modules: [] });
  expect(await count("app_errors", "route = 'job:deal_history'")).toBe(0);
  expect(await isFresh()).toBe(true);
  // A deal that is gone takes its steps along the next time.
  await env.DB.batch([env.DB.prepare("DELETE FROM deal_events"), env.DB.prepare("DELETE FROM deals")]);
  expect(await isFresh()).toBe(false);
});
