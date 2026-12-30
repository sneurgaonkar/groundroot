// The newest weekly review that someone approved. Whether a draft waits is not
// for this door: owners and editors see that in Groundroot itself.
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/index.ts";
import { moduleSettings, outputs } from "../db/schema.ts";

export const REVIEW_MODULE = "weekly-review";
/** The rest of the body belongs to its page and isn't read here. */
const body = z.object({ summary: z.string().trim().min(1) });

export async function newestApprovedReview(db: Db): Promise<{ summary: string; approvedAt: Date } | null> {
  const [off] = await db.select({ id: moduleSettings.id }).from(moduleSettings).where(and(eq(moduleSettings.id, REVIEW_MODULE), eq(moduleSettings.enabled, false)));
  if (off) return null;
  const rows = await db.select({ body: outputs.bodyJson, approvedAt: outputs.approvedAt, updatedAt: outputs.updatedAt }).from(outputs)
    .where(and(eq(outputs.module, REVIEW_MODULE), eq(outputs.status, "approved"))).orderBy(desc(outputs.approvedAt), desc(outputs.createdAt)).limit(5);
  for (const row of rows) {
    const read = body.safeParse(row.body);
    if (read.success) return { summary: read.data.summary, approvedAt: row.approvedAt ?? row.updatedAt };
  }
  return null;
}
