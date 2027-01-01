// What asking is likely to cost, before an owner switches it on. The provider
// sends the bill, so this can only be a range. It is the range of public prices
// on December 30, 2026, in US dollars: a search of the web costs $0.01, and a
// million tokens cost from $0.10 (in) and $0.50 (out) for the smallest model to
// $10 and $50 for the largest. What a search finds is counted as tokens in.
// https://platform.openai.com/docs/pricing
// https://platform.claude.com/docs/en/about-claude/pricing
// https://docs.perplexity.ai/docs/getting-started/pricing
import { MOST_SEARCHES, MOST_TOKENS_OUT } from "../connectors/index.ts";

export const PRICES_FROM = "2026-12-30";
const SEARCH = 0.01;
const LOW = { searches: 1, tokensIn: 2_000, tokensOut: 500, usdIn: 0.1, usdOut: 0.5 };
const HIGH = { searches: MOST_SEARCHES, tokensIn: 20_000, tokensOut: MOST_TOKENS_OUT, usdIn: 10, usdOut: 50 };
export const usdOf = ({ searches, tokensIn, tokensOut, usdIn, usdOut }: typeof LOW): number => searches * SEARCH + (tokensIn * usdIn + tokensOut * usdOut) / 1_000_000;

/** For one month and one provider. */
export const likelyCost = (questions: number): { lowUsd: number; highUsd: number } => ({ lowUsd: questions * usdOf(LOW), highUsd: questions * usdOf(HIGH) });
/** The most that what was used can have cost, at the highest price. */
export const atMost = (used: { searches: number; tokensIn: number; tokensOut: number }): number => usdOf({ ...HIGH, ...used });
export const MOST_FOR_ONE = usdOf(HIGH);
