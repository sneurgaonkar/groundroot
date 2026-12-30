// Where watched pages and what they told are kept. The last text of a page is
// a file, and each change is a row in `outputs`.
import { and, eq, lt, notInArray } from "drizzle-orm";
import { z } from "zod";
import type { Cleaner } from "../your-data/clean.ts";
import { outputs, watchedPages } from "../db/schema.ts";
import type { Db } from "../db/index.ts";

export const FOLDER = "watched/";
export const fileOf = (pageId: string): string => `${FOLDER}${pageId}.txt`;

export const MODULE = "signals";
export const CHANGE = "page_change";
export const HIDDEN = "account_hidden";
export const HIDDEN_DAYS = 30;

/** What an `outputs` row of the kind "page_change" holds. `subject_ref` is the page. */
export const changeBody = z.object({
  url: z.string(), title: z.string().nullable(), added: z.array(z.string()), removed: z.array(z.string()), more: z.number(),
  /** Written by the AI from these lines and checked against them. null without one. */
  summary: z.string().nullable(),
});
export type ChangeBody = z.output<typeof changeBody>;

async function* files(env: Pick<Env, "FILES">): AsyncGenerator<string> {
  for (let cursor: string | undefined, more = true; more;) {
    const list = await env.FILES.list({ prefix: FOLDER, cursor });
    for (const { key } of list.objects) yield key;
    more = list.truncated;
    cursor = list.truncated ? list.cursor : undefined;
  }
}

/** Files and changes whose page is gone, such as after a restore, a removal that stopped halfway, or a page that was about someone who is forgotten. A company is no longer hidden after its 30 days. */
export async function dropOrphans(env: Env, db: Db, now: Date): Promise<void> {
  const known = new Set((await db.select({ id: watchedPages.id }).from(watchedPages)).map(({ id }) => fileOf(id)));
  for await (const key of files(env)) if (!known.has(key)) await env.FILES.delete(key);
  await db.batch([
    db.delete(outputs).where(and(eq(outputs.module, MODULE), eq(outputs.kind, CHANGE), notInArray(outputs.subjectRef, db.select({ id: watchedPages.id }).from(watchedPages)))),
    db.delete(outputs).where(and(eq(outputs.module, MODULE), eq(outputs.kind, HIDDEN), lt(outputs.createdAt, new Date(now.getTime() - HIDDEN_DAYS * 86_400_000)))),
  ]);
}

/** The last text of every page, for the export. */
export async function watchedFiles(env: Pick<Env, "FILES">): Promise<string[]> {
  const found: string[] = [];
  for await (const key of files(env)) found.push(key);
  return found;
}

/** A saved page that names the person goes as a whole. The next check reads the page afresh, and compares from there. */
export async function cleanWatched(env: Pick<Env, "FILES">, clean: Cleaner, apply: boolean): Promise<number> {
  let count = 0;
  for (const key of await watchedFiles(env)) {
    const file = await env.FILES.get(key);
    if (!file) continue; // someone stopped watching it a moment ago
    const { named, quoted } = clean.text(await file.text());
    if (!named && !quoted) continue;
    count++;
    if (apply) await env.FILES.delete(key);
  }
  return count;
}
