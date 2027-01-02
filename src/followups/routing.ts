// Who could take a new lead. Pure code: the owner of the company first, then
// the team's rules from top to bottom. It only suggests. Nothing here, and
// nothing that calls it, writes to a CRM.
import { z } from "zod";
import type { Json } from "../db/schema.ts";
import type { OwnerlessLead } from "../metrics/index.ts";

const words = z.array(z.string());
const conditions = z.object({ regions: words.default([]), segments: words.default([]), minEmployees: z.number().nullable().default(null), maxEmployees: z.number().nullable().default(null) });
export type Conditions = z.output<typeof conditions>;
export type RoutingRule = { id: string; name: string; enabled: boolean; ownerIds: string[]; /** null if this version can't read them. Then the rule fits nobody. */ conditions: Conditions | null };
export const readConditions = (json: Json): Conditions | null => conditions.safeParse(json).data ?? null;

export type Suggestion = { ownerId: string; by: "company" } | { ownerId: string; by: "rule"; ruleId: string; turns: boolean };

/** FNV-1a, and then mixed once more, because names that differ only at the end would get numbers close to each other. */
function numberOf(text: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) hash = Math.imul(hash ^ byte, 0x01000193);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}
/**
 * Whose turn it is. Each owner draws a number for this lead, and the highest wins. The same lead always draws the same
 * ones, so nothing has to be saved, and if an owner leaves, only the leads of that owner go to someone else.
 */
export const turnOf = (owners: readonly string[], lead: string): string =>
  owners.map((id) => ({ id, drawn: numberOf(`${id} ${lead}`) })).reduce((best, one) => (one.drawn > best.drawn || (one.drawn === best.drawn && one.id < best.id) ? one : best)).id;

const same = (list: readonly string[], value: string | null) => list.length === 0 || (value !== null && list.some((one) => one.trim().toLowerCase() === value.trim().toLowerCase()));
/** What we don't know about a company never fits a condition. */
function fits({ regions, segments, minEmployees, maxEmployees }: Conditions, company: OwnerlessLead["company"]): boolean {
  const size = company?.employees ?? null;
  return same(regions, company?.region ?? null) && same(segments, company?.segment ?? null) && (minEmployees === null || (size !== null && size >= minEmployees)) && (maxEmployees === null || (size !== null && size <= maxEmployees));
}

/** `active`: the owners who are still in the CRM. Nobody else is ever suggested. */
export function suggestOwner(lead: Pick<OwnerlessLead, "id" | "company">, rules: readonly RoutingRule[], active: ReadonlySet<string>): Suggestion | null {
  const { company } = lead;
  if (company?.ownerId && active.has(company.ownerId)) return { ownerId: company.ownerId, by: "company" };
  for (const rule of rules) {
    const owners = [...new Set(rule.ownerIds)].filter((id) => active.has(id));
    if (!rule.enabled || rule.conditions === null || owners.length === 0 || !fits(rule.conditions, company)) continue;
    // By company, so that two people of one company don't get two owners.
    return { ownerId: turnOf(owners, company?.id ?? lead.id), by: "rule", ruleId: rule.id, turns: owners.length > 1 };
  }
  return null;
}
