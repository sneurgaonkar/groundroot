// Looks at the website's own pages, a few at a time: reads one, makes the short
// list, asks the AI which words to link, and saves what passed the checks. A
// page counts as done only when that is saved, so stopping halfway loses
// nothing and repeating it does no harm.
import { and, eq, sql } from "drizzle-orm";
import { aiState, type AskModel } from "../ai/index.ts";
import { gate, type Fetch } from "../brain/website.ts";
import { PER_PAGE, PER_ROUND, PER_TARGET } from "../core/api/links.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { idFrom, newId } from "../core/ids.ts";
import type { JobContext } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { linkSuggestions, moduleSettings, outputs, SAMPLE_PREFIX } from "../db/schema.ts";
import { countRound } from "../metrics/links.ts";
import { codeOf } from "../ops/errors.ts";
import { finishFailed, finishOk, takeLock } from "../ops/locks.ts";
import { listSitePages, pageKey, readSitePage, type SitePage, type SiteText } from "../site/index.ts";
import { sentencesIn, stillThere, Targets } from "./find.ts";
import { pickLinks } from "./pick.ts";
import { pageNotes, savePage, saveRound, startedAt, type PageNote } from "./store.ts";

defineErrors({
  links_no_pages: { status: 409, what: "Groundroot doesn't know your website's pages yet.", next: "An owner picks the website for Search Console under Connections, or an editor approves a public fact named company.website in Brain. The list of pages is read the night after." },
  links_busy: { status: 409, what: "Someone else is looking for links right now.", next: "Wait a minute, then reload the page." },
});

export const LINK_TABLES = ["site_pages", "link_suggestions", "outputs", "jobs", "ai_runs", "workspace", "module_settings"];
const LOCK = "links_look", LOCK_MINUTES = 8;
/** While someone waits, and in the morning. It stops starting pages after `allMs`. */
export const SOME = { pages: 8, atOnce: 4, allMs: 40_000 };
export const MORNING = { pages: 100, atOnce: 4, allMs: 240_000 };
const AGAIN_DAYS = 28;

export type Tools = { env: Env; db: Db; ask: AskModel; fetcher: Fetch; now: Date };
type Suggestion = typeof linkSuggestions.$inferSelect;
export type Result = { looked: number; found: number; left: number; /** Why it stopped before its time. */ code: string | null };

/** `begin` returns whether a finished or missing round may be followed by a new one, given when the last one began. */
export async function lookForLinks(tools: Tools, begin: (last: Date | null) => boolean, size = SOME, onStart?: () => Promise<unknown>): Promise<Result> {
  const { env, db, now } = tools;
  const pages = (await listSitePages(db)).filter((page) => !page.sample);
  if (pages.length === 0) throw new AppError("links_no_pages");
  const ai = await aiState(env, db, now);
  if (ai !== "on") throw new AppError(ai === "off" ? "ai_off" : "ai_limit");
  const token = newId();
  if (!(await takeLock(db, LOCK, token, now, LOCK_MINUTES))) throw new AppError("links_busy");
  try {
    const urls = pages.map((page) => page.url);
    let from = await startedAt(db);
    let { left } = countRound(urls, await pageNotes(db), from, PER_ROUND);
    if (left.length === 0 && begin(from)) {
      await tidy(db);
      await saveRound(db, now);
      await onStart?.();
      from = now;
      ({ left } = countRound(urls, await pageNotes(db), from, PER_ROUND));
    }
    const result = await lookAt(tools, pages, left, size);
    await finishOk(db, LOCK, token, new Date(Math.max(Date.now(), now.getTime())));
    return { ...result, left: left.length - result.looked };
  } catch (error) {
    await finishFailed(db, LOCK, token, codeOf(error));
    throw error;
  }
}

/** What stands on pages that aren't the website's any more. What somebody decided stays. */
async function tidy(db: Db): Promise<void> {
  const own = sql`(select url from site_pages where id not glob ${`${SAMPLE_PREFIX}*`})`;
  await db.batch([
    db.delete(linkSuggestions).where(sql`${linkSuggestions.status} = 'open' and ${linkSuggestions.id} not glob ${`${SAMPLE_PREFIX}*`} and (${linkSuggestions.fromUrl} not in ${own} or ${linkSuggestions.toUrl} not in ${own})`),
    db.delete(outputs).where(sql`${outputs.module} = 'links' and ${outputs.kind} = 'links_page' and ${outputs.subjectRef} not in ${own}`),
  ]);
}

async function lookAt(tools: Tools, pages: readonly SitePage[], left: readonly string[], { pages: most, atOnce, allMs }: typeof SOME): Promise<Omit<Result, "left">> {
  const deadline = Date.now() + allMs, targets = new Targets(pages);
  // Reading a page has its own limit. This one is for the website's rules, which are asked for once.
  const door = gate(tools.fetcher, undefined, deadline + 30_000);
  let looked = 0, found = 0, code: string | null = null;
  for (let at = 0; at < Math.min(most, left.length) && code === null && Date.now() < deadline; at += atOnce) {
    for (const one of await Promise.allSettled(left.slice(at, Math.min(at + atOnce, most)).map((url) => lookAtOne(tools, targets, url, door)))) {
      if (one.status === "fulfilled") { looked++; found += one.value; } else code = codeOf(one.reason);
    }
  }
  // Nothing worked, so whoever asked has to hear why.
  if (looked === 0 && code !== null) throw new AppError(code);
  return { looked, found, code };
}

async function lookAtOne({ env, db, ask, fetcher, now }: Tools, targets: Targets, url: string, door: ReturnType<typeof gate>): Promise<number> {
  const save = (note: Partial<PageNote>) => savePage(db, url, { state: "ok", cut: false, live: [], gone: [], ...note }, now);
  const read = await readSitePage(fetcher, url, { door });
  // One that leads to another page is that page's turn.
  if (read.state !== "ok" || pageKey(read.page.url) !== pageKey(url)) { await save({ state: read.state === "refused" ? "refused" : "failed" }); return 0; }
  const { page } = read;
  const linked = new Set(page.links.flatMap((link) => (URL.canParse(link, page.url) ? pageKey(new URL(link, page.url).href) ?? [] : [])));
  const { live, gone, kept } = await compare(db, url, page, linked);
  const known = await db.select({ toUrl: linkSuggestions.toUrl }).from(linkSuggestions).where(eq(linkSuggestions.fromUrl, url));
  const full = await db.select({ toUrl: linkSuggestions.toUrl }).from(linkSuggestions).where(sql`${linkSuggestions.status} <> 'rejected'`).groupBy(linkSuggestions.toUrl).having(sql`count(*) >= ${PER_TARGET}`);
  const skip = new Set([pageKey(url)!, ...linked, ...[...known, ...full].map(({ toUrl }) => pageKey(toUrl) ?? toUrl)]);
  const used = new Set(kept.map((one) => one.sentence));
  const sentences = sentencesIn(page.prose).filter(({ text }) => !used.has(text));
  let found = 0;
  let state: PageNote["state"] = "ok";
  try {
    for (const { target, sentence, phrase } of await pickLinks({ env, db, now }, ask, page.title ?? "", targets.shortlist(sentences, skip), PER_PAGE - kept.length)) {
      found += await suggest(db, { fromUrl: url, toUrl: target.url, phrase, sentence: sentence.text }, now);
    }
  } catch (error) {
    // Its answer made no sense twice. The page says so, and the next round asks again. Anything else would hit the next page too.
    if (codeOf(error) !== "ai_unreadable") throw error;
    state = "unanswered";
  }
  await save({ state, cut: page.cut, live, gone });
  return found;
}

/** Holds what was suggested before against the page as it is now. A suggestion nobody decided about goes when it no longer fits. */
async function compare(db: Db, url: string, page: SiteText, linked: ReadonlySet<string>): Promise<{ live: string[]; gone: string[]; kept: Suggestion[] }> {
  const rows = await db.select().from(linkSuggestions).where(and(eq(linkSuggestions.fromUrl, url), sql`${linkSuggestions.status} <> 'rejected'`));
  const isLive = (one: Suggestion) => linked.has(pageKey(one.toUrl) ?? "");
  const stands = (one: Suggestion) => stillThere(page.prose, one.sentence, one.phrase);
  const over = rows.filter((one) => one.status === "open" && (isLive(one) || (!page.cut && !stands(one))));
  for (const { id } of over) await db.delete(linkSuggestions).where(and(eq(linkSuggestions.id, id), eq(linkSuggestions.status, "open")));
  const kept = rows.filter((one) => !over.includes(one)), approved = kept.filter((one) => one.status === "approved");
  return { kept, live: approved.filter(isLive).map((one) => one.toUrl), gone: approved.filter((one) => !isLive(one) && !page.cut && !stands(one)).map((one) => one.toUrl) };
}

/** Both limits are checked in the same statement, because several pages are looked at together. */
async function suggest(db: Db, { fromUrl, toUrl, phrase, sentence }: Pick<Suggestion, "fromUrl" | "toUrl" | "phrase" | "sentence">, now: Date): Promise<number> {
  const id = await idFrom("", "link", fromUrl, toUrl), at = now.getTime();
  const { meta } = await db.run(sql`insert into link_suggestions (id, created_at, updated_at, from_url, to_url, phrase, sentence, status)
    select ${id}, ${at}, ${at}, ${fromUrl}, ${toUrl}, ${phrase}, ${sentence}, 'open'
    where (select count(*) from link_suggestions where from_url = ${fromUrl} and status <> 'rejected') < ${PER_PAGE}
      and (select count(*) from link_suggestions where to_url = ${toUrl} and status <> 'rejected') < ${PER_TARGET}
    on conflict do nothing`);
  return meta.changes;
}

/** Each morning: what is left of a round, and once a month a new one. Never the first one, because that is a person's choice. */
export async function linksInTheMorning({ env, db, now }: JobContext, ask: AskModel, fetcher: Fetch = (url, init) => fetch(url, init)): Promise<void> {
  const [setting] = await db.select({ enabled: moduleSettings.enabled }).from(moduleSettings).where(eq(moduleSettings.id, "write"));
  if (setting?.enabled === false || (await startedAt(db)) === null) return;
  try {
    await lookForLinks({ env, db, ask, fetcher, now }, (last) => last !== null && now.getTime() - last.getTime() >= AGAIN_DAYS * 86_400_000, MORNING);
  } catch (error) {
    // The page says each of these, and nothing is broken.
    if (!["ai_off", "ai_limit", "links_no_pages", "links_busy"].includes(codeOf(error))) throw error;
  }
}
