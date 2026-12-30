// The one or two sentences beside each article of the sample company. Code has
// already decided what to do. This checks that the wording keeps to it.
import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { loadSample } from "../sample/load.ts";
import { askModel, type AskModel } from "../src/ai/index.ts";
import { openDb } from "../src/db/index.ts";
import { workspace } from "../src/db/schema.ts";
import { readArticles } from "../src/metrics/index.ts";
import { modules } from "../src/modules/index.gen.ts";
import { reasonFor } from "../src/reports/reasons.ts";
import { openRecorder } from "./recorder.ts";

const NOW = new Date("2026-12-29T15:00:00Z");
const BY_HAND: Record<string, string> = {
  refresh: "Clicks went from {{f1}} down to {{f2}} , and the last change was on {{f3}} . Update it.",
  merge: "{{f1}} does better for {{f2}} , with {{f3}} next to {{f4}} here. Move what is good over there.",
  promote: "It is at place {{f1}} for {{f2}} and was seen {{f3}} . Link to it from your other pages.",
  redirect: "Nobody finds it on Google, but {{f1}} to it. Send its address on to a close page.",
};

test("the reasons in the content report", { timeout: 3_600_000 }, async () => {
  const db = openDb(env);
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts", timeZone: "America/New_York" });
  await loadSample(env, { timeZone: "America/New_York" }, NOW);
  const articles = (await readArticles({ db, now: NOW, workspace: (await db.select().from(workspace))[0]! })).filter((one) => one.verdict.action !== "keep" && Object.keys(one.verdict.facts).length > 0);
  const cases = articles.map((article, i) => ({ id: `R${i + 1}`, text: `${article.verdict.action}: ${article.title}`, article }));
  const byHand = (id: string) => ({ choices: [{ message: { content: JSON.stringify({ reason: BY_HAND[cases.find((one) => one.id === id)!.article.verdict.action] }) }, finish_reason: "stop" }], usage: { prompt_tokens: 0, completion_tokens: 0 } });
  const { mode, recording, kind, run, report, lines, known } = await openRecorder("reasons", byHand);
  const recipe = modules.find((module) => module.manifest.name === "reports")!.recipe;
  const results = await Promise.all(cases.map((one) => run<string>(one, async (ai) => {
    const ask: AskModel = (ctx, request) => askModel({ ...ctx, timeoutMs: ai.timeoutMs }, request);
    const said = await reasonFor({ env: ai.env, db }, ask, recipe, one.article);
    // The checks against the facts and the action run inside. What is left to look at is that it says something.
    return { answer: said, wrong: said === null ? ["said nothing"] : said.length < 40 ? [`too short to help: ${said}`] : [] };
  })));
  const right = results.filter(({ wrong }) => wrong?.length === 0).length;
  const waiting = results.filter(({ wrong }) => wrong === null).length;
  await report(results, [
    `Answers used: ${kind}.`, "", ...lines(results), "",
    ...results.flatMap(({ question, answer }) => (answer ? [`${question.id} said: ${answer}`] : [])), "",
    `${right} of ${results.length} right${waiting > 0 ? `, ${waiting} waiting for an answer from the AI` : ""}.`,
    ...(mode !== "live" && !recording ? ["With hand-made answers, this score is no measure of the AI."] : []),
  ].join("\n"));
  expect(results.filter(({ wrong, question }) => wrong && wrong.length > 0 && !known.has(question.id)).map(({ question, wrong }) => [question.id, wrong])).toEqual([]);
});
