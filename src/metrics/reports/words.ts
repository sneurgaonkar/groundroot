// What the numbers mean that only a report has. As with the metrics, an
// approved fact can replace the words, and raises the version.
import { and, eq, inArray, isNotNull, or } from "drizzle-orm";
import { facts } from "../../db/schema.ts";
import { changesOf } from "../definitions.ts";
import type { MetricsContext, Unit } from "../types.ts";

type Plain = { title: string; unit: Unit; text: string; /** Raise it by one when the code starts to count differently. */ version: number };
const plain = (title: string, unit: Unit, text: string, version = 1): Plain => ({ title, unit, text, version });

export const OWN = {
  visitors: plain("Visitors", "count", "Different people who came to your website in the 28 days, as Google Analytics estimates them. Someone who comes on five days is one visitor, so visitors of single days or weeks can't be added up."),
  page_sessions: plain("Visits by first page", "count", "Visits by the page they started on, without what stands behind a question mark in the address. The most visited pages are kept one by one, and the rest of each day as one row."),
  page_key_events: plain("Key actions by first page", "count", "Key actions by the page the visit started on, wherever on the website they happened."),
  device_sessions: plain("Visits by device", "count", "Visits by the kind of device. Visits that Google doesn't sort are under \"All others\"."),
  funnel_lead: plain("Became a lead", "count", "Companies whose first contact was created in these days. Each company counts once, on the first day. Contacts from an import and contacts without a company are left out."),
  funnel_qualified: plain("Were qualified", "count", "Companies with a contact that sales accepted for the first time in these days. Each company counts once."),
  funnel_deal: plain("Got a deal", "count", "Companies whose first deal was created in these days. Each company counts once. Deleted deals are left out."),
  funnel_won: plain("Became a customer", "count", "Companies whose first deal was won in these days. Each company counts once."),
  stage_open: plain("Open deals in a stage", "money", "Deals that were open at the end of the period and in this stage at that moment."),
  bridge_new: plain("New deal value", "money", "The first amount each deal was given."),
  bridge_raised: plain("Raised", "money", "What the amounts of open deals went up by, and deals that were opened again."),
  bridge_lowered: plain("Lowered", "money", "What the amounts of open deals went down by, and open deals that were deleted."),
  bridge_won: plain("Won", "money", "The value of deals that were won."),
  bridge_lost: plain("Lost", "money", "The value of deals that were lost."),
} as const satisfies Record<string, Plain>;
export type OwnId = keyof typeof OWN;
export const isOwn = (id: string): id is OwnId => Object.hasOwn(OWN, id);

export type Words = Plain & { id: OwnId; factKey: string | null };
export async function wordsOf({ db }: Pick<MetricsContext, "db">, ids: readonly OwnId[]): Promise<Words[]> {
  const key = (id: OwnId) => `definition.${id}`;
  const rows = await db.select({ key: facts.key, statement: facts.statement, status: facts.status, supersedesId: facts.supersedesId }).from(facts)
    .where(and(inArray(facts.key, ids.map(key)), or(eq(facts.status, "approved"), and(eq(facts.status, "retired"), isNotNull(facts.approvedAt)))));
  return ids.map((id) => {
    const mine = rows.filter((row) => row.key === key(id));
    const fact = mine.find((row) => row.status === "approved");
    return { ...OWN[id], id, text: fact?.statement ?? OWN[id].text, factKey: fact ? key(id) : null, version: OWN[id].version + changesOf(mine) };
  });
}
