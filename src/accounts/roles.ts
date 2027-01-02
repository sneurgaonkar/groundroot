// What someone does in a deal. A person's word comes first, then the CRM's,
// then a guess from the job title. Fixed words and no AI: what fits none of
// them stays without a role. A guess is worked out each time and never saved.
import type { Fact } from "../brain/index.ts";
import { DEAL_ROLES, type DealRole } from "../core/api/accounts.ts";

/** The names that CRMs give a buying role. "Champion" and "Influencer" say how someone feels about us, and not what they do. */
const CRM_ROLES: Record<DealRole, readonly string[]> = {
  decides: ["decision maker", "executive sponsor", "decides"],
  pays: ["budget holder", "economic buyer", "economic decision maker", "pays"],
  uses: ["end user", "business user", "user", "uses"],
  checks: ["legal and compliance", "legal", "compliance", "evaluator", "technical buyer", "technical evaluator", "procurement", "checks"],
};
const plain = (text: string) => text.toLowerCase().replaceAll("&", " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export const roleFromCrm = (said: string): DealRole | null => DEAL_ROLES.find((role) => CRM_ROLES[role].includes(plain(said))) ?? null;

/** In this order, because "Assistant to the CEO" decides nothing and a "Finance director" pays. */
const TITLES: readonly [DealRole, RegExp][] = [
  ["uses", /\b(?:assistant|intern|receptionist)\b/],
  ["pays", /\b(?:finance|financial|cfo|controller|accountant|accounting|accounts payable|bookkeeper|treasurer|billing)\b/],
  ["checks", /\b(?:it|information technology|security|privacy|legal|counsel|lawyer|attorney|compliance|procurement|purchasing|cio|ciso|cto)\b/],
  ["decides", /\b(?:ceo|coo|chief|founder|cofounder|owner|president|partner|principal|director|vp|head of)\b/],
  ["uses", /\b(?:manager|coordinator|scheduler|supervisor|administrator|admin|specialist|nurse|lead|operator|planner|analyst)\b/],
];
/** These hold the word "owner" or "partner" and decide no purchase. */
const NOT_BOSSES = /\b(?:product|process|project) owner\b|\b(?:business|hr|people) partner\b/g;
function roleFromWords(title: string): DealRole | null {
  const words = plain(title).replace(NOT_BOSSES, "manager");
  return TITLES.find(([, found]) => found.test(words))?.[0] ?? null;
}

export type Persona = { key: string; statement: string; name: string; roles: DealRole[] };
/** What the sentence says they do. */
const SAYS: readonly [DealRole, RegExp][] = [
  ["decides", /\b(?:signs|decides|approves the (?:purchase|contract|deal)|has the (?:last|final) (?:word|say)|makes the (?:final )?decision)\b/i],
  ["pays", /\b(?:pays|(?:holds|owns|approves|controls) the budget)\b/i],
  ["uses", /\b(?:uses (?:it|us|our|the)|works (?:in|with) it)\b/i],
  ["checks", /\b(?:checks|reviews) (?:security|privacy|the (?:contract|terms|security)|our|us|it)\b/i],
];
/** The personas in Brain that name a role: by their details, by their sentence, or else by their job. */
export function personasOf(facts: readonly Pick<Fact, "key" | "statement" | "valueJson">[]): Persona[] {
  return facts.flatMap(({ key, statement, valueJson }) => {
    const name = plain(key.slice(key.indexOf(".") + 1));
    const given = valueJson && typeof valueJson === "object" && !Array.isArray(valueJson) ? valueJson.role : undefined;
    const stated = DEAL_ROLES.filter((role) => role === given);
    const said = stated.length > 0 ? stated : SAYS.filter(([, words]) => words.test(statement)).map(([role]) => role);
    const byJob = roleFromWords(name);
    const roles = said.length > 0 ? said : byJob ? [byJob] : [];
    return roles.length > 0 ? [{ key, statement, name, roles }] : [];
  });
}
/** A title that one of your personas has means what Brain says about that persona. */
export function guessRole(title: string, personas: readonly Persona[]): DealRole | null {
  const words = ` ${plain(title)} `;
  return personas.find(({ name }) => words.includes(` ${name} `))?.roles[0] ?? roleFromWords(title);
}

type Known = { role: DealRole | null; crmRole: string | null; jobTitle: string | null };
export function roleOf({ role, crmRole, jobTitle }: Known, personas: readonly Persona[]): { role: DealRole | null; from: "person" | "crm" | "guess" | null } {
  if (role) return { role, from: "person" };
  const said = crmRole && roleFromCrm(crmRole);
  if (said) return { role: said, from: "crm" };
  const guess = jobTitle && guessRole(jobTitle, personas);
  return guess ? { role: guess, from: "guess" } : { role: null, from: null };
}
