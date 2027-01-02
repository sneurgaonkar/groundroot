// What we already hold about a deal's past. Some tools tell the past of only one
// deal at a time, so asking for all of them every night would use up a company's
// limit. What is saved here doesn't have to be asked for again.
import { and, asc, count, eq, inArray } from "drizzle-orm";
import type { Db } from "../db/index.ts";
import { dealEvents, dealPeople, deals } from "../db/schema.ts";
import type { DealChange } from "./types.ts";

export type KnownPast = { /** When we last read this deal. */ readAt: Date; /** Oldest first, with the names of stages and owners. */ changes: DealChange[] };

/** Only deals whose past came from the tool itself. What a file could only guess at doesn't count. */
export async function knownPast(db: Db, sourceId: string, ids: readonly string[]): Promise<Map<string, KnownPast>> {
  const known = new Map<string, KnownPast>();
  if (ids.length === 0) return known;
  const rows = await db.select({ id: deals.externalId, readAt: deals.updatedAt, field: dealEvents.field, value: dealEvents.newValue, at: dealEvents.happenedAt })
    .from(dealEvents).innerJoin(deals, eq(deals.id, dealEvents.dealId))
    .where(and(eq(deals.sourceId, sourceId), inArray(deals.externalId, [...ids]), eq(dealEvents.origin, "crm"))).orderBy(asc(dealEvents.happenedAt));
  for (const { id, readAt } of rows.filter(({ field }) => field === "created")) known.set(id, { readAt, changes: [] });
  for (const { id, field, value, at } of rows) {
    if (field === "stage" || field === "amount" || field === "close_date" || field === "owner") known.get(id)?.changes.push({ field, value, happenedAt: at.toISOString() });
  }
  return known;
}

/** The newest stage and owner get their ID back, so that a new name for one of them isn't a change. */
export function withNewest(changes: readonly DealChange[], refs: { stage: string | null; owner: string | null }): DealChange[] {
  const last = { stage: changes.findLastIndex(({ field }) => field === "stage"), owner: changes.findLastIndex(({ field }) => field === "owner") };
  return changes.map((one, i) => ((one.field === "stage" || one.field === "owner") && i === last[one.field] && one.value !== null && !one.ref ? { ...one, ref: refs[one.field] } : one));
}

/** How many people we have on each deal from the tool. A deal without any isn't in it. */
export async function knownLinks(db: Db, sourceId: string, ids: readonly string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: deals.externalId, people: count() }).from(dealPeople).innerJoin(deals, eq(deals.id, dealPeople.dealId))
    .where(and(eq(deals.sourceId, sourceId), inArray(deals.externalId, [...ids]), eq(dealPeople.inCrm, true))).groupBy(deals.externalId);
  return new Map(rows.map(({ id, people }) => [id, people]));
}
