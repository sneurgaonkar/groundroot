// Suggestions through the real door to the AI. Only the model behind it is scripted.
import { beforeEach, expect, test } from "vitest";
import { askModel, type AskModel } from "../ai/index.ts";
import { JOBS } from "../ai/models.ts";
import { aiRuns } from "../db/schema.ts";
import { all, call, db, seedPeople } from "./test-helpers.ts";

const LINE = "The Standard plan is $9 per person per month, billed yearly.";
const good = { type: "price", name: "standard plan", statement: "The Standard plan costs $9 per person per month.", quote: LINE, page: 1 };
const fetcher = async (url: string) => (url === "https://quillmere.example/" ? new Response(`<html><body><p>${LINE}</p></body></html>`, { headers: { "content-type": "text/html" } }) : new Response("", { status: 404 }));
beforeEach(seedPeople);

async function suggest(answers: unknown[], more: Partial<Env> = {}) {
  const sent: { model: string; body: any }[] = [];
  const AI = { run: async (model: string, body: object) => {
    const answer = answers[sent.length];
    sent.push({ model, body: structuredClone(body) });
    if (answer === undefined) throw new Error("down");
    return { choices: [{ message: { content: typeof answer === "string" ? answer : JSON.stringify(answer) }, finish_reason: "stop" }], usage: { prompt_tokens: 900, completion_tokens: 90 } };
  } };
  const ask: AskModel = (ctx, request) => askModel({ ...ctx, env: { ...ctx.env, AI, ...more } as unknown as Env }, request);
  const answer = await call("suggestFacts", { body: { address: "quillmere.example" } }, { ask, fetcher });
  return { ...answer, sent, runs: await all("SELECT module, status, tokens_in FROM ai_runs ORDER BY rowid") };
}

test("a good answer becomes a draft, with the job's own budget and one counted run", async () => {
  const { body, sent, runs } = await suggest([{ facts: [good] }]);
  expect(body).toMatchObject({ added: 1, dropped: 0 });
  expect(await all("SELECT key, status FROM facts")).toEqual([{ key: "price.standard_plan", status: "draft" }]);
  expect(sent[0]).toMatchObject({ model: JOBS["brain.suggest"].model.id, body: { max_tokens: JOBS["brain.suggest"].maxTokens, response_format: { json_schema: { name: "brain_suggest", strict: true } } } });
  const item = sent[0]!.body.response_format.json_schema.schema.properties.facts.items;
  expect(item).toMatchObject({ additionalProperties: false, required: ["type", "name", "statement", "quote", "page"], properties: { page: { type: "integer" }, quote: { description: expect.stringContaining("letter by letter") } } });
  expect(sent[0]!.body.messages[1].content).toContain(LINE);
  expect(sent[0]!.body.messages[0].content).not.toContain(LINE);
  expect(runs).toEqual([{ module: "brain", status: "ok", tokens_in: 900 }]);
});

test("a wrong shape gets one more try", async () => {
  const { body, runs } = await suggest([{ facts: [{ ...good, type: "definition" }] }, { facts: [good] }]);
  expect(body).toMatchObject({ added: 1 });
  expect(runs.map((run) => run.status)).toEqual(["rejected", "ok"]);
});

test("the door's own reasons reach the page, and nothing is saved", async () => {
  expect((await suggest(["no", "no"])).code).toBe("ai_unreadable");
  expect((await suggest([])).code).toBe("ai_unavailable");
  expect((await suggest([], { AI_MONTHLY_LIMIT_USD: "0" })).code).toBe("ai_off");
  await db.insert(aiRuns).values({ id: "spent", module: "ask", model: "m", tokensIn: 1, tokensOut: 1, costEstimate: 20, status: "ok" });
  const { code, sent } = await suggest([{ facts: [good] }]);
  expect([code, sent.length]).toEqual(["ai_limit", 0]);
  expect(await all("SELECT id FROM facts")).toEqual([]);
});
