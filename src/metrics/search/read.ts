// The search numbers by week that the search and content reports count with:
// one source, two periods of whole weeks next to each other, and what is
// missing from them.
import { sql, type SQL } from "drizzle-orm";
import { SEARCH_CAPS } from "../../connectors/searches.ts";
import { SEARCH_DELAY_DAYS } from "../sources.ts";
import { addDays, daysBetween, formatDay } from "../../core/dates.ts";
import type { MetricsContext, Period } from "../types.ts";

/** Best first. The two never add up: a ranking tool guesses what Google knows. */
const KINDS = ["search_console", "seo_files"];
export type SearchSource = { id: string; kind: string; route: string; label: string; status: string; lastOkAt: number | null; sample: boolean; others: string[] };

/** `only` is for the pages of the sample company, which need its own numbers also when a real tool is connected. */
export async function searchSource({ db }: Pick<MetricsContext, "db">, only?: "sample"): Promise<SearchSource | null> {
  const all = await db.all<Omit<SearchSource, "sample" | "others"> & { createdAt: number }>(sql`
    select s.id, s.kind, s.route, s.label, s.status, s.last_ok_at as lastOkAt, s.created_at as createdAt from sources s
    where exists (select 1 from search_rows r where r.source_id = s.id)`);
  const rows = only ? all.filter((row) => row.route === "sample") : all;
  const rank = (row: (typeof rows)[number]) => Number(row.route === "sample") * 100 + Number(row.status === "disconnected") * 10 + KINDS.indexOf(row.kind);
  const [best, ...others] = rows.sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt);
  if (!best) return null;
  const { createdAt: _c, ...source } = best;
  return { ...source, sample: source.route === "sample", others: others.filter((one) => one.route !== "sample").map((one) => one.label) };
}

/** [this period, the one before] */
export type Pair = [number, number];
export type SearchSum = {
  page: string; query: string; brand: boolean; clicks: Pair; views: Pair;
  /** null without a row in that period. */
  place: [number | null, number | null];
  /** A week keeps only the rows that count most. A row that is missing from a full week had at most this many clicks there, so no fall is claimed that this could explain. */
  unseen: Pair;
};
export type RowKind = "pages" | "searches" | "pairs";
export type Searches = {
  source: SearchSource; period: Period; before: Period;
  pages: SearchSum[]; searches: SearchSum[]; pairs: SearchSum[];
  /** Is there something for every week of the period? */
  whole: [boolean, boolean];
  /** Does the source say how often something was seen? A list of rankings often doesn't. */
  hasViews: boolean;
  /** Did a week have more rows than we keep? */
  cut: boolean;
  notes: string[];
};

/** The first day of our week that a saved week falls into. The two differ in a file, and for a day after someone changed when weeks start. */
export const bucket = (week: string, from: string): string => addDays(from, 7 * Math.floor(daysBetween(from, week) / 7));

const which: Record<RowKind, SQL> = { pages: sql`r.query = '' and r.page <> ''`, searches: sql`r.page = '' and r.query <> ''`, pairs: sql`r.page <> '' and r.query <> ''` };
const KIND_LIST = Object.keys(which) as RowKind[];
const kindOf = sql`case when r.query = '' then 'pages' when r.page = '' then 'searches' else 'pairs' end`;

type Week = { week: string; kind: RowKind; rows: number; final: number; views: number };
export async function readSearches(ctx: MetricsContext, { period, before }: { period: Period; before: Period }, kinds: readonly RowKind[] = KIND_LIST): Promise<Searches | null> {
  const { db } = ctx;
  const source = await searchSource(ctx);
  if (!source) return null;
  const within = sql`r.source_id = ${source.id} and r.week_start >= ${before.from} and r.week_start <= ${period.to}`;
  const weeks = await db.all<Week>(sql`select r.week_start as week, ${kindOf} as kind, count(*) as rows, min(r.is_final) as final, max(r.impressions) as views from search_rows r where ${within} group by 1, 2`);
  const half = (week: string) => (week >= period.from ? 0 : 1);
  const full = weeks.filter((one) => one.rows >= SEARCH_CAPS[one.kind]);
  // The rows kept for their clicks are the first half, so whatever is missing had no more than the last of them.
  const floors = new Map(await Promise.all(full.filter((one) => kinds.includes(one.kind)).map(async ({ week, kind }) => {
    const [row] = await db.all<{ clicks: number }>(sql`select r.clicks from search_rows r where r.source_id = ${source.id} and r.week_start = ${week} and ${which[kind]} order by r.clicks desc limit 1 offset ${Math.ceil(SEARCH_CAPS[kind] / 2) - 1}`);
    return [`${week} ${kind}`, row?.clicks ?? 0] as const;
  })));

  type Row = { page: string; query: string; brand: number; weeks: string; c0: number; c1: number; v0: number; v1: number; p0: number | null; p1: number | null };
  const now = sql`r.week_start >= ${period.from}`;
  const read = async (kind: RowKind): Promise<SearchSum[]> => {
    if (!kinds.includes(kind)) return [];
    const place = (when: SQL) => sql`sum(iif(${when}, r.position * max(r.impressions, 1), 0)) / nullif(sum(iif(${when}, max(r.impressions, 1), 0)), 0)`;
    const rows = await db.all<Row>(sql`
      select r.page, r.query, max(r.is_brand) as brand, group_concat(r.week_start) as weeks, sum(iif(${now}, r.clicks, 0)) as c0, sum(iif(${now}, 0, r.clicks)) as c1,
        sum(iif(${now}, r.impressions, 0)) as v0, sum(iif(${now}, 0, r.impressions)) as v1, ${place(now)} as p0, ${place(sql`not (${now})`)} as p1
      from search_rows r where ${within} and ${which[kind]} group by r.page, r.query`);
    const mine = full.filter((one) => one.kind === kind);
    return rows.map((row) => {
      const unseen: Pair = [0, 0];
      for (const { week } of mine) if (!row.weeks.includes(week)) unseen[half(week)] += floors.get(`${week} ${kind}`)!;
      return { page: row.page, query: row.query, brand: row.brand === 1, clicks: [row.c0, row.c1], views: [row.v0, row.v1], place: [row.p0, row.p1], unseen };
    });
  };
  const [pages, searches, pairs] = await Promise.all([read("pages"), read("searches"), read("pairs")]);

  const seen = new Set(weeks.map((one) => bucket(one.week, before.from)));
  const missing = ({ from, to }: Period) => { let n = 0; for (let day = from; day <= to; day = addDays(day, 7)) if (!seen.has(day)) n++; return n; };
  const gaps: Pair = [missing(period), missing(before)];
  const open = weeks.filter((one) => one.final === 0).map((one) => one.week).sort()[0];
  const hasViews = weeks.some((one) => one.views > 0);
  const notes: string[] = [];
  if (gaps[0] > 0) notes.push(`${source.label} has nothing for ${gaps[0]} of the weeks shown.`);
  if (gaps[1] > 0) notes.push(`${source.label} has nothing for ${gaps[1]} of the weeks before, so changes aren't shown.`);
  if (open && open <= period.to) notes.push(`Not final: the week from ${formatDay(open)}. Google sends search numbers up to ${SEARCH_DELAY_DAYS} days late, so its last days can still go up.`);
  if (source.others.length > 0) notes.push(`${new Intl.ListFormat("en-US").format(source.others)} ${source.others.length === 1 ? "has" : "have"} search numbers too. This uses ${source.label} only, so that nothing counts twice.`);
  if (source.status === "disconnected") notes.push(`${source.label} is disconnected, so nothing newer comes in.`);
  if (!hasViews) notes.push("The uploaded file doesn't say how often a page was seen, so lists that need it are left out.");
  if (full.length > 0) notes.push(`Your website has more pages and searches than we keep. Each week keeps the ${SEARCH_CAPS.pages.toLocaleString("en-US")} pages and searches that count most. A smaller one can be missing here.`);
  return { source, period, before, pages, searches, pairs, whole: [gaps[0] === 0, gaps[1] === 0], hasViews, cut: full.length > 0, notes };
}

/** Did it really move, even if every week we don't have was as good as it can have been? */
export const least = ([now, before]: Pair, [nowMore, beforeMore]: Pair): Pair => (now < before ? [Math.min(before, now + nowMore), before] : [now, Math.min(now, before + beforeMore)]);

export type SearchWeekRow = { id: string; week: string; value: number };
/** The weeks behind a number of one page, one search, or both together. */
export async function searchWeeks(ctx: MetricsContext, field: "clicks" | "impressions", { page, query }: { page: string; query: string }, { from, to }: Period): Promise<SearchWeekRow[]> {
  const source = await searchSource(ctx);
  if (!source) return [];
  return ctx.db.all<SearchWeekRow>(sql`select id, week_start as week, ${sql.identifier(field)} as value from search_rows
    where source_id = ${source.id} and page = ${page} and query = ${query} and week_start >= ${from} and week_start <= ${to} and ${sql.identifier(field)} > 0 order by week_start desc`);
}
