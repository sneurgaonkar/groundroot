// Compares a company with the approved facts about the ideal customer. Yes, no
// or unknown for each fact, and never a score: a total would look like more
// than we know. Only details that code can read are compared.
import { formatValue } from "../metrics/index.ts";
import type { Fact } from "../brain/index.ts";

type Company = { employees: number | null; segment: string | null };
type Verdict = { answer: "yes" | "no" | "unknown"; why: string };
export type Fit = Verdict & { key: string; statement: string };

const count = (value: number) => formatValue(value, "count", null);
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** One verdict for each detail we know how to check. */
const CHECKS: Record<string, (wanted: unknown, company: Company) => Verdict | null> = {
  min_employees: (wanted, { employees }) => (typeof wanted !== "number" ? null : size(employees, (staff) => staff >= wanted)),
  max_employees: (wanted, { employees }) => (typeof wanted !== "number" ? null : size(employees, (staff) => staff <= wanted)),
  segment: segmentIn, segments: segmentIn,
};
const size = (employees: number | null, fits: (staff: number) => boolean): Verdict =>
  employees === null ? { answer: "unknown", why: "Your CRM doesn't say how many people work there." } : { answer: fits(employees) ? "yes" : "no", why: `Your CRM says ${count(employees)} people work there.` };
function segmentIn(wanted: unknown, { segment }: Company): Verdict | null {
  const names = (Array.isArray(wanted) ? wanted : [wanted]).filter((name) => typeof name === "string");
  if (names.length === 0) return null;
  return segment === null ? { answer: "unknown", why: "Your CRM doesn't name a segment for it." } : { answer: names.some((name) => same(name, segment)) ? "yes" : "no", why: `Your CRM puts it in the segment "${segment}".` };
}

export function fitOf(company: Company, facts: readonly Pick<Fact, "key" | "statement" | "valueJson">[]): Fit[] {
  return facts.map(({ key, statement, valueJson }) => {
    const details = valueJson && typeof valueJson === "object" && !Array.isArray(valueJson) ? Object.entries(valueJson) : [];
    const verdicts = details.map(([name, wanted]) => (Object.hasOwn(CHECKS, name) ? CHECKS[name]!(wanted, company) : null));
    const no = verdicts.find((one) => one?.answer === "no");
    // One detail that can't be checked leaves the whole fact open, unless another already says no.
    const verdict = no ?? (verdicts.length === 0 || verdicts.includes(null)
      ? { answer: "unknown" as const, why: "Nothing in your connected tools says this, so it's yours to judge." }
      : verdicts.find((one) => one!.answer === "unknown") ?? verdicts[0]!);
    return { key, statement, ...verdict };
  });
}
