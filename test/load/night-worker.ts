// Runs the work of a night by itself, on the load test's databases. It calls
// the app's own functions and writes down each question to the database: how
// long it took and how many rows it read. It is never part of the app.
import { tidyIndex } from "../../src/ask/words.ts";
import { checkBrain } from "../../src/brain/checks.ts";
import type { Fetch } from "../../src/brain/website.ts";
import type { AskModel } from "../../src/ai/index.ts";
import { findProposals } from "../../src/cleanup/find.ts";
import { getWorkspace } from "../../src/core/settings.ts";
import { openDb } from "../../src/db/index.ts";
import { LINK_TABLES, linksInTheMorning } from "../../src/links/look.ts";
import { buildReport, REPORTS } from "../../src/metrics/index.ts";
import { keepHistories } from "../../src/metrics/history.ts";
import { saveWeeks } from "../../src/metrics/snapshots.ts";
import { asJob } from "../../src/ops/identity.ts";
import { tidyUp } from "../../src/ops/tidy.ts";
import { reportsAfterSync } from "../../src/reports/saved.ts";
import { say, THINGS } from "./made-up.ts";

export type Asked = { sql: string; ms: number; read: number; written: number };

/** Hands every question on, and notes it. Some answers don't say how many rows were read, so those are asked twice, and the second time isn't counted. */
function watched(db: D1Database, asked: Asked[], extra: { ms: number }): D1Database {
  const note = (sql: string, ms: number, meta?: Partial<D1Meta>) => asked.push({ sql, ms, read: meta?.rows_read ?? 0, written: meta?.rows_written ?? 0 });
  const timed = async <T>(run: () => Promise<T>): Promise<[T, number]> => { const from = performance.now(); const found = await run(); return [found, performance.now() - from]; };
  const real = new WeakMap<object, [D1PreparedStatement, string]>();
  const wrap = (statement: D1PreparedStatement, sql: string): D1PreparedStatement => {
    const count = async (ms: number) => { if (!/^\s*(select|with)/i.test(sql)) return note(sql, ms); const [{ meta }, again] = await timed(() => statement.all()); extra.ms += again; note(sql, ms, meta); };
    const one = {
      bind: (...values: unknown[]) => wrap(statement.bind(...values), sql),
      all: async () => { const [found, ms] = await timed(() => statement.all()); note(sql, ms, found.meta); return found; },
      run: async () => { const [found, ms] = await timed(() => statement.run()); note(sql, ms, found.meta); return found; },
      first: async (column?: string) => { const [found, ms] = await timed(() => (column === undefined ? statement.first() : statement.first(column))); await count(ms); return found; },
      raw: async (options?: { columnNames?: false }) => { const [found, ms] = await timed(() => statement.raw(options)); await count(ms); return found; },
    } as unknown as D1PreparedStatement;
    real.set(one, [statement, sql]);
    return one;
  };
  return {
    prepare: (sql: string) => wrap(db.prepare(sql), sql),
    batch: async (list: D1PreparedStatement[]) => {
      const all = list.map((one) => real.get(one)!);
      const [found, ms] = await timed(() => db.batch(all.map(([statement]) => statement)));
      found.forEach(({ meta }, i) => note(all[i]![1], i === 0 ? ms : 0, meta));
      return found;
    },
    exec: (sql: string) => db.exec(sql),
  } as unknown as D1Database;
}

/** A made-up article, long enough to be a real one, at any address. */
const fetcher: Fetch = async (url) => {
  const { pathname } = new URL(url);
  if (pathname === "/robots.txt") return new Response("");
  const n = [...pathname].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 9_973, 7);
  const body = Array.from({ length: 60 }, (_, i) => `<p>${say(n * 60 + i)} ${say(n * 61 + i)}</p>`).join("");
  return new Response(`<html><head><title>Page ${n}</title></head><body><main><h1>Page ${n}</h1>${body}</main></body></html>`, { headers: { "content-type": "text/html" } });
};
/** Stands in for the AI: points at the words that a title and a sentence share. */
const ask = (async (_ctx: unknown, { material }: { material: unknown }) => {
  const { pages, sentences } = material as { pages: { id: string; title: string }[]; sentences: { id: string; says: string }[] };
  return { links: pages.flatMap(({ id, title }) => {
    const words = THINGS.find((thing) => title.includes(thing));
    const sentence = words && sentences.find(({ says }) => says.includes(words));
    return sentence ? [{ page: id, sentence: sentence.id, words }] : [];
  }) };
}) as unknown as AskModel;

export default {
  async fetch(request: Request, real: Env): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/healthz") return new Response("ok");
    const asked: Asked[] = [], extra = { ms: 0 };
    const env = { ...real, AI: {}, AI_MONTHLY_LIMIT_USD: "20", DB: watched(real.DB, asked, extra), SEARCH: watched(real.SEARCH, asked, extra) } as unknown as Env;
    const db = openDb(env), now = new Date(), workspace = await getWorkspace(db);
    const context = { db, env, now, workspace };
    const steps: Record<string, () => Promise<unknown>> = {
      reports: () => reportsAfterSync(db, "hubspot", now, "load-test"),
      history: () => keepHistories(context),
      weeks: () => saveWeeks(context),
      search: () => tidyIndex(env),
      links: () => linksInTheMorning({ ...context, ...asJob({ env, db }, "links", LINK_TABLES) }, ask, fetcher),
      cleanup: () => findProposals(context),
      facts: () => checkBrain(db, workspace, now),
      tidy: () => tidyUp(db, now),
      ...Object.fromEntries(REPORTS.map((id) => [`report:${id}`, () => buildReport(context, id)])),
    };
    const step = steps[searchParams.get("step") ?? ""];
    if (!step) return new Response("There is no such step.", { status: 404 });
    asked.length = 0;
    const from = performance.now();
    const found = await step();
    const ms = performance.now() - from - extra.ms;
    return Response.json({ ms, asked, found: typeof found === "object" ? null : found });
  },
} satisfies ExportedHandler<Env>;
