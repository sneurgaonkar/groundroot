// Which sentences of a team chat are worth keeping: the ones that say something
// about a feature, or repeat what a buyer asked. Code decides, from the approved
// facts and the words below, so nothing else of a channel is ever saved.
import { and, eq, inArray } from "drizzle-orm";
import { unsafe } from "../ask/words.ts";
import { subjectOf } from "../brain/playbook.ts";
import type { Db } from "../db/index.ts";
import { facts } from "../db/schema.ts";

/** What can happen to a feature. */
const CHANGES = /\b(?:live|launch(?:ed|es|ing)?|ship(?:ped|s|ping)?|releas(?:e|ed|es|ing)|roll(?:ed|ing)? out|rollout|available|beta|general availability|deprecat(?:ed|es|ing)|sunset(?:ting)?|retir(?:ed|es|ing)|remov(?:ed|es|ing)|discontinued|turned (?:on|off)|roadmap|planned|coming|delayed|postponed|moved to|supports?|supported|works? with|no longer|limits?|pric(?:e|es|ing)|costs?|plans?|tiers?|included)\b/i;
const THING = /\b(?:features?|integrations?|modules?|products?|versions?|apps?|api|add-ons?|plans?|connectors?)\b/i;
const NEWS = /\b(?:live|launched|shipped|released|rolled out|available|deprecated|sunset|retired|discontinued|no longer|turned (?:on|off)|delayed|postponed)\b/i;
const BUYER = /\b(?:customers?|prospects?|buyers?|leads?|clients?|champions?|evaluators?)\b/i;
const ASKS = /\b(?:ask(?:s|ed|ing)?|want(?:s|ed)? to know|wonder(?:s|ed|ing)?|questions?|objections?|request(?:s|ed)?|concerns?|worr(?:y|ies|ied)|need(?:s|ed)?)\b/i;

const LONGEST = 500;
const MOST_PER_MESSAGE = 5;
const plain = (text: string) => text.normalize("NFKC").toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, " ").trim();
const sentencesOf = (text: string): string[] => text.split(/\n+|(?<=[.!?])\s+/).map((one) => one.replace(/^[\s>•*-]+/, "").replaceAll(/\s+/g, " ").trim());

/** `names`: what approved facts call features, products and competitors. */
export function pickSentences(text: string, names: readonly string[]): string[] {
  const known = names.map(plain).filter((name) => name.length >= 3);
  return sentencesOf(text).filter((one) => {
    // Too short to prove anything, too long for a sentence, or with an address, a phone number or an order to the AI in it.
    if (one.split(" ").length < 4 || one.length > LONGEST || unsafe(one)) return false;
    const words = ` ${plain(one)} `;
    return (known.some((name) => words.includes(` ${name} `) || words.includes(` ${name}s `)) && CHANGES.test(one)) || (THING.test(one) && NEWS.test(one)) || (BUYER.test(one) && ASKS.test(one));
  }).slice(0, MOST_PER_MESSAGE);
}

/** Internal facts help to choose here too: nothing of a fact is saved or shown, only the team's own sentence. */
export async function pickerFor(db: Db): Promise<(text: string) => string[]> {
  const rows = await db.select({ key: facts.key, valueJson: facts.valueJson }).from(facts).where(and(eq(facts.status, "approved"), inArray(facts.type, ["feature", "product", "competitor"]))).limit(400);
  const names = rows.map(subjectOf);
  return (text) => pickSentences(text, names);
}
