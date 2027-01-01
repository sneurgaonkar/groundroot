// What the Playbook's own kinds of facts hold, and what may be said outside.
// The screens use the same rules, so this file must not touch the database.
import { z } from "zod";

/** From the boldest to the most cautious. When two facts disagree, the one further down the list shows. */
export const FEATURE_STATES = ["live", "coming", "planned", "not_sure", "not_offered"] as const;
export type FeatureState = (typeof FEATURE_STATES)[number];
export const STATE_NAMES: Record<FeatureState, string> = { live: "Live", coming: "Coming", planned: "Planned", not_sure: "Not sure", not_offered: "Not offered" };
export const RULE_KINDS = ["story", "use", "avoid", "undecided"] as const;

const line = (max: number) => z.string().min(1, "Fill this in.").max(max, `Use ${max} characters or fewer.`);
/** The details of each kind. A name that isn't here is refused, so that the pages never miss one. */
export const PLAYBOOK = {
  feature: z.strictObject({
    state: z.enum(FEATURE_STATES, "Choose one of the five states."),
    /** What people call it. Two facts with the same name are about the same feature. */
    name: line(100).optional(),
    part: line(60).optional(), demo: line(1000).optional(),
    expected: z.iso.date("Choose a date.").optional(),
  }),
  buyer_question: z.strictObject({ question: line(300), topic: line(60).optional(), open: line(600).optional() }),
  message_rule: z.strictObject({ kind: z.enum(RULE_KINDS, "Choose what kind of rule it is."), order: z.number("Enter a number.").int("Enter a whole number.").min(1, "Start with 1.").max(99, "Use 99 or less.").optional(), instead: line(300).optional() }),
};
export type PlaybookType = keyof typeof PLAYBOOK;
export const isPlaybookType = (type: string): type is PlaybookType => Object.hasOwn(PLAYBOOK, type);

/** The lists on a competitor's card. They are details of an ordinary competitor fact. */
export const CARD_LISTS = ["good_at", "stops", "our_edge", "not_an_edge", "ask_them"] as const;

/** Numbers show these to everyone, so they can't be kept inside. */
export const alwaysPublic = (type: string): boolean => type === "definition" || type === "target";

type Told = { key: string; type: string; valueJson: unknown };
const detail = (value: unknown, name: string): unknown => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>)[name] : undefined);
export const textOf = (value: unknown, name: string): string | null => { const found = detail(value, name); return typeof found === "string" && found !== "" ? found : null; };
/** What a fact is about: its detail "name", or else the short name in its key. */
export const subjectOf = ({ key, valueJson }: Pick<Told, "key" | "valueJson">): string => (textOf(valueJson, "name") ?? key.slice(key.indexOf(".") + 1).replaceAll("_", " ")).trim().toLowerCase();

/** A state we don't know, such as one from a later version, counts as "not sure". */
export const stateOf = (value: unknown): FeatureState => { const found = z.enum(FEATURE_STATES).safeParse(detail(value, "state")); return found.success ? found.data : "not_sure"; };
export const moreCautious = (a: FeatureState, b: FeatureState): FeatureState => (FEATURE_STATES.indexOf(a) >= FEATURE_STATES.indexOf(b) ? a : b);
/** The state to show for each feature, by its subject: the most cautious that any of these facts gives. */
export function statesOf(facts: readonly Told[]): Map<string, FeatureState> {
  const states = new Map<string, FeatureState>();
  for (const fact of facts) {
    if (fact.type !== "feature") continue;
    const subject = subjectOf(fact), state = stateOf(fact.valueJson), known = states.get(subject);
    states.set(subject, known ? moreCautious(known, state) : state);
  }
  return states;
}

/** Details that are for the team only: how to show a feature, what is still open, and everything a competitor's card adds. */
export const TEAM_DETAILS: readonly string[] = ["demo", "open", ...CARD_LISTS];
/**
 * What of a fact may leave the team: nothing of an internal one, and if there
 * is a line to say, only that line, because the statement then holds our notes.
 * An answer to a buyer's question without a line isn't ready to be said at all.
 */
export function outside<T extends Told & { statement: string; audience: "public" | "internal"; sayLine: string | null }>(fact: T): T | null {
  if (fact.audience === "internal" || (fact.type === "buyer_question" && !fact.sayLine)) return null;
  const value = fact.valueJson, plain = value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter(([name]) => !TEAM_DETAILS.includes(name))) : value;
  return { ...fact, statement: fact.sayLine ?? fact.statement, valueJson: plain as T["valueJson"] };
}

/** May a text for buyers be written from it? A feature has to be live, and something undecided is nobody's message yet. */
export const mayBeWritten = (fact: Told & { state?: FeatureState }): boolean =>
  fact.type === "feature" ? fact.state === "live" : !(fact.type === "message_rule" && detail(fact.valueJson, "kind") === "undecided");
