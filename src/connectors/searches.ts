// Search numbers week by week: by page, by search, and by the two together.
// Only the rows that count most are kept, and a search that may hold someone's
// address or number is never kept. docs/numbers.md says how large this gets.
import type { SearchRecord } from "./types.ts";

/**
 * For one week. A site has far more rows than anyone reads, and most were seen once or twice. 4,000 rows a week are
 * 104,000 for 26 weeks, about 55 MB of the 10 GB that D1 allows, and one night writes one or two of those weeks.
 */
export const SEARCH_CAPS = { pages: 1_000, searches: 1_000, pairs: 2_000 };
export const SEARCH_WEEKS = 26;
const LONGEST = 200;

/** An "@", or a number of six digits and more with the marks that people write in a phone number. Years don't count: "shift plan 2026 2027". */
export const mayHoldPerson = (search: string): boolean => /@|%40|\(at\)/i.test(search) || /\d(?:[\s().+/-]{0,3}\d){5}/.test(search.replace(/(?<!\d)(?:19|20)\d\d(?!\d)/g, "y"));
export const isKept = (search: string): boolean => search.trim() !== "" && search.length <= LONGEST && !mayHoldPerson(search);

/** Without what stands behind "?" or "#", which can hold anything. null for an address that isn't one, or that holds an email. */
export function pageAddress(text: string): string | null {
  const url = URL.canParse(text) ? new URL(text) : null;
  if (!url || !/^https?:$/.test(url.protocol) || /@|%40/i.test(url.pathname)) return null;
  const address = url.origin + url.pathname;
  return address.length <= 500 ? address : null;
}

export type SearchPart = Pick<SearchRecord, "page" | "query" | "clicks" | "impressions" | "position">;
/** Adds up rows for the same page and search, which are many once the ends of addresses are cut. The place is weighted by views. */
export function addUp(rows: Iterable<SearchPart>): SearchPart[] {
  const all = new Map<string, SearchPart & { weight: number }>();
  for (const { page, query, clicks, impressions, position } of rows) {
    const key = `${page}\n${query}`, known = all.get(key), weight = Math.max(impressions, 1);
    if (!known) all.set(key, { page, query, clicks, impressions, position, weight });
    else {
      known.position = (known.position * known.weight + position * weight) / (known.weight + weight);
      known.weight += weight;
      known.clicks += clicks;
      known.impressions += impressions;
    }
  }
  return [...all.values()].map(({ weight: _w, ...row }) => ({ ...row, position: Math.round(row.position * 100) / 100 }));
}

const by = (field: "clicks" | "impressions", other: "clicks" | "impressions") => (a: SearchPart, b: SearchPart) =>
  b[field] - a[field] || b[other] - a[other] || a.position - b.position || (a.page + a.query < b.page + b.query ? -1 : 1);
/** Half for the most clicks. The rest for the most views, because a page that is seen and never clicked is what someone can work on. */
export function choose(rows: readonly SearchPart[], most: number): SearchPart[] {
  if (rows.length <= most) return [...rows];
  const first = rows.toSorted(by("clicks", "impressions")).slice(0, Math.ceil(most / 2));
  const taken = new Set(first);
  return [...first, ...rows.filter((row) => !taken.has(row)).sort(by("impressions", "clicks")).slice(0, most - first.length)];
}

/** The rows to keep of one week. */
export const chooseWeek = (pages: readonly SearchPart[], searches: readonly SearchPart[], pairs: readonly SearchPart[]): SearchPart[] =>
  [...choose(pages, SEARCH_CAPS.pages), ...choose(searches, SEARCH_CAPS.searches), ...choose(pairs, SEARCH_CAPS.pairs)];
