// Puts together what is known about each of the website's articles: its own
// dates and links, what Google brought it, and which pages share its search.
import { addDays, localDay } from "../../core/dates.ts";
import { listSitePages, pageKey, pathOf, type SitePage } from "../../site/index.ts";
import { daySums } from "../days.ts";
import { competing } from "../reports/search.ts";
import { least, readSearches, type Searches, type SearchSum } from "../search/read.ts";
import { pickSources } from "../sources.ts";
import type { MetricsContext, Period } from "../types.ts";
import { decide, type Article, type Setting, type Verdict } from "./rules.ts";

export type Judged = Article & { key: string; /** The one address that Google knows it by, or null if there are several or none. */ foundAs: string | null; verdict: Verdict };
export type Content = { articles: Judged[]; searches: Searches | null; site: SitePage[]; /** Of all pages the website lists. */ pages: number; /** Pages that were read at least once, so we know what they are. */ read: number };

const addPair = ([a, b]: readonly [number, number], [c, d]: readonly [number, number]): [number, number] => [a + c, b + d];

export async function readContent(ctx: MetricsContext, periods: { period: Period; before: Period }): Promise<Content> {
  const [site, found, { visits, rows }] = await Promise.all([
    listSitePages(ctx.db), readSearches(ctx, periods, ["pages", "pairs"]),
    pickSources(ctx, ["visits"]).then(async ({ sources: { visits } }) => ({ visits, rows: visits ? await daySums(ctx, [{ metric: "page_sessions", sourceId: visits.id }], [periods.period], null) : [] })),
  ]);
  // The sample's pages with a real tool's numbers would mean nothing, and the other way around.
  const isSample = site.some((page) => page.sample);
  const searches = found && found.source.sample === isSample ? found : null;
  const counted = visits && (visits.route === "sample") === isSample ? rows : [];
  const visitsOf = new Map<string, number>();
  for (const { label, value } of counted) { const path = label.replace(/\/+$/, "") || "/"; visitsOf.set(path, (visitsOf.get(path) ?? 0) + value); }

  // One page can stand in Google under several addresses, such as with and without "www".
  const byKey = new Map<string, SearchSum>(), severalAddresses = new Set<string>();
  for (const row of searches?.pages ?? []) {
    const key = pageKey(row.page);
    if (!key) continue;
    const known = byKey.get(key);
    if (known) severalAddresses.add(key);
    byKey.set(key, known ? { ...known, clicks: addPair(known.clicks, row.clicks), views: addPair(known.views, row.views), unseen: addPair(known.unseen, row.unseen), place: known.clicks[0] >= row.clicks[0] ? known.place : row.place } : row);
  }
  const others = (searches?.pairs ?? []).filter((row) => !row.brand);
  const mainOf = new Map<string, SearchSum>();
  for (const row of others) {
    const key = pageKey(row.page), known = key && mainOf.get(key);
    if (key && row.place[0] !== null && (!known || row.views[0] > known.views[0] || (row.views[0] === known.views[0] && row.place[0] < known.place[0]!))) mainOf.set(key, row);
  }
  const shared = new Map(competing(others, searches?.hasViews ?? false).map((rows) => [rows[0]!.query, rows]));
  /** Weeks that were full and don't have a page. */
  const missed = unseenPage(searches);

  const articles = site.filter((page) => page.kind === "article").map((page): Omit<Judged, "verdict"> => {
    const key = pageKey(page.url)!;
    const row = byKey.get(key), top = mainOf.get(key);
    const group = top && shared.get(top.query);
    const best = group?.find((one) => pageKey(one.page) !== key);
    const isBest = !group || pageKey(group[0]!.page) === key || !group.some((one) => pageKey(one.page) === key);
    const clicks = row?.clicks ?? [0, 0], unseen = row?.unseen ?? missed;
    return {
      key, foundAs: row && !severalAddresses.has(key) ? row.page : null, url: page.url, path: pathOf(key), title: page.title, publishedOn: page.publishedOn, changedOn: page.changedOn, knownSince: knownSince(page, ctx), linksIn: page.linksIn,
      clicks, views: row?.views ?? [0, 0], unseen, least: least(clicks, unseen), place: row?.place[0] ?? null, visits: visitsOf.get(pathOf(key)) ?? null,
      main: top ? { query: top.query, views: top.views[0], place: top.place[0]!, part: searches!.hasViews ? top.views[0] / Math.max(1, row?.views[0] ?? top.views[0]) : 1 } : null,
      rival: best && !isBest ? { path: pathOf(pageKey(best.page)!), clicks: byKey.get(pageKey(best.page)!)?.clicks[0] ?? best.clicks[0] } : null,
    };
  });
  const [now, before] = articles.reduce((all, one) => addPair(all, one.clicks), [0, 0] as [number, number]);
  const setting: Setting = {
    to: periods.period.to, whole: searches?.whole.every(Boolean) ?? false, hasViews: searches?.hasViews ?? false,
    knowsAll: searches?.source.kind !== "seo_files", trend: before === 0 ? 1 : Math.min(1, now / before),
  };
  return { articles: articles.map((one) => ({ ...one, verdict: decide(one, setting) })), searches, site, pages: site.length, read: site.filter((page) => page.title !== null).length };
}

/** A page without any row can have been cut from every full week. */
const unseenPage = (searches: Searches | null): [number, number] => (searches?.cut ? [Math.max(1, ...searches.pages.map((one) => one.unseen[0])), Math.max(1, ...searches.pages.map((one) => one.unseen[1]))] : [0, 0]);
function knownSince({ publishedOn, changedOn, firstSeenAt }: SitePage, { workspace }: MetricsContext): string {
  const seen = localDay(firstSeenAt, workspace.timeZone);
  return [publishedOn, changedOn, seen].filter((day) => day !== null).sort()[0] ?? addDays(seen, 0);
}
