// What the sample company's older customers said and when someone last talked
// to them. They have no deal, so they stand beside the lists that the deals and
// calls of the sample are checked against, and no other number moves.
import type { activities, quotes } from "../src/db/schema.ts";
import { addDays, clock } from "./dates.ts";

const id = (n: number) => `smp_company_${String(n).padStart(4, "0")}`;
/** Only emails that we sent: a meeting would put them on the follow-up list, which has an answer key of its own. Someone was in contact so many days ago. 181, 185, 188 and 189 also have an email as new leads of the sample. */
export const CONTACTS: readonly [company: number, daysAgo: number, kind: "email", subject: string][] = [
  [181, 9, "email", "Your questions from last week"], [182, 12, "email", "After our talk about the third site"], [184, 21, "email", "The plan for the new year"], [186, 33, "email", "Changing the number of seats"],
  [189, 15, "email", "How it's going"], [190, 20, "email", "Setting up the new team"],
];
/** Typed in by a person, so they have no call. */
const SAID: readonly [company: number, daysAgo: number, topic: string, text: string][] = [
  [181, 9, "objection", "The reminders came late twice this month, and we had to call people ourselves."],
  [181, 40, "praise", "The front desk wouldn't want to go back to the old sheet."],
  [182, 12, "timing", "We're opening a third site in the spring, and it needs its own schedule."],
  [182, 12, "praise", "Planning a week takes me ten minutes now."],
  [188, 74, "competitor", "Someone showed us Pellorota last month, and it looked simple."],
  [190, 20, "timing", "The new team at the clinic starts next month, so we'll need more seats."],
];
/** Renewal within 90 days, and something is wrong. Worked out by hand from the two lists above and from sample/revenue.ts. */
export const WRONG_KEY = { 181: ["complaint"], 185: ["unpaid"], 188: ["competitor"] } as const;
/** They talk about growing, and nothing is wrong. */
export const MORE_KEY = [182, 190].map(id);

export function customerRows(today: string, timeZone: string, sourceId: string): { activities: (typeof activities.$inferInsert)[]; quotes: (typeof quotes.$inferInsert)[] } {
  const at = clock(timeZone);
  return {
    activities: CONTACTS.map(([company, ago, kind, subject], i) => ({ id: `smp_contact_${i + 1}`, sourceId, externalId: `contact_${i + 1}`, kind, direction: "out", happenedAt: at(addDays(today, -ago), 11 * 60), ownerId: null, companyId: id(company), dealId: null, personId: null, outcome: null, subject })),
    quotes: SAID.map(([company, ago, topic, text], i) => ({ id: `smp_said_${i + 1}`, utteranceId: null, companyId: id(company), topic, text, startSecond: null, approvedForUse: false, summary: null, callId: null, saidOn: addDays(today, -ago), theme: null, speakerRoleGroup: null, companyType: null, callType: null, isStrong: null, exact: true })),
  };
}
