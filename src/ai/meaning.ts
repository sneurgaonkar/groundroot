// Turns texts into numbers for the search by meaning. The only other door to an
// AI model besides index.ts, and under the same spending limit. The texts are
// never saved, logged or put in an error.
import { z } from "zod";
import { AppError } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { aiRuns } from "../db/schema.ts";
import { connection, limitUsd, spentUsd } from "./limit.ts";
import { costOf, MEANING } from "./models.ts";

/** Long lines are cut: the start says what they are about. Well inside what the model reads. */
const LONGEST = 4_000;
const reply = z.object({
  data: z.array(z.object({ embedding: z.array(z.number()).length(MEANING.dimensions) })),
  usage: z.object({ prompt_tokens: z.number().nonnegative() }).nullish(),
});

/** One list of numbers for each text, in the same order. Throws ai_off, ai_limit or ai_unavailable. */
export async function numbersFor({ env, db, now = new Date(), timeoutMs = 20_000 }: { env: Env; db: Db; now?: Date; timeoutMs?: number }, kind: "question" | "answer", texts: readonly string[]): Promise<number[][]> {
  const ai = connection(env);
  const limit = limitUsd(env);
  if (!ai || limit === 0) throw new AppError("ai_off");
  const input = texts.map((text) => MEANING[kind](text.slice(0, LONGEST)));
  const guess = Math.ceil(input.join("").length / 3);
  if ((await spentUsd(db, now)) + costOf(MEANING.model, guess, 0) > limit) throw new AppError("ai_limit");

  const run = ai.run as unknown as (model: string, body: object, options: AiOptions) => Promise<unknown>;
  let answer: z.output<typeof reply> | null = null;
  try {
    const stop = AbortSignal.timeout(timeoutMs);
    const late = new Promise<never>((_, reject) => stop.addEventListener("abort", () => reject(new Error("late"))));
    const said = reply.safeParse(await Promise.race([run.call(ai, MEANING.model.id, { input, dimensions: MEANING.dimensions }, { signal: stop }), late]));
    if (said.success && said.data.data.length === texts.length) answer = said.data;
  } catch (error) {
    // On your own computer there is a connection, but nothing behind it.
    if (error instanceof Error && /needs to be run remotely/i.test(error.message)) throw new AppError("ai_off");
    // Its message could repeat our text, so only our own code goes on, below.
  }
  const tokens = answer?.usage?.prompt_tokens ?? guess;
  await db.insert(aiRuns).values({ id: newId(), module: "voices", model: MEANING.model.id, tokensIn: tokens, tokensOut: 0, costEstimate: costOf(MEANING.model, tokens, 0), status: answer ? "ok" : "failed", createdAt: now });
  if (!answer) throw new AppError("ai_unavailable");
  return answer.data.map(({ embedding }) => embedding);
}
