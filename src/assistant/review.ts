// The newest weekly review that someone approved. Whether a draft waits is not
// for this door: owners and editors see that in Groundroot itself.
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { fill } from "../ai/verify.ts";
import { dates } from "../ask/periods.ts";
import type { Role } from "../core/http.ts";
import type { LoadedModule } from "../core/module.ts";
import { isFor } from "../core/modules.ts";
import type { Db } from "../db/index.ts";
import { moduleSettings, outputs } from "../db/schema.ts";

export const REVIEW_MODULE = "weekly-review";
/** What is read of a saved review. The rest of the body belongs to its page. */
const body = z.object({
  week: z.object({ from: z.iso.date(), to: z.iso.date() }),
  /** Its numbers and logged changes are placeholders such as {{f1}}, and the packet says what each one stands for. */
  summary: z.string().trim().min(1),
  packet: z.object({
    facts: z.record(z.string(), z.object({ label: z.string(), shown: z.string() })),
    changes: z.record(z.string(), z.object({ on: z.string(), title: z.string() })),
  }),
  /** What a reader has to know before the first number, such as late data. */
  notes: z.array(z.string()),
}).refine(({ summary, packet }) => [...summary.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].every(([, id]) => Object.hasOwn(packet.facts, id!) || Object.hasOwn(packet.changes, id!)));

export type ApprovedReview = { week: string; summary: string; notes: string[]; approvedAt: Date };

/** For a role that can't open the page, it is as if there were none. */
export async function newestApprovedReview(db: Db, role: Role, list?: readonly LoadedModule[]): Promise<ApprovedReview | null> {
  if (!isFor(role, REVIEW_MODULE, list)) return null;
  const [off] = await db.select({ id: moduleSettings.id }).from(moduleSettings).where(and(eq(moduleSettings.id, REVIEW_MODULE), eq(moduleSettings.enabled, false)));
  if (off) return null;
  // By its week, "week:2027-03-01": an older week that was corrected today isn't the newest.
  const rows = await db.select({ body: outputs.bodyJson, approvedAt: outputs.approvedAt, updatedAt: outputs.updatedAt }).from(outputs)
    .where(and(eq(outputs.module, REVIEW_MODULE), eq(outputs.status, "approved"))).orderBy(desc(outputs.subjectRef), desc(outputs.approvedAt)).limit(5);
  for (const row of rows) {
    const { data } = body.safeParse(row.body);
    if (data) return {
      week: dates(data.week.from, data.week.to), notes: data.notes, approvedAt: row.approvedAt ?? row.updatedAt,
      summary: fill(data.summary, { ...data.packet, quotes: {} }).map((piece) => piece.text).join(""),
    };
  }
  return null;
}
