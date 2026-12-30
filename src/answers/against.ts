// What an AI model says about the company against what the company holds to be
// true. As in src/voices/against.ts, our own AI may only point: this sentence
// doesn't fit that fact. A person decides about each one. Only facts that are
// approved and public are compared, because the answer is public too.
import { and, eq, inArray, like, not, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { AskModel } from "../ai/index.ts";
import { unsafe } from "../ask/words.ts";
import type { Db } from "../db/index.ts";
import { aiAnswers, facts, SAMPLE_PREFIX } from "../db/schema.ts";
import { codeOf } from "../ops/errors.ts";
import { idFrom } from "../core/ids.ts";
import { aboutUs, companiesOf, type Company } from "./names.ts";
import { claims as claimsOf, type Claims } from "./store.ts";

const MOST_FACTS = 100;
export const againstSchema = z.object({ against: z.array(z.object({ sentence: z.string().max(10), fact: z.string().max(10) })).max(40) });
export const AGAINST_RULES = `You compare what an AI assistant wrote about a company with what the company holds to be true about itself.

"facts" are the company's approved facts. "sentences" are the assistant's words about the company, in their order.
Return a list "against". Each item names one sentence by its id and the one fact that it contradicts, by its id.

- A sentence belongs there only if it and the fact can't both be right. For a fact "Setup takes a day", the sentence "Expect to spend several weeks on setup" does.
- Something that no fact speaks about isn't wrong, only unknown. Leave it out.
- Fewer details, other words, praise or criticism are not a contradiction.
- An empty list is a good and common answer.
- Never write anyone's words. Only ids.`;

/** What isn't true for the public to read as a statement about the company: how we talk, and what we say about others. */
const LEFT_OUT = ["feature", "buyer_question", "message_rule", "competitor", "tone", "definition"] as const;
type Fact = { id: string; statement: string };
export const publicFacts = (db: Db): Promise<Fact[]> => db.select({ id: facts.id, statement: facts.statement }).from(facts)
  .where(and(eq(facts.status, "approved"), eq(facts.audience, "public"), notInArray(facts.type, [...LEFT_OUT]), not(like(facts.id, `${SAMPLE_PREFIX}%`)))).orderBy(facts.key).limit(MOST_FACTS);

export type Tools = { env: Env; db: Db; ask: AskModel; now: Date };
export async function compare({ env, db, ask, now }: Tools, text: string, companies: readonly Company[], approved: readonly Fact[]): Promise<Claims> {
  const all = aboutUs(text, companies);
  const said = all.filter((sentence) => !unsafe(sentence));
  const skipped = all.length - said.length;
  if (said.length === 0) return { checked: true, skipped, found: [] };
  const { against } = await ask({ env, db, now }, {
    job: "answers.against", module: "signals", instruction: AGAINST_RULES, schema: againstSchema,
    material: { facts: approved.map(({ statement }, i) => ({ id: `f${i + 1}`, says: statement })), sentences: said.map((sentence, i) => ({ id: `s${i + 1}`, says: sentence })) },
  });
  const found: Claims["found"] = [];
  for (const [i, sentence] of said.entries()) {
    const pointed = against.find((one) => one.sentence === `s${i + 1}` && approved.some((_, n) => one.fact === `f${n + 1}`));
    const fact = pointed && approved[Number(pointed.fact.slice(1)) - 1];
    if (fact) found.push({ id: (await idFrom("", sentence)).slice(0, 16), sentence, factId: fact.id, state: "open", by: null, at: null });
  }
  return { checked: true, skipped, found };
}

const AT_ONCE = 20;
/** The answers that weren't compared yet, the newest first. Without facts or without AI they wait, and the page says so. */
export async function compareWaiting(tools: Tools, until: () => boolean): Promise<{ done: string[]; code: string | null }> {
  const { db } = tools;
  const waiting = await db.select({ id: aiAnswers.id, answer: aiAnswers.answer }).from(aiAnswers)
    .where(and(sql`${aiAnswers.claimsJson} ->> '$.checked' = 0`, not(like(aiAnswers.id, `${SAMPLE_PREFIX}%`)))).orderBy(sql`${aiAnswers.askedAt} desc`).limit(200);
  const [approved, companies] = [await publicFacts(db), await companiesOf(db)];
  if (waiting.length === 0 || approved.length === 0) return { done: [], code: null };
  const done: string[] = [];
  let code: string | null = null;
  for (const { id, answer } of waiting) {
    if (until()) break;
    let result: Claims;
    try {
      result = claimsOf.parse(await compare(tools, answer, companies, approved));
    } catch (error) {
      code = codeOf(error);
      if (code === "ai_off" || code === "ai_limit") break; // the next one would fail too
      continue; // it stays unchecked, for the next night
    }
    await db.update(aiAnswers).set({ claimsJson: result }).where(and(eq(aiAnswers.id, id), sql`${aiAnswers.claimsJson} ->> '$.checked' = 0`));
    done.push(id);
  }
  return { done, code };
}

/** The words of the facts that claims point to, as long as they are still approved and public. */
export async function wordsOfFacts(db: Db, ids: readonly string[]): Promise<Map<string, Fact & { key: string }>> {
  const list = [...new Set(ids)], found = new Map<string, Fact & { key: string }>();
  for (let i = 0; i < list.length; i += AT_ONCE) for (const row of await db.select({ id: facts.id, key: facts.key, statement: facts.statement }).from(facts).where(and(inArray(facts.id, list.slice(i, i + AT_ONCE)), eq(facts.status, "approved"), eq(facts.audience, "public")))) found.set(row.id, row);
  return found;
}
