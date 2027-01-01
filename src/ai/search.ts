// The only door to a web search. What leaves is a few public words that code
// put together, and what comes back is used for one thing: to know which pages
// to open. Cloudflare passes the words to Linkup. Its terms, like those of the
// other two that Cloudflare offers, don't let a customer keep the results
// (read on January 1, 2027), so nothing but the addresses is looked at here,
// and Groundroot then reads each page itself, by its own rules.
// https://developers.cloudflare.com/web-search/how-to-use/
import { z } from "zod";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { aiRuns } from "../db/schema.ts";
import { connection, limitUsd, spentUsd } from "./limit.ts";

const PROVIDER = "linkup";
/** https://developers.cloudflare.com/web-search/providers/ on January 1, 2027. */
const USD = 0.005;
const WAIT_MS = 20_000;
const MOST_LETTERS = 200;

defineErrors({
  search_unpaid: { status: 409, what: "Cloudflare didn't search the web, because your account has no AI Gateway credits.", next: "To add them, open AI Gateway in Cloudflare and load credits. One setup uses about 6 cents. Then run this again." },
  search_failed: { status: 503, what: "The web search didn't answer.", next: "Try again in a few minutes." },
});

const results = z.object({ items: z.array(z.object({ url: z.string().max(2_000) })) });

export type SearchWeb = (ctx: { env: Env; db: Db; now?: Date }, query: string) => Promise<string[]>;
/** The addresses of up to ten pages, best first. */
export const searchWeb: SearchWeb = async ({ env, db, now = new Date() }, query) => {
  const ai = connection(env), limit = limitUsd(env);
  if (!ai || limit === 0) throw new AppError("ai_off");
  if ((await spentUsd(db, now)) + USD > limit) throw new AppError("ai_limit");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let answer: { status: number; body: unknown };
  try {
    const ask = ai.websearch({ gatewayId: "default", provider: PROVIDER, query: query.slice(0, MOST_LETTERS), limit: 10 } as Parameters<Ai["websearch"]>[0]);
    const response = await Promise.race([ask, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("late")), WAIT_MS); })]);
    answer = { status: response.status, body: response.ok ? await response.json() : (await response.body?.cancel(), null) };
  } catch {
    answer = { status: 0, body: null }; // Late, or no answer. Its message could repeat the words, so it is dropped.
  } finally {
    clearTimeout(timer);
  }
  const found = answer.status === 200 ? results.safeParse(answer.body).data : undefined;
  await db.insert(aiRuns).values({ id: newId(), module: "brain", model: `websearch/${PROVIDER}`, tokensIn: 0, tokensOut: 0, costEstimate: found ? USD : 0, status: found ? "ok" : "failed" });
  if (answer.status === 402) throw new AppError("search_unpaid");
  if (!found) throw new AppError("search_failed");
  return found.items.map(({ url }) => url);
};
