// Runs AI work through the app's own code with only the AI replaced: by saved
// answers, or by files that someone carries to the real AI and back. Each area
// has its own recording, so recording one leaves the others alone.
import { env as testEnv } from "cloudflare:workers";
import { costOf, JOBS, type Model } from "../src/ai/models.ts";
import { AppError } from "../src/core/errors.ts";

type Files = { mode: "recorded" | "live"; recording: Recording | null };
type Saved = { hash: string; result?: unknown; error?: string; ms: number };
/** `wrong` lists what the AI got wrong that day. It stays in the questions, and the report names it. */
export type Recording = { recordedOn: string; wrong: string[]; answers: Record<string, Saved[]> };
const env = testEnv as Env & { EVALS: Fetcher };
const post = async <T>(path: string, body: unknown): Promise<T> => {
  const response = await env.EVALS.fetch(`http://evals${path}`, { method: "POST", body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`The evals' file helper failed at ${path}: ${await response.text()}`);
  return response.json();
};
const hashOf = async (value: unknown) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value))))].slice(0, 12).map((byte) => byte.toString(16).padStart(2, "0")).join("");
const MODELS: Model[] = Object.values(JOBS).flatMap((job) => [job.model, job.fallback]).filter((model): model is Model => Boolean(model));
class Waiting extends Error {}

export type Case = { id: string; text: string };
export type Used = { calls: number; tokensIn: number; tokensOut: number; cost: number; ms: number };
/** `wrong` is null while it waits for the real AI. */
export type Result<A> = { question: Case; used: Used; wrong: string[] | null; answer: A | null };
type Body = { messages: { content: string }[] };

/** `byHand` answers as the AI would, when there is no recording. */
export async function openRecorder(area: string | null, byHand: (id: string, body: Body) => unknown) {
  const { mode, recording } = await post<Files>("/start", { area });
  const kind = mode === "live" ? "live answers from the AI" : recording ? `answers the AI gave on ${recording.recordedOn}` : "HAND-MADE answers. They test our code, not the AI";
  let stale = 0;
  /** Cases that are newer than the recording. Hand-made answers stand in, and the report says so. */
  const byHandOnly = new Set<string>();
  const saved: Recording["answers"] = {};
  /** Runs one case with its own AI, and counts what it used. */
  const run = async <A = null>(question: Case, work: (ai: { env: Env; timeoutMs: number }) => Promise<{ wrong: string[]; answer: A | null }>): Promise<Result<A>> => {
    const used = { calls: 0, tokensIn: 0, tokensOut: 0, cost: 0, ms: 0 };
    let giveUp = (_: Error) => {};
    // A question that waits for a file must not look like a slow AI, or the app would go on to its second model.
    const waiting = new Promise<never>((_, reject) => { giveUp = reject; });
    waiting.catch(() => {});
    const isNew = mode === "recorded" && recording !== null && !Object.hasOwn(recording.answers, question.id);
    if (isNew) byHandOnly.add(question.id);
    const mine: Saved[] = (saved[question.id] = []);
    const AI = { run: async (model: string, body: { messages: { content: string }[] }) => {
      const hash = await hashOf({ model, body });
      let answer: Omit<Saved, "hash">;
      if (mode === "live") {
        const found = await post<typeof answer | null>("/ask", { hash, question: question.id, model, body });
        if (!found) { giveUp(new Waiting()); return new Promise(() => {}); }
        answer = found;
      } else if (recording && !isNew) {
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
    // Without the index for meaning: turning words into numbers is a call to the AI too, and would take the place of an answer.
    try {
      return { question, used, ...(await Promise.race([waiting, work({ env: { ...env, AI, VECTORS: undefined } as unknown as Env, timeoutMs: 3_600_000 })])) };
    } catch (error) {
      if (error instanceof Waiting) return { question, used, wrong: null, answer: null };
      if (error instanceof AppError) return { question, used, wrong: [`ended with the error "${error.code}"`], answer: null };
      throw error;
    }
  };

  /** Prints the report, and after a live run saves the recording. */
  const report = (results: readonly Result<unknown>[], text: string) => {
    const done = results.every((result) => result.wrong !== null);
    return post("/report", { area, done, text, recording: mode === "live" && done ? { wrong: results.filter((result) => result.wrong!.length > 0).map((result) => result.question.id), answers: saved } : null });
  };
  /** The part of a report that is the same everywhere. */
  const lines = (results: readonly Result<unknown>[]): string[] => results.map(({ question, used, wrong }) => [
    `${wrong === null ? "WAITS" : wrong.length > 0 ? "WRONG" : "right"}  ${question.id}: ${question.text}`,
    `       ${used.calls} AI calls, ${used.tokensIn + used.tokensOut} tokens, $${used.cost.toFixed(5)}, ${(used.ms / 1000).toFixed(1)} s`,
    ...(byHandOnly.has(question.id) ? ["       HAND-MADE answer: the real AI hasn't been asked this yet"] : []),
    ...(wrong ?? []).map((problem) => `       - ${problem}`),
  ].join("\n"));
  return { mode, recording, kind, run, report, lines, stale: () => stale, byHandOnly, known: new Set(recording?.wrong) };
}
