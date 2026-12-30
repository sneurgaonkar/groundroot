// Keeps `site_pages` up to date: each night the website's own list of pages,
// and then the text of some of them, the ones that waited longest first. Only
// a page's title, dates and length are kept, never its text.
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { gate, type Fetch } from "../brain/website.ts";
import { idFrom } from "../core/ids.ts";
import { jsonChunks } from "../db/bulk.ts";
import type { Db } from "../db/index.ts";
import { outputs, SAMPLE_PREFIX, sitePages } from "../db/schema.ts";
import { ownWebsite } from "./address.ts";
import { readSitePage } from "./page.ts";
import { readSitemap } from "./sitemap.ts";

export const SITE_TABLES = ["facts", "sources", "site_pages", "outputs"];
const DAY = 86_400_000;
/** A night reads this many pages, four at a time. With 2,000 pages, the first round takes three weeks. */
export const NIGHT = { pages: 100, atOnce: 4, allMs: 120_000 };
const READ_AGAIN_DAYS = 28;
/** One that couldn't be read is asked again sooner, but not every night. */
const TRY_AGAIN_DAYS = 7;
/** A page that hasn't been on the list for this long isn't one of the website's any more. A list can be broken for a day or two. */
const GONE_DAYS = 7;
const FORGET_DAYS = 90;

const ID = "site_read";
const about = z.object({ website: z.string(), state: z.enum(["ok", "none", "refused", "failed"]), at: z.iso.datetime(), listed: z.number(), complete: z.boolean(), leftOut: z.array(z.string()) });
/** How the last look at the website's list went. */
export type SiteRead = z.output<typeof about>;

const isSample = sql`${sitePages.id} glob ${`${SAMPLE_PREFIX}*`}`;
const notSample = sql`id not glob ${`${SAMPLE_PREFIX}*`}`;

export type SitePage = Omit<typeof sitePages.$inferSelect, "createdAt" | "updatedAt" | "kind"> & { kind: "article" | "page"; sample: boolean };
/** The website's pages as of the last good list. The sample's count only while there are none of your own, and never both. */
export async function listSitePages(db: Db, only?: "sample"): Promise<SitePage[]> {
  const side = only ? sql`1` : sql`(not exists (select 1 from site_pages where ${notSample}))`;
  const rows = await db.select().from(sitePages).where(sql`${isSample} = ${side}
    and ${sitePages.lastSeenAt} >= (select max(last_seen_at) from site_pages where (id glob ${`${SAMPLE_PREFIX}*`}) = ${side}) - ${GONE_DAYS * DAY}`).orderBy(sitePages.url);
  return rows.map(({ createdAt: _c, updatedAt: _u, kind, ...row }) => ({ ...row, kind: kind === "article" ? "article" : "page", sample: row.id.startsWith(SAMPLE_PREFIX) }));
}

export async function lastSiteRead(db: Db): Promise<SiteRead | null> {
  const [row] = await db.select({ body: outputs.bodyJson }).from(outputs).where(and(eq(outputs.id, ID), eq(outputs.module, "site"))).limit(1);
  return about.safeParse(row?.body).data ?? null;
}

type Tools = { env: Pick<Env, "DB" | "ENCRYPTION_SECRET">; db: Db; fetcher: Fetch };
/** The nightly look. Safe to repeat: a second run only reads the next pages. */
export async function updateSitePages(tools: Tools, now: Date, night = NIGHT): Promise<{ listed: number; read: number } | null> {
  const { env, db, fetcher } = tools;
  const website = await ownWebsite(tools);
  if (!website) return null;
  const { state, pages, leftOut, complete } = await readSitemap(fetcher, website);
  const rows = await Promise.all(pages.map(async ({ url, changedOn }) => [await idFrom("", "site_page", url), url, changedOn]));
  const at = now.getTime();
  // `updated_at` is when we last read the page itself, and 0 before that. So everything else here leaves it alone.
  // A newer date in the list counts as a change only if it's not older than our last look.
  const save = env.DB.prepare(`INSERT INTO site_pages (id, created_at, updated_at, url, changed_on, first_seen_at, last_seen_at)
    SELECT value ->> 0, ?2, 0, value ->> 1, value ->> 2, ?2, ?2 FROM json_each(?1) WHERE true
    ON CONFLICT (url) DO UPDATE SET last_seen_at = excluded.last_seen_at,
      updated_at = CASE WHEN excluded.changed_on > coalesce(site_pages.changed_on, '') AND excluded.changed_on >= date(site_pages.updated_at / 1000, 'unixepoch') THEN 0 ELSE site_pages.updated_at END`);
  const read: SiteRead = { website, state, at: now.toISOString(), listed: pages.length, complete, leftOut };
  const note = { module: "site", kind: "site_read", subjectRef: website, bodyJson: read, sourcesJson: [], status: "approved" as const, updatedAt: now };
  for (const chunk of jsonChunks(rows)) await save.bind(chunk, at).run();
  // Pages of another website, from before the owner named this one.
  const host = new URL(website).hostname.replace(/^www\./, "");
  if (state === "ok") await db.delete(sitePages).where(sql`not ${isSample} and ${sitePages.url} not glob ${`https://${host}/*`} and ${sitePages.url} not glob ${`https://www.${host}/*`}`);
  // Only a list that was read to its end can say that a page is gone.
  if (state === "ok" && complete) await db.delete(sitePages).where(sql`not ${isSample} and ${sitePages.lastSeenAt} < ${at - FORGET_DAYS * DAY}`);
  await db.insert(outputs).values({ id: ID, ...note }).onConflictDoUpdate({ target: outputs.id, set: note });
  return { listed: pages.length, read: await readSome(tools, now, night) };
}

async function readSome({ db, fetcher }: Tools, now: Date, { pages: most, atOnce, allMs }: typeof NIGHT): Promise<number> {
  const at = now.getTime();
  const due = await db.select({ id: sitePages.id, url: sitePages.url }).from(sitePages)
    .where(sql`not ${isSample} and ${sitePages.lastSeenAt} >= ${at - GONE_DAYS * DAY} and ${sitePages.updatedAt} < ${at - READ_AGAIN_DAYS * DAY}`).orderBy(sitePages.updatedAt, sitePages.url).limit(most);
  const deadline = Date.now() + allMs;
  const door = gate(fetcher, undefined, deadline);
  let read = 0;
  for (let from = 0; from < due.length && Date.now() < deadline; from += atOnce) {
    await Promise.all(due.slice(from, from + atOnce).map(async ({ id, url }) => {
      const found = await readSitePage(fetcher, url, { door });
      const set = found.state === "ok"
        ? { title: found.page.title, kind: found.page.kind, publishedOn: found.page.publishedOn, words: found.page.words, ...(found.page.changedOn && { changedOn: found.page.changedOn }), updatedAt: now }
        : { updatedAt: new Date(at - (READ_AGAIN_DAYS - TRY_AGAIN_DAYS) * DAY) };
      await db.update(sitePages).set(set).where(eq(sitePages.id, id));
      if (found.state === "ok") read++;
    }));
  }
  return read;
}
