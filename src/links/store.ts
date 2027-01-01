// What is kept about the look for links: when the round began, and how each
// page went. The suggestions have a table of their own.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { idFrom } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { outputs } from "../db/schema.ts";
import type { Looked } from "../metrics/links.ts";

const MODULE = "links", PAGE = "links_page", ROUND = "links_round", ROUND_ID = "links_round";
const round = z.object({ startedAt: z.iso.datetime() });
const page = z.object({
  state: z.enum(["ok", "failed", "refused", "unanswered"]), cut: z.boolean(),
  /** Of the approved links from this page: those that stand on the website by now, and those whose words are gone. By the address they lead to. */
  live: z.array(z.string()), gone: z.array(z.string()),
});
export type PageNote = z.output<typeof page>;

export async function startedAt(db: Db): Promise<Date | null> {
  const [row] = await db.select({ body: outputs.bodyJson }).from(outputs).where(and(eq(outputs.id, ROUND_ID), eq(outputs.module, MODULE))).limit(1);
  return row ? new Date(round.parse(row.body).startedAt) : null;
}
const saved = (id: string, kind: string, url: string | null, body: PageNote | z.output<typeof round>, now: Date) => ({ id, module: MODULE, kind, subjectRef: url, bodyJson: body, sourcesJson: [], status: "approved" as const, createdAt: now, updatedAt: now });
export const saveRound = (db: Db, now: Date) => {
  const row = saved(ROUND_ID, ROUND, null, { startedAt: now.toISOString() }, now);
  return db.insert(outputs).values(row).onConflictDoUpdate({ target: outputs.id, set: { bodyJson: row.bodyJson, updatedAt: now } });
};
export async function savePage(db: Db, url: string, note: PageNote, now: Date): Promise<void> {
  const row = saved(await idFrom("links_", url), PAGE, url, note, now);
  await db.insert(outputs).values(row).onConflictDoUpdate({ target: outputs.id, set: { bodyJson: note, updatedAt: now } });
}
export async function pageNotes(db: Db): Promise<(Looked & PageNote)[]> {
  const rows = await db.select({ url: outputs.subjectRef, at: outputs.updatedAt, body: outputs.bodyJson }).from(outputs).where(and(eq(outputs.module, MODULE), eq(outputs.kind, PAGE)));
  return rows.flatMap(({ url, at, body }) => (url ? [{ url, at, ...page.parse(body) }] : []));
}
