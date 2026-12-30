// The size in docs/plan.md, "Speed and size targets", against Cloudflare's limits.
import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { addWorkspace } from "../ops/test-helpers.ts";
import { company, contact, deal, fakeConnector } from "./fake-connector.ts";
import { addSource, count, later, range, sync } from "./test-kit.ts";

/** Notes the size of everything sent to D1. */
function measured() {
  const most = { bound: 0, sqlBytes: 0, valueBytes: 0, statements: 0 };
  let queries = 0;
  const real = new WeakMap<object, D1PreparedStatement>();
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const wrapped = new Proxy(statement, { get: (target, key) => {
      if (key === "bind") return (...values: unknown[]) => {
        most.bound = Math.max(most.bound, values.length);
        for (const value of values) if (typeof value === "string") most.valueBytes = Math.max(most.valueBytes, new TextEncoder().encode(value).length);
        return wrap(target.bind(...values));
      };
      const found = Reflect.get(target, key);
      return typeof found === "function" ? (...args: unknown[]) => { queries++; return found.apply(target, args); } : found;
    } });
    real.set(wrapped, statement);
    return wrapped;
  };
  const DB = new Proxy(env.DB, { get: (target, key) => {
    if (key === "prepare") return (sql: string) => { most.sqlBytes = Math.max(most.sqlBytes, sql.length); return wrap(target.prepare(sql)); };
    if (key === "batch") return (list: D1PreparedStatement[]) => { queries++; most.statements = Math.max(most.statements, list.length); return target.batch(list.map((one) => real.get(one) ?? one)); };
    const found = Reflect.get(target, key);
    return typeof found === "function" ? found.bind(target) : found;
  } });
  return { using: { ...env, DB } as Env, most, queries: () => queries };
}

test("50,000 contacts, 20,000 companies and 10,000 deals with history load within every limit, and a second sync adds nothing", async () => {
  await addWorkspace();
  await addSource();
  const minute = (n: number) => new Date(Date.UTC(2026, 8, 1) + n * 60_000).toISOString();
  const tool = fakeConnector({
    companies: range(20_000, company),
    contacts: range(50_000, (n) => contact(n, { companyExternalId: `c${(n % 20_000) + 1}` })),
    deals: range(10_000, (n) => deal(n, { createdAt: minute(n), history: [
      ...range(6, (i) => ({ field: "stage" as const, value: i === 6 ? "Demo" : `Stage ${i}`, happenedAt: minute(n + i * 1440) })), ...range(4, (i) => ({ field: "amount" as const, value: i === 4 ? "1240000" : String(i * 100_000), happenedAt: minute(n + i * 1440) })),
    ] })),
    pageSize: 100, // what HubSpot gives at most
  });
  const times: number[] = [];
  for (const now of [later(0), later(1)]) {
    const d1 = measured();
    let before = 0;
    let perStep = 0;
    const started = Date.now();
    const ran = await sync(tool, { using: d1.using, now, afterStep: () => { perStep = Math.max(perStep, d1.queries() - before); before = d1.queries(); } });
    times.push(Date.now() - started);
    expect(ran.status).toBe("ok");
    expect(await count("people")).toBe(50_000);
    expect(await count("leads", "company_id IS NOT NULL")).toBe(50_000);
    expect(await count("companies")).toBe(20_000);
    expect(await count("deals")).toBe(10_000);
    expect(await count("deal_events")).toBe(10_000 * (1 + 6 + 4 + 2));

    expect(d1.most.bound).toBeLessThanOrEqual(100);
    expect(d1.most.sqlBytes).toBeLessThan(100_000);
    expect(d1.most.valueBytes).toBeLessThan(2_000_000);
    expect(perStep).toBeLessThanOrEqual(6);
    // One Workflow may take 10,000 steps, and make 10,000 requests in all: D1's, and at most four per page to the tool.
    expect(ran.steps.length).toBeLessThan(2_000);
    expect(d1.queries() + 4 * ran.steps.length).toBeLessThan(10_000);
    const results = ran.results.map((result) => JSON.stringify(result ?? null).length);
    expect(Math.max(...results)).toBeLessThan(1_000);
    console.info(JSON.stringify({ seconds: times.at(-1)! / 1000, steps: ran.steps.length, queries: d1.queries(), perStep, ...d1.most, largestResult: Math.max(...results) }));
  }
}, 300_000);
