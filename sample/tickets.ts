// Support tickets of the made-up company's customers. They go by the place of a
// company in the list and never by chance, so no other answer of the sample
// moves. What the pages should say is worked out again in tickets-key.ts.
import type { tickets } from "../src/db/schema.ts";

type TicketRow = typeof tickets.$inferInsert;
const DAY = 86_400_000;
const TOPICS = ["Login", "Shift swaps", "Billing", "Payroll export", null, "Mobile app"];
/** Every so many companies, one has tickets. */
const EVERY = 4;

/** `until`: nothing was opened or closed after this. */
export function ticketsFor(companies: readonly { id: string }[], sourceId: string, until: Date): TicketRow[] {
  const before = (days: number, minutes: number) => new Date(until.getTime() - days * DAY - minutes * 60_000);
  return companies.filter((_, i) => i % EVERY === 0).flatMap(({ id: companyId }, i) => Array.from({ length: 1 + (i % 4) }, (_, n): TicketRow => {
    const id = `smp_ticket_${i + 1}_${n + 1}`, opened = 2 + ((i * 7 + n * 23) % 90), isClosed = opened > 30 || (i + n) % 3 === 0;
    return {
      id, sourceId, externalId: id.slice(4), companyId, openedAt: before(opened, i * 11), closedAt: isClosed ? before(opened - 1 - (n % 2), i * 5) : null,
      state: isClosed ? "closed" : n % 2 === 1 ? "waiting" : "open", isUrgent: (i + n) % 5 === 1, topic: TOPICS[(i + n * 2) % TOPICS.length]!, updatedAt: until,
    };
  }));
}
