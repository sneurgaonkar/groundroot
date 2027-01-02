// What Groundroot should say about the tickets of each made-up company. Worked
// out from the rows in plain steps, without the code that it checks.
import type { SampleRows } from "./generate.ts";

export type Expected = { open: number; urgent: number; waiting: number; oldest: Date | null; topics: Record<string, number> };
export function ticketsOf(rows: SampleRows, companyId: string): Expected {
  const found: Expected = { open: 0, urgent: 0, waiting: 0, oldest: null, topics: {} };
  for (const one of rows.tickets) {
    if (one.companyId !== companyId || one.state === "closed") continue;
    found.open++;
    if (one.isUrgent) found.urgent++;
    if (one.state === "waiting") found.waiting++;
    if (!found.oldest || one.openedAt < found.oldest) found.oldest = one.openedAt;
    found.topics[one.topic ?? ""] = (found.topics[one.topic ?? ""] ?? 0) + 1;
  }
  return found;
}
