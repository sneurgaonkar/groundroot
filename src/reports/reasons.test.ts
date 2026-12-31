import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { loadSample } from "../../sample/load.ts";
import type { AskModel } from "../ai/index.ts";
import { AppError } from "../core/errors.ts";
import { appErrors, outputs, searchRows, workspace } from "../db/schema.ts";
import { readArticles, wordsOfVerdict, type JudgedArticle, type MetricsContext } from "../metrics/index.ts";
import { addWorkspace, db } from "../ops/test-helpers.ts";
import { problems, writeReasons } from "./reasons.ts";
import { readReport, refreshReport } from "./saved.ts";

const NOW = new Date("2026-12-29T15:00:00Z");
const DO: Record<string, string> = { refresh: "Bring it up to date.", merge: "Move what is good over there and send this address on.", promote: "Link to it from your other pages.", redirect: "Send its address on to a close page." };
let ctx: MetricsContext;
beforeEach(async () => { await addWorkspace(); await loadSample(env, { timeZone: "America/New_York" }, NOW); ctx = { db, workspace: (await db.select().from(workspace))[0]!, now: NOW }; });

/** Answers like the AI: with every ID, and what to do. */
const good = () => vi.fn(async (_ctx, request) => {
  const { to_do, facts } = request.material as { to_do: string; facts: { id: string }[] };
  return request.schema.parse({ reason: `This stands out: ${facts.map(({ id }) => `{{${id}}}`).join(" , ")} . ${DO[to_do]}` });
}) as unknown as AskModel & ReturnType<typeof vi.fn>;
const notes = async () => new Map((await readReport(ctx, "content")).report.tables.flatMap((table) => table.rows.map((row) => [row.link!, row.note!] as const)));
const night = (ask: AskModel, most?: number) => writeReasons(ctx, { env, ask, recipe: "Say why.", most });

test("a reason stands only while its numbers do", async () => {
  await refreshReport(ctx, "content");
  const code = await notes(), ask = good();
  const { status, inputIds } = await night(ask);
  // Every article that needs work, but not the three to remove: their sentence has no number that could be put another way.
  expect([status, inputIds.length, ask.mock.calls.length]).toEqual(["ok", 21, 21]);
  const told = await notes();
  const changed = [...told].filter(([url, note]) => note !== code.get(url));
  expect(changed).toHaveLength(21);
  expect(changed.every(([, note]) => note.startsWith("This stands out: "))).toBe(true);

  // One article gets a click more. Its reason is gone at once, and the others stay.
  const url = "https://quillmere.example/guides/shift-handover";
  await db.update(searchRows).set({ clicks: 7 }).where(eq(searchRows.id, (await db.select({ id: searchRows.id, clicks: searchRows.clicks, page: searchRows.page, query: searchRows.query, week: searchRows.weekStart }).from(searchRows)).find((row) => row.page === url && row.query === "" && row.week === "2026-12-21")!.id));
  await env.DB.exec("DELETE FROM report_cache");
  const after = await notes();
  expect(after.get(url)).toMatch(/^Clicks from Google fell from \d+ to \d+ in 12 weeks\./);
  expect(after.get(url)).not.toBe(code.get(url));
  expect([...after].filter(([key, note]) => note !== told.get(key)).map(([key]) => key)).toEqual([url]);
  // The next night asks only about that one.
  const again = good();
  expect((await night(again)).inputIds).toHaveLength(1);
});

test("with the AI off, code's own sentences stand, and nothing counts as broken", async () => {
  const code = await notes();
  const off = vi.fn(async () => { throw new AppError("ai_off"); }) as unknown as AskModel & ReturnType<typeof vi.fn>;
  expect((await night(off)).status).toBe("ok");
  expect(off.mock.calls.length).toBeLessThanOrEqual(3);
  expect(await notes()).toEqual(code);
  expect(await db.select().from(appErrors)).toEqual([]);
});

test("one answer that fails leaves the others, and what is no longer needed goes", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  let nth = 0;
  const ask = good(), shaky = ((ctx: never, request: never) => { if (nth++ === 0) throw new AppError("ai_unreadable"); return (ask as (a: never, b: never) => unknown)(ctx, request); }) as unknown as AskModel;
  await db.insert(outputs).values({ id: "old", module: "reports", kind: "article_reason", subjectRef: "https://quillmere.example/gone", bodyJson: { code: "x", reason: "y" }, sourcesJson: [], status: "approved" });
  expect(await night(shaky, 4)).toMatchObject({ status: "partial" });
  expect((await db.select().from(outputs).where(eq(outputs.module, "reports"))).map((row) => row.id).includes("old")).toBe(false);
  expect(await db.select().from(outputs).where(eq(outputs.module, "reports"))).toHaveLength(3);
});

test("a plain sentence passes for every article that needs work", async () => {
  const wrong = (await readArticles(ctx)).filter((one) => DO[one.verdict.action]).flatMap((one) => problems(`This stands out: ${Object.keys(one.verdict.facts).map((id) => `{{${id}}}`).join(" , ")} . ${DO[one.verdict.action]}`, one).map((why) => [one.path, why]));
  expect(wrong).toEqual([]);
});

test("a polite order is no name", async () => {
  const wrong = (await readArticles(ctx)).filter((one) => DO[one.verdict.action]).flatMap((one) => problems(`This stands out: ${Object.keys(one.verdict.facts).map((id) => `{{${id}}}`).join(" , ")} . Please ${DO[one.verdict.action]![0]!.toLowerCase()}${DO[one.verdict.action]!.slice(1)}`, one));
  expect(wrong).toEqual([]);
});

describe("what a reason may not say", () => {
  let article: JudgedArticle;
  beforeEach(async () => { article = (await readArticles(ctx)).find((one) => one.path === "/guides/shift-handover")!; });

  test("our own way of saying it is fine", () => {
    expect(wordsOfVerdict(article.verdict)).toMatch(/fell from/);
    expect(problems("Clicks went from {{f1}} down to {{f2}} , and the last change was on {{f3}} . Update it.", article)).toEqual([]);
  });
  test.each([
    ["a number of its own", "Clicks fell to {{f2}} , about 60% less than {{f1}} . Update it."],
    ["a fact that isn't there", "Clicks fell to {{f9}} from {{f1}} , {{f2}} , {{f3}} . Update it."],
    ["the wrong way", "Clicks rose to {{f2}} . Update it, last changed on {{f3}} ."],
    ["a cause", "Clicks fell from {{f1}} to {{f2}} because Google changed. Update it."],
    ["another thing to do", "Clicks fell from {{f1}} to {{f2}} . Update it or delete it."],
    ["nothing to do", "Clicks fell from {{f1}} to {{f2}} ."],
    ["hardly any fact", "It has seen better days. Update it."],
  ])("%s", (_what, text) => expect(problems(text, article).length).toBeGreaterThan(0));
});
