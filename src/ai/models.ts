// Which model does which job, and what it costs. No other file names a model.
// Prices are US dollars per million tokens, from
// https://developers.cloudflare.com/workers-ai/platform/pricing/ on December 30, 2026.
import type { AiJob } from "./index.ts";

export type Model = { id: string; usdPerMillionIn: number; usdPerMillionOut: number };

const GPT_OSS: Model = { id: "@cf/openai/gpt-oss-120b", usdPerMillionIn: 0.35, usdPerMillionOut: 0.75 };
/**
 * The best of three in our evals, and the fastest. It needs the Workers Paid
 * plan and allows 20 requests a minute, so the other one, which has neither
 * limit, steps in. https://developers.cloudflare.com/workers-ai/platform/limits/
 */
const DEEPSEEK: Model = { id: "@cf/deepseek-ai/deepseek-v4.1-flash-1214", usdPerMillionIn: 0.3, usdPerMillionOut: 1.2 };

export type JobSettings = {
  model: Model;
  /** Used when the first one is down or answers too slowly. */
  fallback: Model;
  /** Both models think first, and that counts too. Too low a cap gives an empty answer. */
  maxTokens: number;
  timeoutMs: number;
  /**
   * How long it thinks, if not as long as it likes. Both models know this setting.
   * https://developers.cloudflare.com/changelog/post/2026-12-14-deepseek-v4.1-flash-1214-workers-ai/
   */
  effort?: "low";
};
export const JOBS: Record<AiJob, JobSettings> = {
  "ask.plan": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 2_000, timeoutMs: 20_000 },
  "ask.write": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 2_500, timeoutMs: 25_000 },
  // In the background, up to five pages at a time.
  "brain.learn": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 16_000, timeoutMs: 180_000, effort: "low" },
  "brain.who": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 2_000, timeoutMs: 30_000, effort: "low" },
  // At night, with nobody waiting.
  "brain.current": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 14_000, timeoutMs: 150_000 },
  // Someone is looking at a form meanwhile, and can type the names too.
  "connections.names": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 2_000, timeoutMs: 15_000 },
  // These run at night, or while someone watches a page that says it takes a moment.
  "voices.read": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 6_000, timeoutMs: 60_000 },
  "voices.against": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 6_000, timeoutMs: 60_000 },
  // Someone pressed a button and waits. A whole call goes in at once.
  "calls.write_up": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 6_000, timeoutMs: 60_000, effort: "low" },
  // One answer at a time, at night.
  "answers.against": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 4_000, timeoutMs: 60_000 },
  // Five findings in one answer, with nobody waiting for it on a screen.
  "review.write": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 12_000, timeoutMs: 180_000 },
  "accounts.brief": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 4_000, timeoutMs: 45_000 },
  // Left alone, it wrote each draft several times in its head and ran out of room for one in three.
  "write.draft": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 6_000, timeoutMs: 60_000, effort: "low" },
  // One page at a time, and all it does is point.
  "links.pick": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 3_000, timeoutMs: 45_000, effort: "low" },
  // At night, for one company at a time, and all it does is point.
  "news.pick": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 3_000, timeoutMs: 45_000, effort: "low" },
  // Two of these run side by side, with a person waiting.
  "write.review": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 5_000, timeoutMs: 45_000, effort: "low" },
  "signals.tell": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 3_000, timeoutMs: 45_000 },
  // Two sentences. Left alone, it once used all its room to think about them.
  "reports.reason": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 3_000, timeoutMs: 45_000, effort: "low" },
  // Someone wrote what they want, and waits for the form to open.
  "automations.say": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 2_500, timeoutMs: 25_000 },
  // By itself, a few minutes after the hour. Each run does the first once and then the second.
  "automations.plan": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 2_500, timeoutMs: 30_000 },
  "automations.write": { model: DEEPSEEK, fallback: GPT_OSS, maxTokens: 3_500, timeoutMs: 45_000 },
};

/**
 * Search by meaning: turns a text into numbers that lie close together when two texts mean the same.
 * `dimensions` is fixed when an index is made, so another size needs a new index name in wrangler.jsonc
 * and in scripts/deploy.mjs. Raise `version` after any change here, and every text is done again at night.
 * https://developers.cloudflare.com/workers-ai/models/embeddinggemma-2/
 */
export const MEANING = {
  model: { id: "@cf/google/embeddinggemma-2", usdPerMillionIn: 0.0017, usdPerMillionOut: 0 } satisfies Model,
  dimensions: 256, version: 1,
  // The model's own page gives these beginnings for search.
  question: (text: string) => `task: search result | query: ${text}`,
  answer: (text: string) => `title: none | text: ${text}`,
  /**
   * Below this, two texts only share a language. Measured on December 30, 2026 with the sample's 95 different customer
   * lines: "pizza toppings" and other nonsense reached 0.67, unrelated lines about 0.76, and good matches 0.77 to 0.87.
   */
  closeEnough: 0.77,
};

export const costOf = (model: Model, tokensIn: number, tokensOut: number): number =>
  (tokensIn * model.usdPerMillionIn + tokensOut * model.usdPerMillionOut) / 1_000_000;
