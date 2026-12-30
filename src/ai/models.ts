// Which model does which job, and what it costs. No other file names a model.
// Prices are US dollars per million tokens, from
// https://developers.cloudflare.com/workers-ai/platform/pricing/ on December 29, 2026.
import type { AiJob } from "./index.ts";

export type Model = { id: string; usdPerMillionIn: number; usdPerMillionOut: number };

const GPT_OSS: Model = { id: "@cf/openai/gpt-oss-120b", usdPerMillionIn: 0.35, usdPerMillionOut: 0.75 };
const QWEN: Model = { id: "@cf/qwen/qwen3.8-27b", usdPerMillionIn: 0.45, usdPerMillionOut: 3.2 };

export type JobSettings = {
  model: Model;
  /** Used when the first one is down or answers too slowly. */
  fallback: Model;
  /** Both models think first, and that counts too. Too low a cap gives an empty answer. */
  maxTokens: number;
  timeoutMs: number;
};
export const JOBS: Record<AiJob, JobSettings> = {
  "ask.plan": { model: GPT_OSS, fallback: QWEN, maxTokens: 2_000, timeoutMs: 20_000 },
  "ask.write": { model: GPT_OSS, fallback: QWEN, maxTokens: 2_500, timeoutMs: 25_000 },
  "brain.suggest": { model: GPT_OSS, fallback: QWEN, maxTokens: 6_000, timeoutMs: 60_000 },
};

export const costOf = (model: Model, tokensIn: number, tokensOut: number): number =>
  (tokensIn * model.usdPerMillionIn + tokensOut * model.usdPerMillionOut) / 1_000_000;
