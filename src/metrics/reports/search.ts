// The Search report: how people find the website on Google, what moved, and
// where a little work would bring the most.
import { moved, chanceOf } from "../usual.ts";
import { expected, readBoard } from "../board.ts";
import { formatValue } from "../format.ts";
import { prepare, readAll } from "../read.ts";
import { least, readSearches, type Searches, type SearchSum } from "../search/read.ts";
import { standoutsOf } from "../standouts.ts";
import type { MetricsContext, Period } from "../types.ts";
import { mainOf, notesOf, numberOf, oldest, trendOf, whole, windows, type Opens, type Report, type ReportCard, type ReportTable } from "./shape.ts";
import { isoOf, searchPart, shortPage } from "./search-words.ts";

const IDS = ["non_brand_clicks", "brand_clicks"] as const;
/** A list longer than this is one to search, not one to read. */
export const ROWS_SHOWN = 10;
/** The results after the first ten are on the second page. An average between the two counts for the nearer one. */
export const NEXT_PAGE = { from: 10.5, to: 20.5 };
/** Seen fewer times than this in four weeks, a search isn't worth a line. */
export const SEEN = 50, SEEN_OFTEN = 200;
/** Clicks per view fall steeply over the first few places, so places are only compared with the ones around them. */
const BANDS = [1.5, 2.5, 3.5, 5.5, 10.5];
/** A page shares a search if Google shows it for at least this part of the views. */
const SHARE = 0.2;

const top = <T>(rows: T[], size = ROWS_SHOWN) => rows.slice(0, size);
const byName = (a: SearchSum, b: SearchSum) => (a.page + a.query < b.page + b.query ? -1 : 1);

export async function search(ctx: MetricsContext): Promise<Report> {
  const { period, before } = windows(ctx);
  const setup = await prepare(ctx, IDS);
  const [board, earlier, found] = await Promise.all([readBoard(ctx, IDS, period), readAll(ctx, setup, IDS, [before]), readSearches(ctx, { period, before })]);
  const cards = board.cards.map((card): ReportCard => ({ ...card, expected: expected(card) }));
  const standouts = standoutsOf(cards, [...IDS]);
  const [first] = cards as [ReportCard];
  // Rankings from a file bring no clicks by day, and still fill the lists.
  const main = first.value === null && found ? `${found.source.label} has rankings and no clicks by day. The lists below come from it.` : mainOf(first, standouts, period);
  const lists = found ? listsOf(found) : null;
  return {
    report: "search", period, before, currency: ctx.workspace.currency, main: [main, lists?.next].filter(Boolean).join(" "),
    numbers: cards.map((card) => numberOf(card, whole(earlier.get(card.definition.id as (typeof IDS)[number])![0]))),
    trend: first.trend.some((point) => point.value !== null) ? trendOf(first, "Clicks from searches without your company's name, in each week.") : null,
    standouts, tables: lists?.tables ?? [],
    notes: [...new Set([...notesOf(cards), ...(found?.notes ?? []), ...(found?.source.kind === "search_console" ? ["Google doesn't name rare searches, so the lists add up to less than all clicks."] : []), ...(found ? ["A search with an email address or a long number in it is never kept."] : [])])],
    asOf: oldest(first.value === null && found ? [{ asOf: isoOf(found.source.lastOkAt) }] : cards),
  };
}

function listsOf(found: Searches): { tables: ReportTable[]; next: string | null } {
  const { period, hasViews } = found;
  const opens = (row: SearchSum, show = "found_clicks"): Opens => ({ show, part: searchPart(row), ...period });
  const others = found.pairs.filter((row) => !row.brand);
  const tables: ReportTable[] = [];

  const moves = (id: string, title: string, rowTitle: string, rows: SearchSum[], label: (row: SearchSum) => string) => {
    const real = found.whole.every(Boolean) ? rows.filter((row) => moved(...least(row.clicks, row.unseen)) !== null) : [];
    const change = (row: SearchSum) => row.clicks[0] - row.clicks[1];
    const best = real.sort((a, b) => Math.abs(change(b)) - Math.abs(change(a)) || byName(a, b));
    const shown = top(best);
    tables.push({
      id, title, rowTitle, bars: false,
      note: !found.whole.every(Boolean) ? "This needs eight whole weeks of search numbers." : best.length === 0 ? "None moved by more than chance can explain." : `Only what moved by more than chance can explain. The largest change comes first.${best.length > shown.length ? ` ${shown.length} of ${best.length} are shown.` : ""}`,
      columns: [{ title: "Change", unit: "change" }, { title: "Clicks", unit: "count" }, { title: "28 days before", unit: "count" }, { title: "Place", unit: "place" }, { title: "Place before", unit: "place" }],
      rows: shown.map((row) => ({ label: label(row), values: [change(row), ...row.clicks, ...row.place], opens: [null, opens(row), null, null, null] })),
    });
  };
  moves("moved_pages", "Pages that won or lost clicks", "Page", found.pages, (row) => shortPage(row.page));
  moves("moved_searches", "Searches that won or lost clicks", "Search", found.searches, (row) => row.query);

  const near = belowFirstPage(others, hasViews);
  tables.push({
    id: "next_page", title: "Just below the first page", rowTitle: "Search", bars: hasViews,
    note: near.length === 0 ? "No search with enough views is on the second page of results." : `On the second page of results, where few people look. A link from your other pages, or a better answer, can be enough.${near.length > ROWS_SHOWN ? ` ${ROWS_SHOWN} of ${near.length} are shown.` : ""}`,
    columns: [{ title: "Seen", unit: "count" }, { title: "Clicks", unit: "count" }, { title: "Place", unit: "place" }],
    rows: top(near).map((row) => ({ label: row.query, note: shortPage(row.page), values: [hasViews ? row.views[0] : null, row.clicks[0], row.place[0]], opens: [hasViews ? opens(row, "found_views") : null, opens(row), null] })),
  });

  if (hasViews) {
    const low = rarelyClicked(others);
    tables.push({
      id: "rarely_clicked", title: "Seen often, rarely clicked", rowTitle: "Search", bars: true,
      note: low.length === 0 ? "No search on the first page is clicked far less than usual for its place." : `On the first page, and clicked less than half as often as your other searches around the same place. Look at the title and the description that Google shows.${low.length > ROWS_SHOWN ? ` ${ROWS_SHOWN} of ${low.length} are shown.` : ""}`,
      columns: [{ title: "Seen", unit: "count" }, { title: "Clicks", unit: "count" }, { title: "Clicked", unit: "rate" }, { title: "Usual here", unit: "rate" }, { title: "Place", unit: "place" }],
      rows: top(low).map(({ row, usual }) => ({ label: row.query, note: shortPage(row.page), values: [row.views[0], row.clicks[0], row.clicks[0] / row.views[0], usual, row.place[0]], opens: [opens(row, "found_views"), opens(row), null, null, null] })),
    });
  }

  const rivals = competing(others, hasViews);
  tables.push({
    id: "competing", title: "Pages that compete for the same search", rowTitle: "Search", bars: false,
    note: rivals.length === 0 ? "No two of your pages share a search." : `Google shows more than one of your pages for these. Make one of them the clear answer.${rivals.length > ROWS_SHOWN ? ` ${ROWS_SHOWN} of ${rivals.length} are shown.` : ""}`,
    columns: [{ title: "Pages", unit: "count" }, { title: "Seen", unit: "count" }, { title: "Clicks", unit: "count" }],
    rows: top(rivals).map((rows) => ({ label: rows[0]!.query, note: rows.map((row) => shortPage(row.page)).join(" · "), values: [rows.length, hasViews ? sum(rows, "views") : null, sum(rows, "clicks")], opens: [null, null, null] })),
  });

  const [best] = near;
  return { tables, next: best && hasViews ? `The nearest win: "${best.query}" is at place ${formatValue(best.place[0]!, "count", null)} and was seen ${formatValue(best.views[0], "count", null)} times.` : null };
}

const belowFirstPage = (rows: readonly SearchSum[], hasViews: boolean): SearchSum[] =>
  rows.filter((row) => row.place[0] !== null && row.place[0] >= NEXT_PAGE.from && row.place[0] < NEXT_PAGE.to && (!hasViews || row.views[0] >= SEEN))
    .sort((a, b) => b.views[0] - a.views[0] || a.place[0]! - b.place[0]! || byName(a, b));

export type SearchGap = { kind: "next_page" | "rarely_clicked"; query: string; page: string; /** null if the source doesn't say. */ seen: number | null; clicks: number; place: number };
/** The two lists of the search report that can be worth a new text, in full. Null without any search numbers. */
export async function readSearchGaps(ctx: MetricsContext): Promise<{ gaps: SearchGap[]; period: Period; sample: boolean; notes: string[] } | null> {
  const found = await readSearches(ctx, windows(ctx), ["pairs"]);
  if (!found) return null;
  const { hasViews, period, source, notes } = found;
  const others = found.pairs.filter((row) => !row.brand);
  const gap = (kind: SearchGap["kind"]) => (row: SearchSum): SearchGap => ({ kind, query: row.query, page: shortPage(row.page), seen: hasViews ? row.views[0] : null, clicks: row.clicks[0], place: row.place[0]! });
  return { gaps: [...belowFirstPage(others, hasViews).map(gap("next_page")), ...(hasViews ? rarelyClicked(others).map(({ row }) => gap("rarely_clicked")(row)) : [])], period, sample: source.sample, notes };
}

const sum = (rows: SearchSum[], field: "clicks" | "views") => rows.reduce((all, row) => all + row[field][0], 0);
const bandOf = (place: number) => BANDS.findIndex((end) => place < end);

/** Fewer than half of the clicks that the website's other searches get around the same place, and not by chance. */
function rarelyClicked(rows: readonly SearchSum[]): { row: SearchSum; usual: number }[] {
  const bands = BANDS.map(() => [] as SearchSum[]);
  for (const row of rows) { const band = row.place[0] === null || row.views[0] === 0 ? -1 : bandOf(row.place[0]); if (band >= 0) bands[band]!.push(row); }
  return bands.flatMap((all) => {
    const [clicks, views] = [sum(all, "clicks"), sum(all, "views")];
    return all.flatMap((row) => {
      if (row.views[0] < SEEN_OFTEN || all.length < 4) return [];
      // Without the row itself, or a large one would be its own yardstick.
      const usual = (clicks - row.clicks[0]) / Math.max(1, views - row.views[0]);
      const due = usual * row.views[0];
      return row.clicks[0] < due / 2 && due - row.clicks[0] >= 5 && chanceOf(row.clicks[0], due) < 0.01 ? [{ row, usual, missed: due - row.clicks[0] }] : [];
    });
  }).sort((a, b) => b.missed - a.missed || byName(a.row, b.row));
}

/** Groups of our own pages that Google shows for one search. The strongest page comes first. */
export function competing(rows: readonly SearchSum[], hasViews: boolean): SearchSum[][] {
  const groups = new Map<string, SearchSum[]>();
  for (const row of rows) if (row.place[0] !== null) groups.set(row.query, [...groups.get(row.query) ?? [], row]);
  return [...groups.values()].flatMap((all) => {
    const views = sum(all, "views");
    if (hasViews && views < SEEN) return [];
    const real = all.filter((row) => (hasViews ? row.views[0] >= views * SHARE : row.place[0]! < NEXT_PAGE.to));
    return real.length < 2 ? [] : [real.sort(stronger)];
  }).sort((a, b) => sum(b, "views") - sum(a, "views") || sum(b, "clicks") - sum(a, "clicks") || byName(a[0]!, b[0]!));
}
export const stronger = (a: SearchSum, b: SearchSum): number => b.clicks[0] - a.clicks[0] || (a.place[0] ?? 999) - (b.place[0] ?? 999) || b.views[0] - a.views[0] || byName(a, b);

