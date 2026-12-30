// Google Search Console: clicks and views in search, split into searches with
// the owner's own name in them and all the others.
import { z } from "zod";
import { daysBetween, localDay } from "../../core/dates.ts";
import { AppError } from "../../core/errors.ts";
import { callTool } from "../platform/call.ts";
import type { PlatformLine } from "../platform/index.ts";
import { reader } from "../reader.ts";
import { collect, expectShape } from "../records.ts";
import { dayRecord, type Choice, type Connector, type ConnectionSettings, type DayRecord, type Page, type Reads } from "../types.ts";

/** Google says which days are still open, but not in every answer. */
const OPEN_DAYS = 3;
/** Search Console's days follow California time. */
const ZONE = "America/Los_Angeles";
// One row a day, and Google keeps 16 months, so everything fits in one answer.
const MAX_ROWS = 1000;

const rows = z.object({
  rows: z.array(z.object({ keys: z.tuple([z.iso.date()]), clicks: z.number(), impressions: z.number() })).optional(),
  metadata: z.object({ firstIncompleteDate: z.iso.date().optional(), first_incomplete_date: z.iso.date().optional() }).nullish(),
});
const sites = z.object({ siteEntry: z.array(z.object({ siteUrl: z.string().min(1), permissionLevel: z.string().optional() })).optional() });

export function searchReads(line: PlatformLine, settings: ConnectionSettings): Connector["read"] {
  return reader({ "days.page": (params) => readDays(line, settings, params), choices: () => readSites(line), count: async () => null });
}

async function readDays(line: PlatformLine, settings: ConnectionSettings, { from, to }: Reads["days.page"]["params"]): Promise<Page<DayRecord>> {
  if (!settings.choice) throw new AppError("tool_choice_missing");
  const siteUrl = settings.choice.id;
  const words = (settings.brandWords ?? []).map((word) => word.trim()).filter(Boolean);
  const ask = async (filter: object) => expectShape(rows, await callTool(await line.open(), "searchanalytics.query", { siteUrl, startDate: from, endDate: to, dimensions: ["DATE"], dataState: "ALL", rowLimit: MAX_ROWS, ...filter }));

  const all = await ask({});
  // Google leaves the rarest searches out of any answer about words, but counts
  // them in the total. Total minus brand therefore puts them with the others.
  const brand = words.length === 0 ? null : new Map((await ask({
    dimensionFilterGroups: [{ groupType: "AND", filters: [{ dimension: "QUERY", operator: "INCLUDING_REGEX", expression: `(?i)(${words.map(escapeRegex).join("|")})` }] }],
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

/** Google reads the words as a pattern, so a dot or a plus in a name must stand for itself. */
const escapeRegex = (word: string) => word.replaceAll(/[\\^$.*+?()[\]{}|]/g, "\\$&");

async function readSites(line: PlatformLine): Promise<Choice[]> {
  const { siteEntry = [] } = expectShape(sites, await callTool(await line.open(), "sites.list", {}));
  // A site that was added but never proven can't be read.
  return siteEntry.filter((site) => site.permissionLevel !== "siteUnverifiedUser").map(({ siteUrl }) => ({
    id: siteUrl, label: siteUrl.startsWith("sc-domain:") ? `${siteUrl.slice("sc-domain:".length)} (whole domain)` : siteUrl,
  }));
}
