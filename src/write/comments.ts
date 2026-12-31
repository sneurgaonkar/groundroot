// The comments of the quality check, as they are stored: which version of the
// text they are about, and which of them stop a draft.
import { eq } from "drizzle-orm";
import { z } from "zod";
import { aiPart, AREAS, type draftView } from "../core/api/write.ts";
import { fingerprint } from "../core/crypto.ts";
import type { Db } from "../db/index.ts";
import { reviewComments, type outputs } from "../db/schema.ts";
import { findSensitive, type Sensitive } from "./sensitive.ts";

export const textHash = (env: Env, text: string): Promise<string> => fingerprint(env.ENCRYPTION_SECRET, "write.text", text);

/** About the check itself. It stands in `sources_json`, so that a check isn't a change of the draft. */
export const reviewed = z.object({ hash: z.string(), at: z.iso.datetime(), by: z.string(), ai: z.object({ language: aiPart, buyer: aiPart }), more: z.boolean(), leftOut: z.boolean() });
export type Reviewed = z.output<typeof reviewed>;
export type StoredComment = typeof reviewComments.$inferSelect;

export const commentsOf = (db: Db, id: string): Promise<StoredComment[]> => db.select().from(reviewComments).where(eq(reviewComments.outputId, id)).limit(500);

/** The area stands in the ID, because the row has no field for it. A stop for a missing source has none. */
export const topicPrefix = (area: Sensitive["area"]) => `topic_${area}_`;
export const areaOf = (id: string): Sensitive["area"] | null => AREAS.find((area) => id.startsWith(topicPrefix(area))) ?? null;

/**
 * What needs a sign-off: what the words give away, and what the AI saw in the
 * last check. That stays until its sentence is gone, so an edit somewhere else
 * can't make it disappear.
 */
export function stopsIn(text: string, comments: readonly StoredComment[]): Sensitive[] {
  const found = findSensitive(text);
  for (const { id, quote } of comments) {
    const area = areaOf(id);
    if (area && text.includes(quote) && !found.some((one) => one.area === area && (one.text === quote || one.text.includes(quote)))) found.push({ area, text: quote });
  }
  return found;
}

const GRADE = { must: 0, should: 1, small: 2 } as const;
type Row = typeof outputs.$inferSelect;
export function reviewOf(row: Pick<Row, "sourcesJson">, text: string, hash: string, comments: readonly StoredComment[], names: ReadonlyMap<string, string>): z.output<typeof draftView>["review"] {
  const about = reviewed.safeParse((row.sourcesJson as { review?: unknown } | null)?.review).data;
  if (!about) return null;
  const shown = comments.filter((one) => one.textHash === about.hash)
    .sort((a, b) => GRADE[a.grade] - GRADE[b.grade] || text.indexOf(a.quote) - text.indexOf(b.quote) || (a.id < b.id ? -1 : 1));
  return { current: about.hash === hash, at: about.at, by: names.get(about.by) ?? null, ai: about.ai, more: about.more, leftOut: about.leftOut, comments: shown.map(({ id, pass, grade, quote, note, status }) => ({ id, pass, grade, quote, note, status })) };
}
