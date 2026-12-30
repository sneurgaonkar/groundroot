// Asks every question through the app's own code, against the loaded sample.
// Only the AI is replaced: by saved answers, or by files that someone carries
// to the real AI and back.
import { env as testEnv } from "cloudflare:workers";
import { expect, test } from "vitest";
import { loadSample } from "../sample/index.ts";
import { askModel, type AskModel } from "../src/ai/index.ts";
import { costOf, JOBS, type Model } from "../src/ai/models.ts";
import { answerQuestion, type Plan } from "../src/ask/answer.ts";
import { realDoors, type Doors, type LookupForm } from "../src/ask/lookups.ts";
import { AppError } from "../src/core/errors.ts";
import { openDb } from "../src/db/index.ts";
import { workspace } from "../src/db/schema.ts";
import { readFactsPlainly } from "./facts.ts";
import { grade, type Ran } from "./grade.ts";
import { HAND_MADE } from "./hand-made.ts";
import { answerKey, NOW, QUESTIONS, REWORDED, TRICKS, ZONE, type Question } from "./questions.ts";

type Files = { mode: "recorded" | "live"; recording: Recording | null };
type Saved = { hash: string; result?: unknown; error?: string; ms: number };
type Recording = { recordedOn: string; answers: Record<string, Saved[]> };
const env = testEnv as Env & { EVALS: Fetcher };
const post = async <T>(path: string, body: unknown): Promise<T> => {
  const response = await env.EVALS.fetch(`http://evals${path}`, { method: "POST", body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`The evals' file helper failed at ${path}: ${await response.text()}`);
  return response.json();
};
const hashOf = async (value: unknown) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value))))].slice(0, 12).map((byte) => byte.toString(16).padStart(2, "0")).join("");
const MODELS: Model[] = Object.values(JOBS).flatMap((job) => [job.model, job.fallback]).filter((model): model is Model => Boolean(model));
class Waiting extends Error {}

/** A hand-made plan or text, as the AI would have sent it. */
function byHand(id: string, body: { messages: { content: string }[] }): unknown {
  const made = HAND_MADE[id];
  if (!made) throw new Error(`There is no hand-made answer for ${id}.`);
  const material = JSON.parse(body.messages[1]!.content.split("\n")[1]!);
  const blank: LookupForm = { kind: "metric", metric: null, period: null, from: null, to: null, compare: null, part: null, weeks: null, words: null, topic: null, text: null, fact_type: null };
  const content = !("packet" in material)
    ? { refuse: made.refuse ?? null, missing: made.missing ?? null, lookups: (made.lookups ?? []).map((form) => ({ ...blank, ...form })) }
    : { sentences: made.sentences!.map((sentence) => sentence.replace(/\[([^\]]+)\]/g, (_, name: string) => {
      const { facts, quotes } = material.packet as { facts: Record<string, { label: string }>; quotes: Record<string, { company: string }> };
      if (name === "company") return Object.values(quotes)[0]!.company;
      const found = name === "quote" ? Object.keys(quotes)[0] : Object.entries(facts).find(([, fact]) => fact.label.startsWith(name))?.[0];
      if (!found) throw new Error(`${id}: no fact starts with "${name}". There is: ${Object.values(facts).map((fact) => fact.label).join(" | ")}`);
      return `{{${found}}}`;
    })) };
  return { choices: [{ message: { content: JSON.stringify(content) }, finish_reason: "stop" }], usage: { prompt_tokens: 0, completion_tokens: 0 } };
}

test("the questions", { timeout: 3_600_000 }, async () => {
  const { mode, recording } = await post<Files>("/start", {});
  const db = openDb(env);
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts", timeZone: ZONE });
  await loadSample(env, { timeZone: ZONE }, NOW);
  const [space] = await db.select().from(workspace);
  const key = answerKey();
  const clock = { now: NOW, workspace: space! };

  const standsIn = await realDoors.readFacts(db, {}).then(() => false, (error: unknown) => { if (error instanceof AppError && error.code === "not_found") return true; throw error; });
  const doors: Doors = standsIn ? { ...realDoors, readFacts: readFactsPlainly } : realDoors;
  const kind = mode === "live" ? "live answers from the AI" : recording ? `answers the AI gave on ${recording.recordedOn}` : "HAND-MADE answers. They test our code, not the AI";

  let stale = 0;
  const saved: Recording["answers"] = {};
  const askOne = async (question: Question) => {
    const used = { calls: 0, tokensIn: 0, tokensOut: 0, cost: 0, ms: 0 };
    let giveUp = (_: Error) => {};
    // A question that waits for a file must not look like a slow AI, or the app would go on to its second model.
    const waiting = new Promise<never>((_, reject) => { giveUp = reject; });
    waiting.catch(() => {});
    const mine: Saved[] = (saved[question.id] = []);
    const AI = { run: async (model: string, body: { messages: { content: string }[] }) => {
      const hash = await hashOf({ model, body });
      let answer: Omit<Saved, "hash">;
      if (mode === "live") {
        const found = await post<typeof answer | null>("/ask", { hash, question: question.id, model, body });
        if (!found) { giveUp(new Waiting()); return new Promise(() => {}); }
        answer = found;
      } else if (recording) {
        const next = recording.answers[question.id]?.[used.calls];
        if (!next) throw new Error("not recorded");
        if (next.hash !== hash) stale++;
        const { hash: _hash, ...rest } = next;
        answer = rest;
      } else {
        // A slip in the hand-made text must stop the run. Thrown from here, the app would take it for a broken AI and hide it.
        try {
          answer = { result: byHand(question.id, body), ms: 0 };
        } catch (error) {
          giveUp(error as Error);
          return new Promise(() => {});
        }
      }
      const usage = (answer.result as { usage?: { prompt_tokens?: number; completion_tokens?: number } } | undefined)?.usage;
      used.calls++;
      used.tokensIn += usage?.prompt_tokens ?? 0;
      used.tokensOut += usage?.completion_tokens ?? 0;
      used.cost += costOf(MODELS.find((item) => item.id === model)!, usage?.prompt_tokens ?? 0, usage?.completion_tokens ?? 0);
      used.ms += answer.ms;
      mine.push({ hash, ...answer });
      if (answer.error) throw new Error("the AI answered with an error");
      return answer.result;
    } };
    let lookups: Ran["lookups"] = [];
    const ask: AskModel = async (ctx, request) => {
      const result = await askModel(ctx, request);
      if (request.job === "ask.plan") lookups = (result as Plan).lookups;
      return result;
    };
    try {
      const answer = await Promise.race([waiting, answerQuestion({ env: { ...env, AI } as unknown as Env, db, workspace: space!, role: "editor", now: NOW, doors, ask, timeoutMs: 3_600_000 }, question.text)]);
      return { question, used, wrong: grade(question, { answer, lookups }, key, clock), answer };
    } catch (error) {
      if (error instanceof Waiting) return { question, used, wrong: null, answer: null };
      if (error instanceof AppError) return { question, used, wrong: [`ended with the error "${error.code}"`], answer: null };
      throw error;
    }
  };

  const results = await Promise.all([...QUESTIONS, ...TRICKS, ...REWORDED].map(askOne));
  const waitingFor = results.filter((result) => result.wrong === null).length;
  const wrong = results.filter((result) => result.wrong && result.wrong.length > 0);
  const total = results.reduce((sum, { used }) => ({ tokens: sum.tokens + used.tokensIn + used.tokensOut, cost: sum.cost + used.cost }), { tokens: 0, cost: 0 });
  const byCode = results.filter((result) => result.answer?.kind === "plain").length;
  const byRule = results.filter((result) => result.answer && result.used.calls === 0).length;
  await post("/report", {
    done: waitingFor === 0,
    recording: mode === "live" && waitingFor === 0 ? saved : null,
    text: [
      `Answers used: ${kind}.`,
      `Approved facts come from ${standsIn ? "a stand-in, because the Brain's readFacts isn't built here yet" : "the Brain"}. Numbers come from src/metrics.`,
      "",
      ...results.map(({ question, used, wrong: problems, answer }) => [
        `${problems === null ? "WAITS" : problems.length > 0 ? "WRONG" : "right"}  ${question.id}: ${question.text}`,
        `       ${answer ? `${answer.kind}, ` : ""}${used.calls} AI calls, ${used.tokensIn + used.tokensOut} tokens, $${used.cost.toFixed(5)}, ${(used.ms / 1000).toFixed(1)} s`,
        ...(problems ?? []).map((problem) => `       - ${problem}`),
        ...(problems?.length && answer ? answer.lines.map((line) => `       > ${line.map((part) => part.text).join("")}`) : []),
      ].join("\n")),
      "",
      `${results.length - wrong.length - waitingFor} of ${results.length} right, ${wrong.length} wrong${waitingFor > 0 ? `, ${waitingFor} waiting for an answer from the AI` : ""}. ${byCode} were put together by code, because the AI's words didn't pass the checks.`,
      `${byRule} never reached the AI: a fixed list of words in src/ask/refuse.ts caught them. That list was written with the ten trick questions in view, so those ten say nothing about new wordings. The "reworded" ones do.`,
      ...(mode !== "live" && !recording ? ["With hand-made answers, this score is no measure of the AI."] : []),
      `${total.tokens} tokens, $${total.cost.toFixed(4)} in all.`,
      ...(stale > 0 ? [`${stale} saved answers are for older instructions or data. Record new ones with "npm run evals:live".`] : []),
      ...(waitingFor > 0 ? ["Put the AI's answers in evals/live/answers, then run this again. docs/ask.md says how."] : []),
    ].join("\n"),
  });
  // Waiting is no failure, and no pass either: the helper ends the run with a code of its own.
  expect(wrong.map((result) => result.question.id)).toEqual([]);
});
