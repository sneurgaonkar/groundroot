// Watched pages: adding, checking and removing them, and what a check finds.
// A page that asks programs not to visit is left alone from then on. Only a
// person can ask again, and even then its robots.txt is read first.
import { and, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import type { AskModel } from "../ai/index.ts";
import { mayEdit, type Person } from "../brain/person.ts";
import { publicAddress, readPage, type Fetch } from "../brain/website.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import { MOST_PAGES, type signalsApi } from "../core/api/signals.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { idFrom, newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { outputs, SAMPLE_PREFIX, watchedPages } from "../db/schema.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { compare } from "./compare.ts";
import { CHANGE, fileOf, MODULE, type ChangeBody } from "./store.ts";
import { tell } from "./tell.ts";

defineErrors({
  watch_address: { status: 400, what: "We can't watch that address.", next: "Enter the address of a public page that starts with https, such as https://quillmere.example/pricing." },
  watch_known: { status: 409, what: "This page is already on your list.", next: "Look for it under the pages you watch." },
  watch_full: { status: 409, what: `You already watch ${MOST_PAGES} pages, which is as many as fit.`, next: "Stop watching one, then add this one." },
  watch_refused: { status: 409, what: "This page asks programs not to visit, so we leave it alone.", next: "Look at it yourself now and then, or pick another page of that website." },
  watch_unreadable: { status: 503, what: "We couldn't read that page.", next: "Check that it opens in your browser without signing in. Some pages build their text in the browser, and we can't read those." },
  watch_sample: { status: 409, what: "This page belongs to the sample company, so it doesn't exist on the web.", next: "Add a page of your own to see a real check." },
});

export type Tools = { env: Env; db: Db; ask: AskModel; fetcher: Fetch; recipe: string; /** How long to wait for the AI, when a person is waiting too. */ timeoutMs?: number };
/** Tries in a row before a page is flagged. One bad morning is no news. */
export const MISSES = 3;
type Page = typeof watchedPages.$inferSelect;
type State = "ok" | "refused" | "failed";

const isSample = (id: string) => id.startsWith(SAMPLE_PREFIX);
const notSample = sql`${watchedPages.id} not glob ${`${SAMPLE_PREFIX}*`}`;
const note = (db: Db, by: Person, action: string, targetId: string) => auditInsert(db, { actorId: by.id, action, targetKind: "watched_page", targetId, result: "ok", ipHash: by.ipHash });
const hashOf = (text: string) => idFrom("", text);

export async function addPage({ env, db, fetcher }: Pick<Tools, "env" | "db" | "fetcher">, by: Person, { address, kind }: z.output<(typeof signalsApi)["addPage"]["body"]>, own: string, now = new Date()): Promise<{ id: string }> {
  const url = publicAddress(address, own)?.href;
  if (!url) throw new AppError("watch_address");
  const checks = {
    no_access: mayEdit(db, by),
    watch_known: sql`not exists (select 1 from ${watchedPages} where ${watchedPages.url} = ${url})`,
    watch_full: sql`(select count(*) from ${watchedPages} where ${notSample}) < ${MOST_PAGES}`,
  };
  // Asked before the visit too, so that a page nobody can add isn't visited.
  for (const [code, check] of Object.entries(checks)) {
    const [row] = await db.all<{ ok: number }>(sql`select iif(${check}, 1, 0) as ok`);
    if (!row?.ok) throw new AppError(code);
  }
  const read = await readPage(fetcher, url, own);
  if (read.state !== "ok") throw new AppError(read.state === "refused" ? "watch_refused" : "watch_unreadable");
  const id = newId();
  // The file first: a page without one would only start comparing a day later, and a file without a page is swept up.
  await env.FILES.put(fileOf(id), read.text, { customMetadata: { cut: read.cut ? "yes" : "no" } });
  try {
    await changeIf(db, checks, [
      db.insert(watchedPages).values({ id, url, kind, title: read.title || null, lastHash: await hashOf(read.text), lastSeenAt: now, lastState: "ok", addedBy: by.id }),
      note(db, by, "signal.page_add", id),
    ]);
  } catch (error) {
    await env.FILES.delete(fileOf(id));
    throw error;
  }
  return { id };
}

export async function removePage({ env, db }: Pick<Tools, "env" | "db">, by: Person, id: string): Promise<void> {
  await env.FILES.delete(fileOf(id)); // first, so that a second try can still finish
  await changeIf(db, { no_access: mayEdit(db, by), not_found: sql`exists (select 1 from ${watchedPages} where ${watchedPages.id} = ${id})` }, [
    db.delete(outputs).where(and(eq(outputs.module, MODULE), eq(outputs.kind, CHANGE), eq(outputs.subjectRef, id))),
    db.delete(watchedPages).where(eq(watchedPages.id, id)),
    note(db, by, "signal.page_remove", id),
  ]);
}

/** A person asks now instead of waiting for the morning. */
export async function checkNow(tools: Tools, by: Person, id: string): Promise<{ state: State; changed: boolean }> {
  const [page] = await tools.db.select().from(watchedPages).where(eq(watchedPages.id, id)).limit(1);
  if (!page) throw new AppError("not_found");
  if (isSample(id)) throw new AppError("watch_sample");
  await changeIf(tools.db, { no_access: mayEdit(tools.db, by) }, [note(tools.db, by, "signal.page_check", id)]);
  const { state, changed } = await check({ timeoutMs: 20_000, ...tools }, page, new Date());
  return { state, changed };
}

/**
 * Compares a page with its last text. The change is saved before the new text
 * is, so a check that stops in between finds the same change again, under the
 * same id, and nothing is lost or told twice.
 */
async function check(tools: Tools, page: Page, now: Date): Promise<{ state: State; changed: boolean; misses: number }> {
  const { env, db, fetcher } = tools;
  const update = (set: Partial<Page>) => db.update(watchedPages).set(set).where(eq(watchedPages.id, page.id)).returning({ id: watchedPages.id });
  const read = await readPage(fetcher, page.url);
  if (read.state !== "ok") {
    const misses = read.state === "refused" ? 0 : page.misses + 1;
    await update({ lastState: read.state, misses });
    return { state: read.state, changed: false, misses };
  }
  const file = await env.FILES.get(fileOf(page.id));
  const before = file && { text: await file.text(), cut: file.customMetadata?.cut === "yes" };
  // Without the old text, such as after a restore, today's becomes the one to compare with.
  const difference = before && before.text !== read.text ? compare(before, read) : null;
  const lastHash = await hashOf(read.text);
  if (difference) {
    const id = await idFrom("", page.id, page.lastSeenAt?.getTime() ?? null, await hashOf(before!.text), lastHash);
    const body: ChangeBody = { url: page.url, title: read.title || page.title, ...difference, summary: await summary(tools, difference, now) };
    await db.insert(outputs).values({ id, module: MODULE, kind: CHANGE, subjectRef: page.id, bodyJson: body, sourcesJson: [{ kind: "website", ref: page.url }], status: "draft", createdAt: now }).onConflictDoNothing();
  }
  if (before?.text !== read.text) await env.FILES.put(fileOf(page.id), read.text, { customMetadata: { cut: read.cut ? "yes" : "no" } });
  const kept = await update({ lastHash, lastSeenAt: now, lastState: "ok", misses: 0, title: read.title || page.title });
  if (kept.length === 0) {
    // Someone stopped watching it while it was being read.
    await env.FILES.delete(fileOf(page.id));
    await db.delete(outputs).where(and(eq(outputs.module, MODULE), eq(outputs.kind, CHANGE), eq(outputs.subjectRef, page.id)));
    return { state: "ok", changed: false, misses: 0 };
  }
  return { state: "ok", changed: difference !== null, misses: 0 };
}

/** The changed lines are what counts, so a check never fails over its one-line summary. */
async function summary({ env, db, ask, recipe, timeoutMs }: Tools, difference: Parameters<typeof tell>[3], now: Date): Promise<string | null> {
  try {
    return await tell({ env, db, now, timeoutMs }, ask, recipe, difference);
  } catch (error) {
    const code = codeOf(error);
    if (code !== "ai_off" && code !== "ai_limit") await recordError(db, code, "job:signals");
    return null;
  }
}

const AT_ONCE = 4;
/** The daily round. Pages that asked not to be visited are left out, and so are the sample's, which don't exist. */
export async function checkAll(tools: Tools, now: Date): Promise<{ status: "ok" | "partial"; inputIds: string[] }> {
  const pages = await tools.db.select().from(watchedPages).where(and(notSample, sql`${watchedPages.lastState} is not 'refused'`)).orderBy(watchedPages.id).limit(MOST_PAGES);
  let failed = false; // after three misses, as the page says too
  for (let at = 0; at < pages.length; at += AT_ONCE) {
    // One page's trouble must not cost the others their check.
    const results = await Promise.allSettled(pages.slice(at, at + AT_ONCE).map((page) => check(tools, page, now)));
    for (const result of results) {
      if (result.status === "rejected") await recordError(tools.db, codeOf(result.reason), "job:signals");
      if (result.status === "rejected" || result.value.misses >= MISSES) failed = true;
    }
  }
  return { status: failed ? "partial" : "ok", inputIds: pages.map(({ id }) => id) };
}
