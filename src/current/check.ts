// What the AI may suggest, and everything that code checks before a person sees
// it. The AI points at lines. Code looks the words up, decides who said them
// and what someone in that place can know, and drops the rest.
import { z } from "zod";
import { NUMBERS, verify } from "../ai/verify.ts";
import { unsafe } from "../ask/words.ts";
import { FEATURE_STATES, stateOf, subjectOf, type FeatureState } from "../brain/playbook.ts";
import type { FactValue } from "../brain/values.ts";
import { factKey } from "../core/contract.ts";
import type { Item, Known, Ref, Speaker } from "./gather.ts";

// What counts as a lead, the targets and how we write aren't learned from what someone says.
export const TYPES = ["company", "product", "ideal_customer", "persona", "positioning", "price", "competitor", "proof", "feature", "buyer_question"] as const;
type Type = (typeof TYPES)[number];
/** An empty text where there is nothing to say means the same as null. It must not cost the whole answer. */
const orNothing = (longest: number) => z.string().trim().max(longest).nullable().transform((text) => text || null);
export const currentSchema = z.object({
  changes: z.array(z.object({
    kind: z.enum(["new", "edit", "retire", "conflict"]),
    fact: orNothing(10).describe("The id of the fact it is about, such as \"f3\". Null for a new one."),
    type: z.enum(TYPES),
    name: z.string().trim().max(60).describe("Two to four plain words that name the fact."),
    statement: z.string().trim().min(1).max(400).describe("The fact as it would read now, in one plain sentence."),
    state: z.enum(FEATURE_STATES).nullable().describe("Only for a feature."),
    question: orNothing(300).describe("Only for a buyer question: the question as a buyer asks it."),
    lines: z.array(z.object({ n: z.number().int(), quote: z.string().min(1).max(600) })).min(1).max(3),
  })).max(20),
});
type Raw = z.output<typeof currentSchema>["changes"][number];

export const CURRENT_RULES = `You help a small company keep its list of facts up to date.

You get "facts", which a company holds to be true about itself, and "lines", which are new: what was said on calls, notes, and changes on the company's own website. Return a list "changes" of what a person should look at, because a fact may need to change.

- "new": the lines state something lasting that no fact says. "edit": they add to a fact or bring it up to date. "retire": they say that a fact is over. "conflict": a fact and a line can't both be right. When "sales", "team" or a "customer" says something that a fact rules out, it is always a "conflict", also when it is newer.
- Edit a fact only if the line is about the very same thing. Otherwise the change is "new".
- Give each change the exact words that say it, copied letter by letter from the line, at least four words, with the line's number "n".
- "statement" says only what those words say, together with what the fact said before. Add no number, name or claim of your own.
- "who" says who spoke. A "customer" can tell what they ask, need, or were told or offered by a competitor, and not what the company sells or charges. "sales" and "team" can't say that a feature is ready. "product" can.
- What sales or the team see again and again counts as lasting: who joins the calls, who decides, what buyers keep asking.
- Leave out rumors, guesses, wishes, jokes, plans that nobody decided, promises to one customer, and what one customer's own company does.
- Leave out what a fact already says, also in other words.
- A buyer question is one that any buyer could ask, not one about their own order. Notes and the website don't ask questions, so nothing from there belongs to a buyer_question.
- Never write a person's name or a customer's name.
- Most days nothing changes. An empty list is a good and common answer.
- Go through the lines one time, decide about each, and answer.

Each change has all of these fields:
"kind": one of the four above. "fact": the id of the fact it is about, or null for "new". "type": the type of that fact, or for "new" the one that fits: ${TYPES.join(", ")}.
"name": two to four plain words that name the fact. "statement": the whole fact as it should read from now on, in one plain sentence, without saying what it was before.
"state": for a feature one of ${FEATURE_STATES.join(", ")}, otherwise null. "question": for a buyer_question the question as a buyer asks it, otherwise null.
"lines": a list of {"n": the line's number, "quote": the exact words}.

An example from a bakery. A fact {"id": "f2", "type": "product", "says": "We bake six kinds of bread."} and the lines {"n": 1, "who": "product", "text": "From today we also bake rye, so that makes seven kinds."} and {"n": 2, "who": "customer", "text": "Could you deliver before the shop opens?"} give:
{"changes": [{"kind": "edit", "fact": "f2", "type": "product", "name": "kinds of bread", "statement": "We bake seven kinds of bread, and rye is one of them.", "state": null, "question": null, "lines": [{"n": 1, "quote": "From today we also bake rye, so that makes seven kinds"}]}, {"kind": "new", "fact": null, "type": "buyer_question", "name": "early delivery", "statement": "Buyers ask for a delivery before they open.", "state": null, "question": "Do you deliver before opening time?", "lines": [{"n": 2, "quote": "Could you deliver before the shop opens?"}]}]}`;

/** What someone in this place can know. Anything else they say is hearsay. */
const CAN_SAY: Record<Speaker, readonly Type[]> = {
  product: TYPES, website: ["company", "product", "positioning", "price", "competitor", "proof"], record: ["company", "positioning", "price", "competitor"],
  sales: ["buyer_question", "competitor", "persona", "ideal_customer"], team: ["buyer_question", "competitor", "persona", "ideal_customer"], customer: ["buyer_question", "competitor", "persona", "ideal_customer"],
};
/** Someone who can't change a fact can still show that it is in doubt. A feature's state and what customers think of us aren't among it. */
const CAN_DOUBT: Record<Speaker, readonly Type[]> = {
  product: TYPES, website: TYPES, record: TYPES,
  sales: ["company", "product", "ideal_customer", "persona", "positioning", "price", "competitor", "proof"], team: ["company", "product", "ideal_customer", "persona", "positioning", "price", "competitor", "proof"], customer: ["competitor"],
};
const HEARSAY = /\b(?:i (?:think|guess|believe|heard|assume|suppose)|i'm not sure|not sure|maybe|perhaps|might|may be|probably|possibly|apparently|supposedly|allegedly|rumou?rs?|(?:someone|somebody|they|people|he|she) (?:said|told|says|say|heard)|word is|sounds like|hopefully|i hope|i wish|if we|would be (?:nice|great)|kidding|joking)\b/i;
const IS_LIVE = /\b(?:live|launched|shipped|released|rolled out|available|out now|works? now|in use|everyone (?:has|can)|turned on)\b/i;
const NOT_LIVE = /\b(?:not|isn't|aren't|won't|never|until|once|when|soon|will be|going to be|almost|nearly|before)\b/i;

const plain = (text: string) => text.normalize("NFKC").replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, "\"").replace(/\s+/g, " ").trim();
const DIGITS = /\d+(?:[.,]\d+)*/g;
const numbersIn = (text: string): string[] => {
  const low = text.toLowerCase();
  return [...(low.match(DIGITS) ?? []), ...NUMBERS.flatMap((one) => low.match(new RegExp(one.source, "g")) ?? [])];
};
const SMALL = new Set("a an and are as at be by for from has have in is it its of on or our so than that the their them they this to us we with you your can will was were not no do does".split(" "));
const wordsOf = (text: string): Set<string> => new Set(plain(text).toLowerCase().split(/[^\p{L}\p{N}$%]+/u).filter((word) => word.length > 0 && !SMALL.has(word)).map((word) => word.replace(/(?:ing|ed|es|s)$/, "")));
/** How much two sentences share, from 0 to 1. The AI finds other words for the same idea each night. */
export function alike(a: string, b: string): number {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  const both = [...x].filter((word) => y.has(word)).length;
  // "$9" and "$10" are one word apart and a different idea.
  return numbersIn(a).toSorted().join() !== numbersIn(b).toSorted().join() ? 0 : both / Math.max(1, x.size + y.size - both);
}
export const SAME = 0.6;

/** What is saved in change_json. */
export const savedChange = z.object({ key: z.string(), type: z.string(), statement: z.string(), value: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number(), z.boolean()]))])).nullable() });
export type Change = { kind: "new" | "edit" | "retire"; factId: string | null; change: { key: string; type: Type; statement: string; value: FactValue | null }; evidence: Ref[]; saidBy: Speaker };
export type Doubt = { fact: Known; statement: string; evidence: Ref[]; saidBy: Speaker };
/** Ideas from before, whatever became of them, and drafts. */
export type Idea = { factId: string | null; type: string; kind: string; statement: string; state: FeatureState | null; refs: string[] };
export const refOf = (ref: Ref): string => ("url" in ref ? `${ref.url} ${ref.quote}` : Object.values(ref)[0]!);
export type Dropped = "quote" | "speaker" | "hearsay" | "words" | "known" | "before" | "unfit";

export function checkChange(raw: Raw, { items, facts, ideas }: { items: readonly (Item & { n: number })[]; facts: readonly (Known & { ref: string })[]; ideas: readonly Idea[] }): Change | Doubt | Dropped {
  const pointed = raw.lines.flatMap(({ n, quote }) => {
    const item = items.find((one) => one.n === n), said = plain(quote);
    const there = item && plain(item.text).includes(said) && (said.split(" ").length >= 4 || said === plain(item.text));
    return there ? [{ ...item, quote: said }] : [];
  });
  if (pointed.length === 0 || pointed.length < raw.lines.length) return "quote";
  const who = pointed[0]!.who;
  if (pointed.some((one) => one.who !== who)) return "speaker";
  // The whole line counts: "I heard that ..." may stand just before the words it quoted.
  if (pointed.some((one) => HEARSAY.test(plain(one.text)))) return "hearsay";

  const name = raw.name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60).replace(/_+$/, "");
  const key = `${raw.type}.${name}`;
  const pointedAt = raw.fact === null ? undefined : facts.find((one) => one.ref === raw.fact && one.type === raw.type);
  if (raw.fact !== null && !pointedAt) return "unfit";
  const fact = pointedAt ?? facts.find((one) => one.status === "approved" && (one.key === key || (raw.type === "feature" && one.type === "feature" && subjectOf(one) === raw.name.trim().toLowerCase())));
  if (!fact && (raw.kind !== "new" || !factKey.safeParse(key).success)) return "unfit";

  const statement = plain(raw.statement), said = pointed.map((one) => one.text).join("\n");
  const before = fact?.statement ?? "";
  const allowed = new Set(numbersIn(`${plain(said)}\n${before}`));
  // Its own check lets no number through, because elsewhere code fills them in. Here each one has to stand in what was said.
  // It takes "$" and "%" for stray marks, for the same reason.
  const problems = verify(statement.replace(/[$%]/g, ""), { facts: {}, changes: {}, quotes: { q1: { company: "", text: `${said}\n${before}\n${facts.map((one) => one.statement).join("\n")}` } } }, { grades: ["shown", "said", "same_time"] });
  if (unsafe(statement) || unsafe(raw.question ?? "") || numbersIn(statement).some((number) => !allowed.has(number)) || problems.some(({ code }) => ["empty", "hidden_text", "odd_characters", "unknown_id", "unknown_name", "link"].includes(code))) return "words";
  const evidence = [...new Map(pointed.map(({ ref }) => [refOf(ref), ref])).values()];

  let state: FeatureState | null = null;
  if (raw.type === "feature") {
    state = raw.state ?? (fact ? stateOf(fact.valueJson) : "not_sure");
    const quoted = pointed.map((one) => one.quote).join(" ");
    if (state === "live" && !(fact && stateOf(fact.valueJson) === "live") && (!IS_LIVE.test(quoted) || NOT_LIVE.test(quoted))) return "words";
  }
  const sameState = state === null || (fact !== undefined && state === stateOf(fact.valueJson));
  if (raw.kind !== "retire") {
    if (fact && sameState && alike(statement, fact.statement) >= 0.9) return "known";
    if (facts.some((one) => one.type === raw.type && one !== fact && alike(statement, one.statement) >= SAME && (raw.state === null || state === stateOf(one.valueJson)))) return "known";
  }
  if (fact?.status === "draft") return "known"; // Someone is looking at it already.
  const refs = evidence.map(refOf);
  const isBefore = ideas.some((idea) => idea.type === raw.type && idea.factId === (fact?.id ?? null) && idea.state === state
    && ((idea.kind === raw.kind && idea.refs.some((ref) => refs.includes(ref))) || alike(statement, idea.statement) >= SAME));
  if (isBefore) return "before";

  // Another number for the same thing is a contradiction, whatever the AI calls it. Only who makes the product can bring a new one.
  const swaps = fact !== undefined && numbersIn(before).some((number) => !numbersIn(statement).includes(number)) && numbersIn(statement).some((number) => !numbersIn(before).includes(number));
  if (fact && raw.kind !== "retire" && (raw.kind === "conflict" || (swaps && !(who === "product" && raw.type !== "price")))) {
    return CAN_DOUBT[who].includes(raw.type) ? { fact, statement, evidence, saidBy: who } : "speaker";
  }
  if (!CAN_SAY[who].includes(raw.type)) return "speaker";
  if (raw.kind === "retire") return { kind: "retire", factId: fact!.id, change: { key: fact!.key, type: raw.type, statement: fact!.statement, value: (fact!.valueJson ?? null) as FactValue | null }, evidence, saidBy: who };
  if (raw.type === "buyer_question" && !fact && !raw.question) return "unfit";
  const old = (fact?.valueJson ?? null) as FactValue | null;
  const value: FactValue | null = raw.type === "feature" ? { ...old, state: state! }
    : raw.type === "buyer_question" ? { ...old, question: old?.question ?? plain(raw.question!) }
    : raw.type === "competitor" && !old ? { name: raw.name.trim() } : old;
  return { kind: fact ? "edit" : "new", factId: fact?.id ?? null, change: { key: fact?.key ?? key, type: raw.type, statement, value }, evidence, saidBy: who };
}
/** Of the fact and the change, so that saving it twice saves it once. */
export async function printOf({ kind, factId, change }: Change): Promise<string> {
  const text = JSON.stringify([kind, factId ?? change.key, [...wordsOf(change.statement)].toSorted(), change.type === "feature" ? stateOf(change.value) : null]);
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].slice(0, 16).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
