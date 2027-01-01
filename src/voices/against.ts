// What customers say against what the company says. Every night the AI looks at
// the last 30 days of quotes and may only point: this quote doesn't fit that
// fact. Code counts the companies, and three of them make it a question for a
// person. Nothing here changes a fact.
import { and, eq, notInArray } from "drizzle-orm";
import { z } from "zod";
import { askModel, type AskModel } from "../ai/index.ts";
import { openDecision, type DecisionOption } from "../brain/decisions.ts";
import { unsafe } from "../ask/words.ts";
import { formatDay, localDay } from "../core/dates.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { facts, SAMPLE_PREFIX, type Json } from "../db/schema.ts";
import { companiesIn, heardFrom, onlySampleHeard } from "../metrics/voices.ts";
import { PROMISE } from "./topics.ts";

const DAYS = 30;
const COMPANIES = 3;
/** After quotes were added, it looks on this many nights, so that one night without AI doesn't lose them. */
const NIGHTS = 3;
const DAY_MS = 24 * 60 * 60_000;
const MOST_FACTS = 100;
const MOST_QUOTES = 200;
/** Someone who talks a lot can't push the others out. */
const PER_COMPANY = 5;
const SHOWN = 5;

export const againstSchema = z.object({ against: z.array(z.object({ fact: z.string().max(10), quotes: z.array(z.string().max(10)).max(MOST_QUOTES) })).max(20) });
export const AGAINST_RULES = `You compare what customers said on calls with what a company holds to be true about itself.

"facts" are the company's approved facts. "quotes" are customers' own words from the last weeks.
Return a list "against". Each item names one fact by its id and the ids of the quotes that say that this fact is NOT true for that customer.

- A quote belongs there only if the fact and the quote can't both be right for that customer. For a fact "Setup takes a day", the quote "It took us three weeks to get going" does.
- A question, a wish, a complaint about something else, or a word they share is not enough.
- A customer who prefers another company, finds a price high or tells what a competitor offers doesn't make a fact wrong, unless the fact says otherwise.
- Leave out facts that no quote speaks against. An empty list is a good and common answer.
- Never write anyone's words. Only ids.`;

type Quote = { id: string; company_id: string; company: string; text: string; started_at: number };

const FROM = `FROM quotes q JOIN companies co ON co.id = q.company_id LEFT JOIN utterances u ON u.id = q.utterance_id JOIN calls c ON c.id = coalesce(q.call_id, u.call_id)
  WHERE q.topic <> '${PROMISE}' AND c.consent_confirmed = 1 AND coalesce(u.is_customer, 1) = 1`;
const HALF = (isSample: boolean) => `AND (q.id GLOB '${SAMPLE_PREFIX}*') = ${isSample ? 1 : 0}`;

/** Returns how many facts have become a question, new or not. */
export async function checkFactsAgainstCalls({ env, db, workspace: { timeZone }, now, ask = askModel, timeoutMs }: { env: Env; db: Db; workspace: Pick<Workspace, "timeZone">; now: Date; ask?: AskModel; timeoutMs?: number }): Promise<number> {
  const since = now.getTime() - DAYS * DAY_MS;
  const half = HALF(await onlySampleHeard(db));
  const isNew = await env.DB.prepare(`SELECT 1 AS ok ${FROM} ${half} AND c.started_at >= ?1 AND q.created_at >= ?2 LIMIT 1`).bind(since, now.getTime() - NIGHTS * DAY_MS).first("ok");
  if (!isNew) return 0;
  const { results } = await env.DB.prepare(`SELECT id, company_id, company, text, started_at FROM (
      SELECT q.id, q.company_id, co.name AS company, q.text, c.started_at, row_number() OVER (PARTITION BY q.company_id ORDER BY c.started_at DESC, q.id) AS place ${FROM} ${half} AND c.started_at >= ?1 AND c.started_at <= ?4)
    WHERE place <= ?2 ORDER BY place, started_at DESC, id LIMIT ?3`).bind(since, PER_COMPANY, MOST_QUOTES, now.getTime()).all<Quote>();
  const said = results.filter((quote) => !unsafe(quote.text));
  // What the Playbook adds is how we talk, not what is true for a customer. A fact and what speaks against it are both real, or both of the sample company.
  const approved = await db.select({ id: facts.id, key: facts.key, statement: facts.statement }).from(facts).where(and(eq(facts.status, "approved"), eq(facts.audience, "public"), notInArray(facts.type, ["feature", "buyer_question", "message_rule"]), heardFrom(facts.id))).orderBy(facts.key).limit(MOST_FACTS);
  if (approved.length === 0 || companiesIn(said.map((quote) => quote.company_id)) < COMPANIES) return 0;

  const { against } = await ask({ env, db, now, timeoutMs }, {
    job: "voices.against", module: "voices", instruction: AGAINST_RULES, schema: againstSchema,
    material: { facts: approved.map(({ statement }, i) => ({ id: `f${i + 1}`, says: statement })), quotes: said.map(({ text }, i) => ({ id: `q${i + 1}`, said: text.slice(0, 1_000) })) },
  });
  let opened = 0;
  for (const [i, fact] of approved.entries()) {
    const pointed = new Set(against.filter((one) => one.fact === `f${i + 1}`).flatMap((one) => one.quotes));
    const quotes = said.filter((_, n) => pointed.has(`q${n + 1}`));
    const count = companiesIn(quotes.map((quote) => quote.company_id));
    if (count < COMPANIES) continue;
    const heard = new Set<string>();
    const [first, again] = [quotes.filter(({ company_id: id }) => !heard.has(id) && heard.add(id)), quotes];
    const options: [DecisionOption, DecisionOption] = [
      { label: "Yes, it's still right", detail: "Then it may be worth saying it more clearly to customers." },
      { label: "No, stop using it", detail: "If only the wording is out of date, edit the fact instead. That answers this too.", effects: [{ do: "retire", factId: fact.id, key: fact.key }] },
    ];
    await openDecision(db, {
      kind: "customers", about: `${fact.key}:customers:${fact.id}`,
      question: `${count} companies said something on calls in the last ${DAYS} days that doesn't fit this fact. Is it still right?`,
      optionA: options[0] as Json, optionB: options[1] as Json,
      // Only where the words are. They are read again whenever the question is shown, so a deleted call takes them along.
      evidence: [{ label: "The fact", text: fact.statement }, ...[...new Set([...first, ...again])].slice(0, SHOWN).map((quote) => ({ label: `${quote.company}, ${formatDay(localDay(new Date(quote.started_at), timeZone))}`, quote: quote.id }))],
    });
    opened++;
  }
  return opened;
}
