// Why the sample company won and lost its deals, and what these deals have in
// common. Everything here follows from a deal's place in the list, so it takes
// nothing from the chance that the other parts share, and no other number moves.
import type { companies, deals, people } from "../src/db/schema.ts";
import { addDays } from "./dates.ts";
import { COMPETITORS } from "./text.ts";

type Deal = typeof deals.$inferInsert;
type Lines = { callId: string; isCustomer: boolean; text: string }[];
type Parts = {
  deals: Deal[]; companies: (typeof companies.$inferInsert)[]; people: { companyId?: string | null; optedOutAt?: (typeof people.$inferInsert)["optedOutAt"] }[];
  calls: { id?: string; companyId?: string | null; dealId?: string | null; startedAt: Date }[]; lines: Lines;
};

/** In turn. "feature" and "timing" are written out below. */
const LOST = ["Price", "No decision", "feature", "Price", "timing", "No decision", "Price", "timing"];
/** Shift trades are live in the Playbook. The other two are coming, so nobody may be told that they are here. */
export const MISSED = ["Missing feature: shift trades", "Missing feature: payroll", "Missing feature: shift trades", "Missing feature: Spanish"] as const;
const WON = ["Quick setup", "Open shift alerts", "Ease of use", "Price"];
/** Companies of this size say yes more often than all others. It is the one group that stands out. */
export const WINNING_SIZE = [50, 99] as const;
const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
/** The timing reason of a deal that wants to hear from us again, in the month of that day. */
export const askAgain = (day: string): string => `Bad timing: ask again in ${MONTH.format(new Date(day))}`;

export function addOutcomes({ deals, companies, people, calls, lines }: Parts): void {
  for (const deal of deals) deal.closeReason = null;
  for (const person of people) person.optedOutAt = null;
  const ended = deals.filter((deal) => !deal.isOpen);

  // Only companies that were never on a call, because a customer can say how many people they have.
  const heard = new Set(calls.map((call) => call.companyId));
  ended.forEach((deal, i) => {
    const company = companies.find((one) => one.id === deal.companyId)!;
    if (heard.has(company.id) || company.segment !== "Clinic group") return;
    const inGroup = company.employees! <= WINNING_SIZE[1];
    if (deal.isWon && !inGroup) company.employees = WINNING_SIZE[0] + ((i * 7) % 50);
    if (!deal.isWon && inGroup) company.employees = 100 + ((i * 11) % 140);
  });

  /** Which competitor a customer named on a call before the deal ended. */
  const rival = (deal: Deal) => COMPETITORS.find((name) => calls.some((call) => call.dealId === deal.id && call.startedAt < deal.closedAt! && lines.some((line) => line.callId === call.id && line.isCustomer && line.text.includes(name))));
  const turn = { won: 0, lost: 0, feature: 0, timing: 0 };
  for (const deal of ended) {
    if (deal.isWon) { const reason = WON[turn.won++ % (WON.length + 1)]; deal.closeReason = reason ?? null; continue; }
    const named = rival(deal);
    if (named) { deal.closeReason = `Went with ${named}`; continue; }
    const what = LOST[turn.lost++ % (LOST.length + 1)] ?? null;
    deal.closeReason = what === "feature" ? MISSED[turn.feature++ % MISSED.length]!
      // Every other one names a month about three months later. The older ones have come by now.
      : what === "timing" ? (turn.timing++ % 2 ? "Bad timing" : askAgain(addDays(deal.closedAt!.toISOString().slice(0, 10), 90))) : what;
  }

  // The first company that named a month has asked not to be contacted since. It must never be on a list of people to write to.
  const quiet = ended.filter((deal) => deal.closeReason?.startsWith("Bad timing: ask")).sort((a, b) => a.closedAt!.getTime() - b.closedAt!.getTime())[0];
  for (const person of people) if (quiet && person.companyId === quiet.companyId) person.optedOutAt = quiet.closedAt!;
}
