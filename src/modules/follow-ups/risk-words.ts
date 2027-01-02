// How each reason reads, and what to do about it. Fixed sentences, no AI.
import type { Returns } from "../../core/contract.ts";
import { day, plural } from "../../web/format.ts";

type Reason = Returns<"dealsAtRisk">["deals"][number]["reasons"][number];
const SAYS: Record<Reason["kind"], (reason: Reason) => string> = {
  late: ({ day: on }) => `It was due to close on ${day(on!)}.`,
  competitor: ({ day: on, name }) => `They named ${name} on the call of ${day(on!)}.`,
  no_meeting: () => "No next meeting is booked.",
  one_contact: () => "Only one person from the customer is involved.",
  moved: ({ times, day: on }) => `The close date moved to a later day ${times === 2 ? "twice" : `${times} times`}, last on ${day(on!)}.`,
  slow: ({ stay }) => `${plural(stay!.days, "day")} in this stage, longer than ${stay!.longerThan} of ${stay!.won} won deals were.`,
  stale: ({ day: on }) => `Nothing on the deal has changed since ${day(on!)}.`,
};
export const reasonText = (reason: Reason): string => SAYS[reason.kind](reason);

/** What to do about the most pressing reason, and the recipe in Write that fits. */
export const NEXT_STEPS: Record<Reason["kind"], { step: string; recipe: string }> = {
  late: { step: "Ask if it still goes ahead, and agree on a new date.", recipe: "call-follow-up" },
  competitor: { step: "Show them how you compare, in their words.", recipe: "competitor-comparison" },
  no_meeting: { step: "Suggest a time for the next meeting.", recipe: "call-follow-up" },
  one_contact: { step: "Ask who else has a say, and give your contact a page to pass on.", recipe: "sales-one-pager" },
  moved: { step: "Ask what has to happen before they can sign.", recipe: "objection-answers" },
  slow: { step: "Ask what holds it up, and answer that.", recipe: "objection-answers" },
  stale: { step: "Write a short note and ask if this still matters to them.", recipe: "call-follow-up" },
};
