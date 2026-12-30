// The rule that an owner sets before a launch, and whether it is met. Code
// says so, and a person decides. What isn't known is never called "not met".
import { z } from "zod";
import { groupRule, type DECISIONS } from "../../core/api/groups.ts";
import { addDays, formatDay, weekStart } from "../../core/dates.ts";
import { SEARCH_DELAY_DAYS } from "../sources.ts";

const facts = z.object({
  pages: z.number(), checked: z.number(), indexed: z.number(),
  /** In the weeks of the rule. null without a tool that knows. */
  clicks: z.number().nullable(),
  /** The most it can have been, if a small page was left out of a full week. */
  most: z.number().nullable(),
  /** Are all of those weeks here, and final? */
  whole: z.boolean(),
});
export type Facts = z.output<typeof facts>;
/** What `rule_json` holds. `result` is added once, when the time is over, so that later clicks don't change what the rule said. */
export const savedRule = groupRule.extend({ result: facts.extend({ on: z.iso.date() }).optional() });
export type SavedRule = z.output<typeof savedRule>;
export const readRule = (json: unknown): SavedRule | null => savedRule.safeParse(json).data ?? null;

/** Search numbers come in whole weeks, so the time ends with one: never sooner than the owner said. */
export function lastDay(launchedOn: string, weeks: number, weekStartsOn: number): string {
  const first = weekStart(launchedOn, weekStartsOn);
  return addDays(first, weeks * 7 + (first === launchedOn ? 0 : 7) - 1);
}
/** The day after the last late number can come in. */
export const decideOn = (launchedOn: string, weeks: number, weekStartsOn: number): string => addDays(lastDay(launchedOn, weeks, weekStartsOn), SEARCH_DELAY_DAYS + 1);

export type Check = { id: "indexed" | "clicks"; title: string; now: string; state: "met" | "not_met" | "unknown" };
const count = (value: number) => value.toLocaleString("en-US");

export function judge(rule: Pick<SavedRule, "weeks" | "indexed" | "clicks">, { pages, checked, indexed, clicks, most, whole }: Facts): { checks: Check[]; met: boolean | null } {
  const checks: Check[] = [];
  if (rule.indexed !== null) {
    const enough = (found: number) => found * 100 >= rule.indexed! * pages;
    checks.push({
      id: "indexed", title: `At least ${rule.indexed}% of the pages are in Google's index`,
      now: pages === 0 ? "No pages yet" : `${count(indexed)} of ${count(pages)}${checked < pages ? `, and ${count(pages - checked)} not known yet` : ""}`,
      state: pages === 0 ? "unknown" : enough(indexed) ? "met" : enough(indexed + pages - checked) ? "unknown" : "not_met",
    });
  }
  if (rule.clicks !== null) checks.push({
    id: "clicks", title: `At least ${count(rule.clicks)} ${rule.clicks === 1 ? "click" : "clicks"} from Google in ${rule.weeks} weeks`,
    now: clicks === null ? "Not known" : count(clicks),
    state: clicks !== null && clicks >= rule.clicks ? "met" : clicks === null || !whole || (most ?? clicks) >= rule.clicks ? "unknown" : "not_met",
  });
  const states = checks.map((check) => check.state);
  return { checks, met: states.includes("not_met") ? false : states.length > 0 && states.every((state) => state === "met") ? true : null };
}

export type RuleState = "ahead" | "early" | "met" | "not_met" | "unknown";
export const stateOf = (today: string, launchedOn: string, on: string, met: boolean | null): RuleState =>
  today < launchedOn ? "ahead" : today < on ? "early" : met === null ? "unknown" : met ? "met" : "not_met";

/** The main point of a group, in the order of what a person needs to know first. */
export function mainOf({ launchedOn, pages, indexed, checked, state, on, decision, clicks }: {
  launchedOn: string; pages: number; indexed: number; checked: number; /** null without a rule. */ state: RuleState | null; on: string | null; decision: (typeof DECISIONS)[number] | null; clicks: number | null; today: string;
}): string {
  const inIndex = checked === 0 ? `Google's index hasn't been checked for ${pages === 1 ? "the page" : `these ${count(pages)} pages`} yet.` : `${count(indexed)} of ${count(pages)} pages are in Google's index${checked < pages ? `, and ${count(pages - checked)} still have to be checked` : ""}.`;
  const decided = decision && `Decided: ${decision}. `;
  if (state === "ahead") return `The launch is on ${formatDay(launchedOn)}.${on ? ` The rule says by ${formatDay(on)} whether to go on.` : ""}`;
  if (pages === 0) return `${decided ?? ""}No page that was launched on ${formatDay(launchedOn)} or later fits this group yet.`;
  if (state === "met") return `${decided ?? ""}The rule is met. ${inIndex}`;
  if (state === "not_met") return `${decided ?? ""}The rule isn't met. ${inIndex}`;
  if (state === "unknown") return `${decided ?? ""}The rule's time is over, but some numbers are still missing. ${inIndex}`;
  if (state === "early") return `${decided ?? ""}Too early to decide: the rule counts on ${formatDay(on!)}. ${inIndex}`;
  return `${decided ?? ""}${inIndex}${clicks === null ? "" : ` ${count(clicks)} ${clicks === 1 ? "click" : "clicks"} from Google since the launch.`}`;
}
