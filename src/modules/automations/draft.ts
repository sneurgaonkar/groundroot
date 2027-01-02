// A rule while someone works on it: numbers are text, a place can still be
// missing, and each row has a name that stays when another one goes.
import { canAsk, EVENTS, hasOwner, ONE_OF, type About, type Condition, type Move, type Place, type Rule, type Step, type When } from "../../core/api/automations.ts";
import { BY_ADDRESS } from "../../core/api/automations.ts";
import { textFor } from "../../automations/words.ts";
import { checkFields } from "../../web/api.ts";
import type { Places } from "./where.tsx";

export type DraftCondition = { key: number; about: About; is: string };
export type DraftStep = { key: number; do: Step["do"]; waits: boolean; after: string; to: Place; text: string; names: boolean };
export type Draft = { title: string; when: When; days: string; move: Move; weekday: number; clock: string; only: DraftCondition[]; steps: DraftStep[]; anytime: boolean };

let keys = 0;
export const nextKey = () => ++keys;
export const newStep = (when: When, does: Step["do"] = "note"): DraftStep => ({ key: nextKey(), do: does, waits: false, after: "7", to: BY_ADDRESS, text: textFor(when, false), names: false });
export const isOneOf = (about: About): about is (typeof ONE_OF)[number] => (ONE_OF as readonly string[]).includes(about);

export const toConditions = (only: readonly Condition[]): DraftCondition[] => only.map((one) => ({ key: nextKey(), about: one.about, is: "is" in one ? one.is : String("value" in one ? one.value : one.days) }));
const amount = (text: string) => whole(text) || 0;
export const asConditions = (only: readonly DraftCondition[]): Condition[] => only.map(({ about, is }): Condition => (isOneOf(about) ? { about, is } : about === "quiet" ? { about, days: amount(is) } : { about, value: amount(is) }));
/** What isn't ready yet, by the name of its field. */
export const wrongConditions = (only: readonly DraftCondition[]): Record<string, string> => Object.fromEntries(only.flatMap(({ about, is }, i) => ((isOneOf(about) ? !is : Number.isNaN(whole(is))) ? [[`only.${i}.is`, isOneOf(about) ? "Pick one." : "Enter a whole number, such as 10000."]] : [])));

/** Without our Slack app only the team's chat can be picked, so a ready-made one starts there. */
export const placeFor = (to: Place, { app }: Places): Place => (app || ["chat", "slack", "teams"].includes(to.to) ? to : BY_ADDRESS);
export const toDraft = (rule: Rule, places: Places, isNew: boolean): Draft => ({
  title: rule.title, when: rule.when, days: String(rule.days ?? EVENTS[rule.when].days ?? 14), move: rule.move ?? "any", weekday: rule.at?.weekday ?? 1, clock: rule.at?.clock ?? "09:00", anytime: rule.anytime,
  only: toConditions(rule.only),
  steps: rule.steps.map((step) => ({ ...newStep(rule.when, step.do), waits: step.after !== null, after: String(step.after ?? 7), ...(step.do === "note" && { to: isNew ? placeFor(step.to, places) : step.to, text: step.text, names: step.names }) })),
});

/** What goes with another trigger stays, and the rest goes. */
export function withWhen(draft: Draft, when: When): Draft {
  const { days, later, does } = EVENTS[when];
  return {
    ...draft, when, days: String(days ?? draft.days), only: draft.only.filter((one) => canAsk(when).includes(one.about)),
    steps: draft.steps.map((step) => ({
      ...step, key: nextKey(), do: (does as readonly string[]).includes(step.do) ? step.do : "note", waits: step.waits && later, to: step.to.to === "owner" && !hasOwner(when) ? BY_ADDRESS : step.to,
      text: step.text === textFor(draft.when, step.names) ? textFor(when, step.names) : step.text,
    })),
  };
}

export const whole = (text: string) => { const typed = text.replace(/[$,\s]/g, ""); return /^\d{1,10}$/.test(typed) ? Number(typed) : NaN; };
/** As it stands, for the sentence. A number that isn't one counts as 0 here. */
export const asRule = (draft: Draft): Rule => {
  const { days, later } = EVENTS[draft.when];
  return {
    title: draft.title.trim(), when: draft.when, days: days === null ? null : amount(draft.days), move: draft.when === "deal_moved" ? draft.move : null, at: draft.when === "quiet_list" ? { weekday: draft.weekday, clock: draft.clock } : null, anytime: draft.anytime,
    only: asConditions(draft.only),
    steps: draft.steps.map((step, i): Step => { const after = step.waits && later && i === draft.steps.length - 1 ? amount(step.after) : null; return step.do === "note" ? { do: "note", after, to: step.to, text: step.text, names: step.names } : { do: step.do, after }; }),
  };
};
/** The finished rule. Throws with a mark at each field that isn't ready. */
export function finished(draft: Draft): Rule {
  const wrong: Record<string, string> = {}, rule = asRule(draft);
  if (!rule.title) wrong.title = "Give it a name.";
  if (rule.days !== null && !(whole(draft.days) >= 1)) wrong.days = "Enter a number of days, such as 14.";
  Object.assign(wrong, wrongConditions(draft.only));
  rule.steps.forEach((step, i) => {
    if (step.after !== null && !(step.after >= 1)) wrong[`steps.${i}.after`] = "Enter a number of days, such as 7.";
    if (step.do === "note" && step.to.to === "person" && !step.to.id) wrong[`steps.${i}.to`] = "Pick someone.";
    if (step.do === "note" && !step.text.trim()) wrong[`steps.${i}.text`] = "Write something, or use the standard text.";
  });
  if (Object.keys(wrong).length > 0) throw checkFields(wrong);
  return rule;
}
