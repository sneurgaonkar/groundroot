// What is kept about a look at a company's website: when, how it went, which
// articles were read and which sentences were already judged. What was found
// has a table of its own.
import { z } from "zod";
import { idFrom } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { outputs } from "../db/schema.ts";

export const MODULE = "accounts", VISIT = "news_visit";
/** It starts with the company's ID, so that a sample company's note goes with the sample. */
export const visitId = (companyId: string): string => `${companyId}_news_visit`;
export const visitBody = z.object({
  /** "unclear": the AI gave no answer we can use. */
  state: z.enum(["ok", "refused", "failed", "unclear"]), left: z.array(z.enum(["news", "careers"])),
  /** Fingerprints of pages and sentences, so that none is read or judged twice. */
  read: z.array(z.string()), judged: z.array(z.string()),
});
export type Visit = z.output<typeof visitBody>;
/** The newest of each. An older article is no news any more. */
const KEPT = 300;

export const printOf = (...parts: string[]): Promise<string> => idFrom("", ...parts).then((id) => id.slice(0, 16));
export async function saveVisit(db: Db, companyId: string, visit: Visit, now: Date): Promise<void> {
  const body: Visit = { ...visit, read: visit.read.slice(-KEPT), judged: visit.judged.slice(-KEPT) };
  await db.insert(outputs).values({ id: visitId(companyId), module: MODULE, kind: VISIT, subjectRef: companyId, bodyJson: body, sourcesJson: [], status: "approved", createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: outputs.id, set: { bodyJson: body, updatedAt: now } });
}
