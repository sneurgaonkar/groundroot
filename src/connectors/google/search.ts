// Google Search Console: clicks and views in search, split into searches with
// the owner's own name in them and all the others.
import { z } from "zod";
import { addDays, daysBetween, localDay } from "../../core/dates.ts";
import { AppError } from "../../core/errors.ts";
import { reader } from "../reader.ts";
import { collect, expectShape } from "../records.ts";
import { addUp, chooseWeek, isKept, pageAddress, type SearchPart } from "../searches.ts";
import { dayRecord, type Choice, type Connector, type ConnectionSettings, type DayRecord, type Page, type Reads, type SearchRecord } from "../types.ts";
import type { AskGoogle } from "./call.ts";
import type { IndexState } from "../../core/api/groups.ts";

const SITES = "https://www.googleapis.com/webmasters/v3/sites";

/** Google says which days are still open, but not in every answer. */
const OPEN_DAYS = 3;
/** Search Console's days follow California time. */
const ZONE = "America/Los_Angeles";
// One row a day, and Google keeps 16 months, so everything fits in one answer.
const MAX_ROWS = 1000;
/**
 * Most clicks first. Google gives up to 25,000 in one answer, which can be larger than a Worker holds, and we keep far fewer.
 * https://developers.google.com/webmaster-tools/v1/searchanalytics/query
 */
const MAX_SEARCHES = 10_000;

const rows = z.object({
  rows: z.array(z.object({ keys: z.tuple([z.iso.date()]), clicks: z.number(), impressions: z.number() })).optional(),
  metadata: z.object({ firstIncompleteDate: z.iso.date().optional(), first_incomplete_date: z.iso.date().optional() }).nullish(),
});
const found = z.object({
  rows: z.array(z.object({ keys: z.array(z.string()).min(1).max(2), clicks: z.number(), impressions: z.number(), position: z.number() })).optional(), metadata: rows.shape.metadata,
});
const sites = z.object({ siteEntry: z.array(z.object({ siteUrl: z.string().min(1), permissionLevel: z.string().optional() })).optional() });

export function searchReads(ask: AskGoogle, settings: ConnectionSettings): Connector["read"] {
  return reader({ "days.page": (params) => readDays(ask, settings, params), "searches.page": (params) => readWeek(ask, settings, params), "index.page": (params) => readIndex(ask, settings, params), choices: () => readSites(ask), count: async () => null });
}

async function readDays(ask: AskGoogle, settings: ConnectionSettings, { from, to }: Reads["days.page"]["params"]): Promise<Page<DayRecord>> {
  if (!settings.choice) throw new AppError("tool_choice_missing");
  const siteUrl = settings.choice.id;
  const words = (settings.brandWords ?? []).map((word) => word.trim()).filter(Boolean);
  const query = async (filter: object) => expectShape(rows, await ask(`${SITES}/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, { startDate: from, endDate: to, dimensions: ["date"], dataState: "all", rowLimit: MAX_ROWS, ...filter }));

  const all = await query({});
  // Google leaves the rarest searches out of any answer about words, but counts
  // them in the total. Total minus brand therefore puts them with the others.
  const brand = words.length === 0 ? null : new Map((await query({
    dimensionFilterGroups: [{ groupType: "and", filters: [{ dimension: "query", operator: "includingRegex", expression: `(?i)(${words.map(escapeRegex).join("|")})` }] }],
  })).rows?.map((row) => [row.keys[0], row]));

  const today = localDay(new Date(), ZONE);
  const firstOpen = all.metadata?.firstIncompleteDate ?? all.metadata?.first_incomplete_date;
  const records = (all.rows ?? []).flatMap((row): DayRecord[] => {
    const day = row.keys[0];
    const isFinal = daysBetween(day, today) > OPEN_DAYS && !(firstOpen && day >= firstOpen);
    return ([["search_clicks", "clicks"], ["search_impressions", "impressions"]] as const).flatMap(([metric, field]) => {
      const record = (brandValue: string, value: number): DayRecord => ({ day, source: "search_console", metric, dimensions: { brand: brandValue }, value, isFinal });
      if (!brand) return [record("unknown", row[field])];
      const named = Math.min(brand.get(day)?.[field] ?? 0, row[field]);
      return [record("yes", named), record("no", row[field] - named)];
    });
  });
  return { ...collect(records, dayRecord, (item) => item as DayRecord, (item) => (item as DayRecord).day), next: null };
}

/** One week, in three questions, because the total of a page isn't the sum of its searches: Google holds back the rare ones. */
async function readWeek(ask: AskGoogle, settings: ConnectionSettings, { position, from, to }: Reads["searches.page"]["params"]): Promise<Page<SearchRecord>> {
  if (!settings.choice) throw new AppError("tool_choice_missing");
  const weekStart = position ?? from, end = addDays(weekStart, 6);
  if (end > to) return { records: [], skipped: [], next: null };
  const address = `${SITES}/${encodeURIComponent(settings.choice.id)}/searchAnalytics/query`;
  const words = (settings.brandWords ?? []).map((word) => word.trim().toLowerCase()).filter(Boolean);
  let open = false;
  const about = async (dimensions: ("page" | "query")[]): Promise<SearchPart[]> => {
    const { rows: list = [], metadata } = expectShape(found, await ask(address, { startDate: weekStart, endDate: end, dimensions, dataState: "all", rowLimit: MAX_SEARCHES }));
    const firstOpen = metadata?.firstIncompleteDate ?? metadata?.first_incomplete_date;
    open ||= !!firstOpen && firstOpen <= end;
    return addUp(list.flatMap(({ keys, ...row }) => {
      const page = dimensions[0] === "page" ? pageAddress(keys[0]!) : "";
      const query = dimensions.at(-1) === "query" ? keys.at(-1)! : "";
      if (page === null || (dimensions.at(-1) === "query" && !isKept(query))) return [];
      return [{ page, query, clicks: Math.round(row.clicks), impressions: Math.round(row.impressions), position: row.position }];
    }));
  };
  const [pages, searches, pairs] = [await about(["page"]), await about(["query"]), await about(["page", "query"])];
  const isFinal = !open && daysBetween(end, localDay(new Date(), ZONE)) > OPEN_DAYS;
  const records = chooseWeek(pages, searches, pairs).map((row) => ({ ...row, weekStart, isBrand: words.some((word) => row.query.toLowerCase().includes(word)), isFinal }));
  const next = addDays(weekStart, 7);
  return { records, skipped: [], next: addDays(next, 6) <= to ? next : null };
}

const inspected = z.object({ inspectionResult: z.object({ indexStatusResult: z.object({
  verdict: z.string().optional(), coverageState: z.string().optional(), robotsTxtState: z.string().optional(), indexingState: z.string().optional(), pageFetchState: z.string().optional(),
}).optional() }) });

/** Whether the chosen website has this page: a whole domain, or everything that starts with one address. */
const covers = (chosen: string, page: string): boolean => {
  if (!chosen.startsWith("sc-domain:")) return page.startsWith(chosen);
  const domain = chosen.slice("sc-domain:".length), host = new URL(page).hostname;
  return host === domain || host.endsWith(`.${domain}`);
};
/** https://developers.google.com/webmaster-tools/v1/urlInspection.index/UrlInspectionResult */
async function readIndex(ask: AskGoogle, { choice }: ConnectionSettings, { page }: Reads["index.page"]["params"]): Promise<Reads["index.page"]["gives"]> {
  if (!choice) throw new AppError("tool_choice_missing");
  if (!covers(choice.id, page)) return null;
  // Its one sentence for people comes in the language we ask for.
  const { inspectionResult: { indexStatusResult: found } } = expectShape(inspected, await ask("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", { inspectionUrl: page, siteUrl: choice.id, languageCode: "en-US" }));
  return { state: found ? indexState(found) : "unclear" };
}
type Found = NonNullable<z.output<typeof inspected>["inspectionResult"]["indexStatusResult"]>;
/** The verdict and the codes decide. The sentence only tells the kinds of "not in the index" apart, so a new wording can never turn into "in the index". */
function indexState({ verdict, coverageState = "", robotsTxtState, indexingState, pageFetchState }: Found): IndexState {
  if (verdict === "PASS") return "indexed";
  if (robotsTxtState === "DISALLOWED" || /^BLOCKED_/.test(indexingState ?? "") || /^(BLOCKED_|ACCESS_|NOT_FOUND|SOFT_404|SERVER_ERROR|REDIRECT_ERROR|INTERNAL_CRAWL_ERROR|INVALID_URL)/.test(pageFetchState ?? "")) return "blocked";
  if (/^crawled/i.test(coverageState)) return "seen";
  if (/^discovered/i.test(coverageState)) return "waiting";
  if (/unknown to google/i.test(coverageState)) return "unknown";
  if (/duplicate|alternate|redirect|canonical/i.test(coverageState)) return "left_out";
  return "unclear";
}

/** Google reads the words as a pattern, so a dot or a plus in a name must stand for itself. */
const escapeRegex = (word: string) => word.replaceAll(/[\\^$.*+?()[\]{}|]/g, "\\$&");

async function readSites(ask: AskGoogle): Promise<Choice[]> {
  const { siteEntry = [] } = expectShape(sites, await ask(SITES));
  // A site that was added but never proven can't be read.
  return siteEntry.filter((site) => site.permissionLevel !== "siteUnverifiedUser").map(({ siteUrl }) => ({
    id: siteUrl, label: siteUrl.startsWith("sc-domain:") ? `${siteUrl.slice("sc-domain:".length)} (whole domain)` : siteUrl,
  }));
}
