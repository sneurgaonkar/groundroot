// The plan's size: 50,000 contacts, 10,000 deals with their history and two
// years of daily numbers. The Numbers page has to stay under 1.5 seconds.
import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { openDb } from "../db/index.ts";
import { sources, workspace } from "../db/schema.ts";
import { buildReport, METRICS, presetPeriod, readBoard, readBridgeRows, readRows, REPORTS, type MetricsContext } from "./index.ts";
import { keepHistories } from "./history.ts";
import { saveWeeks } from "./snapshots.ts";

const NOW = new Date("2027-03-16T15:00:00Z");
const DAY = 86_400_000;
const START = NOW.getTime() - 730 * DAY;

/** Counts what D1 reads, and keeps each statement so that its plan can be looked at. */
function counted() {
  const seen: { sql: string; params: unknown[]; rowsRead: number }[] = [];
  const DB = new Proxy(env.DB, {
    get: (real, key) => key !== "prepare" ? (Reflect.get(real, key) as (...args: unknown[]) => unknown).bind(real) : (sql: string) => {
      const wrap = (statement: D1PreparedStatement, params: unknown[]): D1PreparedStatement => new Proxy(statement, {
        get: (target, name) => {
          if (name === "bind") return (...values: unknown[]) => wrap(target.bind(...values), values);
          if (name === "all" || name === "run") return async () => { const result = await target.all(); seen.push({ sql, params, rowsRead: result.meta.rows_read }); return result; };
          if (name === "raw") return async () => { const result = await target.all<Record<string, unknown>>(); seen.push({ sql, params, rowsRead: result.meta.rows_read }); return result.results.map((row) => Object.values(row)); };
          const value: unknown = Reflect.get(target, name);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      return wrap(real.prepare(sql), []);
    },
  });
  return { db: openDb({ DB }), seen, rows: () => seen.reduce((sum, one) => sum + one.rowsRead, 0) };
}

async function fill() {
  const db = openDb(env);
  await db.insert(workspace).values({ id: "workspace", name: "Harbor Lane Software" });
  await db.insert(sources).values(["hubspot", "google_analytics", "search_console", "ad_spend"].map((kind) => ({ id: kind, kind, route: "direct" as const, label: kind, status: "connected" as const, allowedActions: [], lastOkAt: NOW, createdAt: new Date(START) })));
  const numbers = (count: number) => `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${count - 1})`;
  // Each number is spread over its range by a step that shares no factor with it.
  const spread = (step: number, range: number, salt = 0) => `((i * ${step} + ${salt}) % ${range})`;
  const channel = `CASE i % 4 WHEN 0 THEN 'LinkedIn' WHEN 1 THEN 'Google Ads' WHEN 2 THEN 'Organic search' ELSE 'Referral' END`;
  const run = (sql: string) => env.DB.prepare(sql).run();
  await run(`INSERT INTO companies (id, source_id, external_id, name) ${numbers(5000)} SELECT 'c' || i, 'hubspot', i, 'Company ' || i FROM n`);
  await run(`INSERT INTO leads (id, source_id, external_id, company_id, created_on, qualified_on, source, created_by_import)
    ${numbers(50_000)} SELECT 'l' || i, 'hubspot', i, 'c' || (i % 5000), ${START} + ${spread(7919, 730)} * ${DAY}, CASE WHEN i % 7 = 0 THEN ${START} + ${spread(7919, 730)} * ${DAY} + 3600000 END, ${channel}, i % 50 = 0 FROM n`);
  await run(`INSERT INTO deals (id, source_id, external_id, company_id, name, stage, amount, created_on, closed_at, source, is_open, is_won)
    ${numbers(10_000)} SELECT 'd' || i, 'hubspot', i, 'c' || (i % 5000), 'Deal ' || i, CASE WHEN i % 10 < 3 THEN '100' WHEN i % 10 < 5 THEN '200' ELSE '300' END, 500000 + i, ${START} + ${spread(7919, 640)} * ${DAY},
    CASE WHEN i % 10 >= 3 THEN ${START} + (${spread(7919, 640)} + 80) * ${DAY} END, ${channel}, i % 10 < 3, i % 10 IN (3, 4) FROM n`);
  const event = (name: string, field: string, value: string, after: string, old = "NULL") =>
    run(`INSERT INTO deal_events (id, source_id, external_id, deal_id, field, old_value, new_value, happened_at, origin) SELECT id || '${name}', 'hubspot', id || '${name}', id, '${field}', ${old}, ${value}, created_on + ${after}, 'crm' FROM deals`);
  await event("a", "created", "NULL", "0");
  await event("b", "stage", "'100'", "0");
  await event("c", "amount", "'400000'", "0");
  await event("d", "close_date", "'2027-01-31'", "0");
  await event("e", "stage", "'110'", `10 * ${DAY}`, "'100'");
  await event("f", "amount", "amount", `20 * ${DAY}`, "'400000'");
  await event("g", "close_date", "'2027-02-28'", `30 * ${DAY}`, "'2027-01-31'");
  await event("h", "stage", "stage", `80 * ${DAY}`, "'110'");
  const daily = (source: string, metric: string, dims: string, each: number) =>
    run(`INSERT INTO daily_metrics (id, source_id, external_id, day, source, metric, dimensions_json, value, is_final) ${numbers(730 * each)} SELECT '${metric}' || i, '${source}', '${metric}' || i, date(${START / 1000} + (i / ${each} + 1) * 86400, 'unixepoch'), 'linkedin_ads', '${metric}', ${dims}, 10 + i % 90, 1 FROM n`);
  await daily("google_analytics", "sessions", "json_object('channel', 'Channel ' || (i % 10))", 10);
  await daily("google_analytics", "key_events", "json_object('channel', 'Channel ' || (i % 10))", 10);
  await daily("google_analytics", "page_sessions", "json_object('page', '/page-' || (i % 26))", 26);
  await daily("google_analytics", "page_key_events", "json_object('page', '/page-' || (i % 26))", 26);
  await daily("google_analytics", "device_sessions", "json_object('device', CASE i % 3 WHEN 0 THEN 'Computer' WHEN 1 THEN 'Phone' ELSE 'Tablet' END)", 3);
  await daily("google_analytics", "visitors_7_days", "'{}'", 1);
  await daily("google_analytics", "visitors_28_days", "'{}'", 1);
  await daily("search_console", "search_clicks", "json_object('brand', CASE i % 2 WHEN 0 THEN 'yes' ELSE 'no' END)", 2);
  await daily("ad_spend", "ad_spend", "json_object('campaign', 'Campaign ' || (i % 20), 'currency', 'USD')", 20);
}

test("the Numbers page stays fast at the plan's full size", { timeout: 120_000 }, async () => {
  await fill();
  const [settings] = await openDb(env).select().from(workspace);
  const report: Record<string, { ms: number; rowsRead: number; queries: number; /** How often the whole history of deals was read. */ histories: number }> = {};
  const timed = async <T>(name: string, work: (ctx: MetricsContext) => Promise<T>): Promise<T> => {
    const { db, seen, rows } = counted();
    const started = performance.now();
    const result = await work({ db, workspace: settings!, now: NOW });
    report[name] = { ms: Math.round(performance.now() - started), rowsRead: rows(), queries: seen.length, histories: seen.filter(({ sql }) => sql.includes("kept as materialized")).length };
    if (name === "page, nothing saved yet") {
      for (const { sql, params } of seen) {
        const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...params).all<{ detail: string }>();
        const scans = results.map((row) => row.detail).filter((detail) => /^SCAN (l|e|leads|deal_events|daily_metrics|metric_snapshots)\b/.test(detail) && !/USING/.test(detail));
        // Contacts, history and daily numbers are always found through an index.
        expect(scans, sql.slice(0, 200)).toEqual([]);
        // Contacts of a period are found by their date. By source it would read all of them for each week on the page.
        if (/\bcross join leads\b/.test(sql)) expect(results.map((row) => row.detail).filter((detail) => /^SEARCH l /.test(detail)), sql.slice(0, 200)).toEqual([expect.stringMatching(/leads_(created|qualified)/)]);
      }
    }
    return result;
  };
  const week = presetPeriod({ now: NOW, workspace: settings! }, "last_week");
  const quarter = presetPeriod({ now: NOW, workspace: settings! }, "quarter_to_date");
  const live = await timed("page, nothing saved yet", (ctx) => readBoard(ctx, METRICS, week));
  expect(live.cards.filter((card) => card.value === null).map((card) => [card.definition.id, card.notes])).toEqual([]);
  expect(await timed("nightly job, history of deals", keepHistories)).toBe(1);
  await timed("nightly job, 26 weeks", saveWeeks);
  const after = await timed("page", (ctx) => readBoard(ctx, METRICS, week));
  expect(after.cards.map((card) => card.value)).toEqual(live.cards.map((card) => card.value));
  await timed("page, quarter to date", (ctx) => readBoard(ctx, METRICS, quarter));
  await timed("Home's numbers", (ctx) => readBoard(ctx, ["leads", "qualified_leads", "open_pipeline", "won_revenue"], week));
  await timed("rows of open pipeline", (ctx) => readRows(ctx, "open_pipeline", week));
  await timed("rows of leads in a quarter", (ctx) => readRows(ctx, "leads", quarter));
  await timed("rows of lost deals", (ctx) => readBridgeRows(ctx, "lost", quarter));
  // Made after a sync, and shown from the saved copy.
  for (const id of REPORTS) await timed(`${id} report, made anew`, (ctx) => buildReport(ctx, id));
  console.info(JSON.stringify(report, null, 1));
  // A page goes through it once, and the pipeline report once more for its stages.
  expect(["page, nothing saved yet", "page", "page, quarter to date", "Home's numbers", "pipeline report, made anew"].map((name) => report[name]!.histories)).toEqual([1, 1, 1, 1, 2]);
  // The page has 1.5 seconds in all. These leave room for a slow shared machine.
  for (const [name, { ms }] of Object.entries(report)) if (!name.startsWith("nightly") && !name.includes("nothing saved") && !name.endsWith("anew")) expect(ms, name).toBeLessThan(1500);
  expect(report["nightly job, 26 weeks"]!.ms).toBeLessThan(30_000);
  for (const id of REPORTS) expect(report[`${id} report, made anew`]!.ms, id).toBeLessThan(10_000);

  // Every deal changed, as after a fix in the CRM. Looking each step up in all the others would take minutes, and D1 stops a question after 30 seconds.
  await env.DB.prepare("UPDATE deal_events SET happened_at = happened_at + 1000").run();
  const read: number[] = [];
  const client = { prepare: (sql: string) => env.DB.prepare(sql), batch: async (list: D1PreparedStatement[]) => { const found = await env.DB.batch(list); read.push(...found.map(({ meta }) => meta.rows_read)); return found; } };
  const db = openDb(env);
  expect(await keepHistories({ db: new Proxy(db, { get: (real, key) => (key === "$client" ? client : Reflect.get(real, key)) }), workspace: settings!, now: NOW })).toBe(1);
  expect(read).toHaveLength(3);
  expect(Math.max(...read)).toBeLessThan(5_000_000);
});
