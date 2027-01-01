// The Content report: every article on the website, with one thing to do for
// each. The rules are in ../content/rules.ts.
import { addDays, formatDay } from "../../core/dates.ts";
import { lastSiteRead, listSitePages, pageKey } from "../../site/index.ts";
import { sql } from "drizzle-orm";
import { compared, expected, TREND_WEEKS } from "../board.ts";
import { readContent, type Judged } from "../content/articles.ts";
import { ACTIONS, CONTENT_WEEKS, wordsOf as wordsOfVerdict, type Action } from "../content/rules.ts";
import { lastWeekStart, weeksUpTo } from "../periods.ts";
import { bucket, searchSource } from "../search/read.ts";
import { standoutsOf } from "../standouts.ts";
import { USUAL_WEEKS } from "../usual.ts";
import type { MetricsContext, Period, WeekPoint } from "../types.ts";
import { numberOf, trendOf, windows, type Report, type ReportCard, type ReportTable } from "./shape.ts";
import { isoOf, searchPart } from "./search-words.ts";
import { OWN } from "./words.ts";

export { wordsOfVerdict };
/** All articles with what to do for each, as the report counts them. */
export const readArticles = async (ctx: MetricsContext): Promise<Judged[]> => (await readContent(ctx, windows(ctx, CONTENT_WEEKS))).articles;

/** Each table goes this far. The main point counts all of them. */
export const ARTICLES_SHOWN = 100;
const TABLES: Record<Action, { title: string; short: string; note: string }> = {
  refresh: { title: "Refresh", short: "to refresh", note: "They lost clicks from Google. Bring them up to date." },
  merge: { title: "Merge", short: "to merge", note: "Another page of yours does better for the same search. Move what is good over there." },
  promote: { title: "Promote", short: "to promote", note: "Just below the first page of results. Link to them from your other pages." },
  redirect: { title: "Redirect", short: "to redirect", note: "Nobody finds them on Google. Send their address on to a page about the same thing." },
  remove: { title: "Remove", short: "to remove", note: "Nobody finds them, and no other website links to them. Read each one before you take it down: it may have readers that Google doesn't know of." },
  keep: { title: "Keep", short: "to keep", note: "Nothing to do for now." },
};
const LIST = new Intl.ListFormat("en-US");

export async function content(ctx: MetricsContext): Promise<Report> {
  const { period, before } = windows(ctx, CONTENT_WEEKS);
  const [{ articles, searches, pages, read }, site] = await Promise.all([readContent(ctx, { period, before }), lastSiteRead(ctx.db)]);
  const empty: Report = { report: "content", period, before, currency: ctx.workspace.currency, main: "", numbers: [], trend: null, standouts: { state: "nothing", say: "Nothing to compare yet.", held: [], found: [] }, tables: [], notes: [], asOf: null };
  if (articles.length === 0) {
    return { ...empty, main: pages === 0
      ? site && site.state !== "ok" && site.state !== "none" ? "Your website's list of pages couldn't be read last night, so there are no articles to show. Groundroot tries again tonight."
        : "Groundroot doesn't know your website's pages yet. Connect Google Search Console, or approve a fact in Brain named company.website with your address. The next night reads the list."
      : read < pages ? `Groundroot has read ${read} of your website's ${pages} pages and found no article among them so far. It reads on each night.` : `None of your website's ${pages} pages says that it is an article.` };
  }
  if (!searches) return { ...empty, main: `Your website has ${articles.length} ${articles.length === 1 ? "article" : "articles"}. To say what to do with them, Groundroot needs search numbers. Connect Google Search Console, or upload rankings.` };

  const weeks = await articleWeeks(ctx, period);
  const totals = (field: "clicks" | "views", half: 0 | 1) => articles.reduce((sum, one) => sum + one[field][half], 0);
  const cards = (["article_clicks", "article_views"] as const).filter((id) => id === "article_clicks" || searches.hasViews).map((id): ReportCard => {
    const field = id === "article_clicks" ? "clicks" : "views";
    const point = (day: string): WeekPoint => { const week = weeks.get(day); return { weekStart: day, value: week ? week[field] : null, complete: week?.final ?? false, definitionVersion: OWN[id].version }; };
    const usual = weeksUpTo(addDays(period.from, -7), USUAL_WEEKS).map((week) => point(week.from).value);
    const card: ReportCard = {
      definition: { id, ...OWN[id] }, period, currency: null, value: totals(field, 0), parts: [], against: [], late: false, sample: searches.source.sample, asOf: isoOf(searches.source.lastOkAt),
      complete: searches.whole[0] && ![...weeks].some(([day, week]) => day >= period.from && !week.final), notes: [], comparison: { state: "unknown", usual: null, say: "" }, expected: null,
      trend: weeksUpTo(lastWeekStart(ctx), TREND_WEEKS).map((week) => point(week.from)),
    };
    card.comparison = compared(card, true, usual, null);
    card.expected = expected(card);
    return card;
  });

  const by = new Map(ACTIONS.map((action) => [action, articles.filter((one) => one.verdict.action === action)]));
  const work = ACTIONS.filter((action) => action !== "keep" && by.get(action)!.length > 0);
  const busy = work.reduce((sum, action) => sum + by.get(action)!.length, 0);
  const main = busy === 0 ? `None of your ${articles.length} articles needs work right now.`
    : `${busy} of your ${articles.length} articles ${busy === 1 ? "needs" : "need"} work: ${LIST.format(work.map((action) => `${by.get(action)!.length} ${TABLES[action].short}`))}.`;

  const linked = articles.filter((one) => one.linksIn !== null).length;
  const linksOn = linked === 0 ? null : (await listSitePages(ctx.db)).map((page) => page.linksOn).filter((day) => day !== null).sort()[0] ?? null;
  return {
    ...empty, main, numbers: cards.map((card, i) => numberOf(card, searches.whole[1] ? totals(i === 0 ? "clicks" : "views", 1) : null)),
    trend: trendOf(cards[0]!, "Clicks from Google on all articles together, in each week."), standouts: standoutsOf(cards, ["article_clicks", "article_views"]),
    tables: ACTIONS.flatMap((action) => tableOf(action, by.get(action)!, period, searches.hasViews)),
    notes: [
      "Rules in code pick what to do with each article, and the same numbers always give the same answer. The AI may word the reason, never the numbers in it.",
      linked === 0 ? "How many websites link to an article isn't known. Upload a list of links under Connections, and articles that nobody links to can be told apart."
        : `Links come from a file as of ${formatDay(linksOn!)}${linked < articles.length ? `, and are known for ${linked} of ${articles.length} articles` : ""}.`,
      ...(read < pages ? [`Groundroot has read ${read} of your website's ${pages} pages so far. An article that wasn't read yet is missing here.`] : []),
      ...(site?.leftOut ?? []), ...searches.notes,
    ],
    asOf: isoOf(searches.source.lastOkAt),
  };
}

function tableOf(action: Action, all: Judged[], period: Period, hasViews: boolean): ReportTable[] {
  if (all.length === 0) return [];
  const lost = (one: Judged) => one.clicks[1] - one.clicks[0];
  const views = (one: Judged) => one.main?.views ?? 0;
  const rows = all.sort((a, b) => (action === "refresh" ? lost(b) - lost(a) : action === "promote" ? views(b) - views(a) : b.clicks[0] - a.clicks[0]) || (b.linksIn ?? 0) - (a.linksIn ?? 0) || (a.path < b.path ? -1 : 1)).slice(0, ARTICLES_SHOWN);
  const { title, note } = TABLES[action];
  return [{
    id: action, title: `${title}: ${all.length}`, note: `${note}${rows.length < all.length ? ` ${rows.length} of ${all.length} are shown.` : ""}`, rowTitle: "Article", bars: false,
    columns: [{ title: "Clicks", unit: "count" }, { title: `${CONTENT_WEEKS * 7} days before`, unit: "count" }, { title: "Seen", unit: "count" }, { title: "Place", unit: "place" }, { title: "Websites that link", unit: "count" }],
    rows: rows.map((one) => ({
      label: one.title ?? one.path, link: one.url, note: wordsOfVerdict(one.verdict), values: [...one.clicks, hasViews ? one.views[0] : null, one.place, one.linksIn],
      opens: [one.foundAs && one.clicks[0] > 0 ? { show: "found_clicks", part: searchPart({ page: one.foundAs, query: "" }), ...period } : null, null, null, null, null],
    })),
  }];
}

export type ArticleWeek = { clicks: number; views: number; final: boolean };
/** All articles together, for each week there is. */
export async function articleWeeks(ctx: MetricsContext, { to }: Period, from = addDays(to, -7 * (CONTENT_WEEKS + USUAL_WEEKS) + 1)): Promise<Map<string, ArticleWeek>> {
  const [source, site] = await Promise.all([searchSource(ctx), listSitePages(ctx.db)]);
  const found = new Map<string, ArticleWeek>();
  if (!source || source.sample !== site.some((page) => page.sample)) return found;
  const keys = new Set(site.filter((page) => page.kind === "article").map((page) => pageKey(page.url)));
  const rows = await ctx.db.all<{ week: string; page: string; clicks: number; views: number; final: number }>(sql`
    select week_start as week, page, clicks, impressions as views, is_final as final from search_rows where source_id = ${source.id} and query = '' and page <> '' and week_start >= ${from} and week_start <= ${to}`);
  for (const row of rows) {
    const start = bucket(row.week, from);
    const week = found.get(start) ?? { clicks: 0, views: 0, final: true };
    if (row.final === 0) week.final = false;
    if (keys.has(pageKey(row.page))) { week.clicks += row.clicks; week.views += row.views; }
    found.set(start, week);
  }
  return found;
}
