// Google Ads: what each campaign spent and brought by day, and the same split
// by keyword, search term and landing page. The key's account has the access
// level "Read only" there, because Google has no narrower permission for it.
// https://developers.google.com/google-ads/api/docs/oauth/service-accounts
import { z } from "zod";
import { addDays, daysBetween, localDay } from "../../core/dates.ts";
import { AppError } from "../../core/errors.ts";
import { minorDigits } from "../csv/values.ts";
import { reader } from "../reader.ts";
import { collect, expectShape } from "../records.ts";
import { REST } from "../tools.ts";
import { dayRecord, type Choice, type Connector, type ConnectionSettings, type DayRecord, type Page, type Reads, type SettingRecord } from "../types.ts";
import type { AskGoogle } from "./call.ts";

/** Each version works for about a year: https://developers.google.com/google-ads/api/docs/sunset-dates (this one until November 2027). */
const API = "https://googleads.googleapis.com/v26";

// Eight questions cover 30 days, so a first sync of 26 weeks asks about 60, far below the 2,880 a day of the lowest
// access level: https://developers.google.com/google-ads/api/docs/api-policy/access-levels
const DAYS_PER_PAGE = 30;
/** Google sends 10,000 rows at a time. More than this for a month means that something is wrong. */
const MOST_PARTS = 20;
/** The ones with the most spend are saved one by one, and the rest as one row a day. */
export const KEPT = 25;
/** They are picked by the spend of this many days, so that the list hardly changes from night to night. */
const PICKED_BY_DAYS = 28;
/** One keyword can be in many ad groups, and one page can have many addresses, so more rows are looked at than are kept. */
const LOOKED_AT = 500;
const LONGEST_NAME = 200;
/** Google goes on checking clicks for this long. A conversion can still be added later, to the day of its click. */
const OPEN_DAYS = 3;
/** So many accounts are asked for their name. The others are listed by their number. */
const MOST_NAMED = 40;

const count = z.coerce.number().nonnegative().default(0);
const metrics = z.object({ costMicros: count, clicks: count, conversions: count });
const row = z.object({
  segments: z.object({ date: z.iso.date() }), metrics: metrics.default({ costMicros: 0, clicks: 0, conversions: 0 }), campaign: z.object({ name: z.string().min(1) }).optional(),
  adGroupCriterion: z.object({ keyword: z.object({ text: z.string() }) }).optional(), searchTermView: z.object({ searchTerm: z.string() }).optional(), landingPageView: z.object({ unexpandedFinalUrl: z.string() }).optional(),
});
/** The same without a day, to find the largest ones. */
const picked = row.omit({ segments: true, campaign: true });
type Row = z.output<typeof picked>;
const answer = z.object({ results: z.array(z.unknown()).optional(), nextPageToken: z.string().optional() });
const customer = z.object({ customer: z.object({ id: z.coerce.string(), descriptiveName: z.string().optional(), currencyCode: z.string().regex(/^[A-Z]{3}$/), timeZone: z.string(), manager: z.boolean().default(false) }) });
const accessible = z.object({ resourceNames: z.array(z.string().regex(/^customers\/\d+$/)).optional() });
const setting = z.object({ campaign: z.object({ id: z.coerce.string(), name: z.string().min(1), status: z.string().optional() }), campaignBudget: z.object({ amountMicros: z.coerce.number().nonnegative().optional() }).optional() });

/** What a campaign's day is split by. `field` is Google's name for it, and `of` reads it from a row. */
const SPLITS: { view: string; field: string; name: "keyword" | "search" | "page"; metric: "ad_keyword" | "ad_term" | "ad_page"; of: (row: Row) => string | undefined }[] = [
  { view: "keyword_view", field: "ad_group_criterion.keyword.text", name: "keyword", metric: "ad_keyword", of: (one) => one.adGroupCriterion?.keyword.text },
  { view: "search_term_view", field: "search_term_view.search_term", name: "search", metric: "ad_term", of: (one) => one.searchTermView?.searchTerm },
  { view: "landing_page_view", field: "landing_page_view.unexpanded_final_url", name: "page", metric: "ad_page", of: (one) => one.landingPageView?.unexpandedFinalUrl },
];

export function adsReads(ask: AskGoogle, settings: ConnectionSettings): Connector["read"] {
  return reader({ "days.page": (params) => readDays(ask, settings, params), choices: () => readAccounts(ask), count: async () => null });
}

/** Every row of an answer, however many parts it comes in. A cut answer would give totals that are too low. */
async function rowsFor(ask: AskGoogle, id: string, query: string): Promise<unknown[]> {
  const rows: unknown[] = [];
  let pageToken: string | undefined;
  for (let n = 0; n < MOST_PARTS; n++) {
    const part = expectShape(answer, await ask(`${API}/${id}/googleAds:search`, { query, ...(pageToken && { pageToken }) }));
    rows.push(...(part.results ?? []));
    if (!part.nextPageToken) return rows;
    pageToken = part.nextPageToken;
  }
  throw new AppError("tool_bad_answer");
}

const quoted = (text: string) => `'${text.replaceAll(/[\\']/g, "\\$&")}'`;

/** A page is a run of days, and a position is the day it starts on, so it still works days later. */
async function readDays(ask: AskGoogle, settings: ConnectionSettings, { from, to, position }: Reads["days.page"]["params"]): Promise<Page<DayRecord>> {
  if (!settings.choice) throw new AppError("tool_choice_missing");
  const start = position && position > from ? position : from;
  if (start > to) return { records: [], skipped: [], next: null };
  const pageEnd = addDays(start, DAYS_PER_PAGE - 1);
  const end = pageEnd < to ? pageEnd : to;
  const get = (query: string) => rowsFor(ask, settings.choice!.id, query);
  const skipped: Page<DayRecord>["skipped"] = [];
  const read = <T>(rows: unknown[], schema: z.ZodType<T>, ref: (item: unknown) => string | null = () => null): T[] => {
    const found = collect(rows, schema, (item) => item as object, ref);
    skipped.push(...found.skipped);
    return found.records;
  };

  const [account] = read(await get("SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.manager FROM customer LIMIT 1"), customer);
  if (!account) throw new AppError("tool_bad_answer");
  const { currencyCode: currency, timeZone } = account.customer;
  const today = localDay(new Date(), knownZone(timeZone));
  /** Google counts money in millionths. Cents keep their fractions here, so that a month adds up to what Google shows. */
  const money = (micros: number) => (micros * 10 ** minorDigits(currency)) / 1e6;

  const totals = new Map<string, DayRecord>();
  const add = (day: string, metric: string, dimensions: Record<string, string>, value: number) => {
    const key = JSON.stringify([day, metric, dimensions]);
    const sum = totals.get(key) ?? { day, source: "google_ads", metric, dimensions, value: 0, isFinal: daysBetween(day, today) > OPEN_DAYS };
    totals.set(key, { ...sum, value: tidy(sum.value + value) });
  };
  const within = `segments.date BETWEEN '${start}' AND '${end}'`;
  const NUMBERS = "metrics.cost_micros, metrics.clicks, metrics.conversions";

  // Campaigns that were removed since are in here too, so the sum is the one that Google shows for the account.
  const byCampaign = read(await get(`SELECT segments.date, campaign.name, ${NUMBERS} FROM campaign WHERE ${within}`), row, dayIn);
  const days = new Map<string, z.output<typeof metrics>>();
  for (const { segments: { date }, metrics: { costMicros, clicks, conversions }, campaign: named } of byCampaign) {
    const campaign = (named?.name ?? "").slice(0, 500) || "Without a name";
    if (costMicros > 0) add(date, "ad_spend", { campaign, currency }, money(costMicros));
    if (clicks > 0) add(date, "ad_clicks", { campaign }, clicks);
    if (conversions > 0) add(date, "ad_leads", { campaign }, conversions);
    const day = days.get(date) ?? { costMicros: 0, clicks: 0, conversions: 0 };
    days.set(date, { costMicros: day.costMicros + costMicros, clicks: day.clicks + clicks, conversions: day.conversions + conversions });
  }

  if (days.size > 0) {
    for (const { view, field, name, metric, of } of SPLITS) {
      const top = read(await get(`SELECT ${field}, ${NUMBERS} FROM ${view} WHERE segments.date BETWEEN '${addDays(end, 1 - PICKED_BY_DAYS)}' AND '${end}' AND metrics.cost_micros > 0 ORDER BY metrics.cost_micros DESC LIMIT ${LOOKED_AT}`), picked);
      const spent = new Map<string, number>();
      for (const one of top) { const label = labelOf(name, of(one)); if (label) spent.set(label, (spent.get(label) ?? 0) + one.metrics.costMicros); }
      const kept = new Set([...spent].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, KEPT).map(([label]) => label));
      const raw = [...new Set(top.flatMap((one) => { const text = of(one); return text && kept.has(labelOf(name, text) ?? "") ? [text] : []; }))];
      const rows = raw.length === 0 ? [] : read(await get(`SELECT segments.date, ${field}, ${NUMBERS} FROM ${view} WHERE ${within} AND ${field} IN (${raw.map(quoted).join(", ")})`), row, dayIn);
      const left = new Map([...days].map(([day, sum]) => [day, { ...sum }]));
      const save = (day: string, label: string, { costMicros, clicks, conversions }: z.output<typeof metrics>) => {
        if (costMicros > 0) add(day, `${metric}_spend`, { [name]: label, currency }, money(costMicros));
        if (clicks > 0) add(day, `${metric}_clicks`, { [name]: label }, clicks);
        if (conversions > 0) add(day, `${metric}_leads`, { [name]: label }, conversions);
      };
      for (const one of rows) {
        const label = labelOf(name, of(one)), day = left.get(one.segments.date);
        if (!label || !kept.has(label) || !day) continue;
        save(one.segments.date, label, one.metrics);
        for (const key of ["costMicros", "clicks", "conversions"] as const) day[key] -= one.metrics[key];
      }
      // Campaigns without keywords, and whatever Google keeps back, are in here too, so the parts always add up to the day.
      for (const [day, rest] of left) save(day, REST, { costMicros: Math.max(0, rest.costMicros), clicks: Math.max(0, rest.clicks), conversions: Math.max(0, tidy(rest.conversions)) });
    }
  }

  const checked = collect([...totals.values()], dayRecord, (item) => item as DayRecord, (item) => (item as DayRecord).day);
  const next = end < to ? addDays(end, 1) : null;
  return { records: checked.records, skipped: [...skipped, ...checked.skipped], next, ...(next === null && { settings: await readSettings(get, read, today, currency, money) }) };
}

type Get = (query: string) => Promise<unknown[]>;
const STATUS: Record<string, SettingRecord["status"]> = { ENABLED: "running", PAUSED: "paused", REMOVED: "ended" };
/** What each campaign is set to now. Google doesn't say what it was on an earlier day. */
async function readSettings(get: Get, read: <T>(rows: unknown[], schema: z.ZodType<T>) => T[], day: string, currency: string, money: (micros: number) => number): Promise<SettingRecord[]> {
  const rows = read(await get("SELECT campaign.id, campaign.name, campaign.status, campaign_budget.amount_micros FROM campaign WHERE campaign.status != 'REMOVED'"), setting);
  return rows.map(({ campaign: { id, name, status }, campaignBudget }) => {
    const amount = campaignBudget?.amountMicros;
    return { day, source: "google_ads", campaignId: id, name: name.slice(0, 500), status: STATUS[status ?? ""] ?? null, budget: amount === undefined ? null : Math.round(money(amount)), currency: amount === undefined ? null : currency };
  });
}

/** Takes away what adding fractions leaves behind, far below anything a page shows. */
const tidy = (value: number) => Math.round(value * 1e6) / 1e6;
const dayIn = (item: unknown): string | null => row.shape.segments.safeParse((item as { segments?: unknown } | null)?.segments).data?.date ?? null;

/**
 * What a part is called here. A page goes without what stands behind its question mark. null for one that isn't kept by
 * name: an email address or a phone number that someone typed into a search is a person's.
 */
function labelOf(name: string, text: string | undefined): string | null {
  let label = text?.trim() ?? "";
  if (name === "page") {
    if (!URL.canParse(label)) return null;
    const { host, pathname } = new URL(label);
    label = `${host}${pathname}`;
  }
  return !label || label.length > LONGEST_NAME || label === REST || /@|%40/i.test(label) || (name !== "page" && /\d{7,}/.test(label.replaceAll(/[\s().+-]/g, ""))) ? null : label;
}

function knownZone(zone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return "UTC"; // A zone this runtime doesn't know. At worst a day counts as open for a few hours more or less.
  }
}

/** The accounts that let the key in. A manager account has no ads of its own, so it isn't one to pick. */
async function readAccounts(ask: AskGoogle): Promise<Choice[]> {
  let names: string[];
  try {
    names = expectShape(accessible, await ask(`${API}/customers:listAccessibleCustomers`)).resourceNames ?? [];
  } catch (error) {
    // Google says this for an address that no account has let in yet. The page then shows how to do that.
    if (error instanceof AppError && error.code === "google_no_access_ads") return [];
    throw error;
  }
  const found: Choice[] = [];
  for (const [n, id] of names.entries()) {
    const number = id.replace(/^customers\/(\d{3})(\d{3})(\d+)$/, "$1-$2-$3").replace("customers/", "");
    if (n >= MOST_NAMED) { found.push({ id, label: `Account ${number}` }); continue; }
    try {
      const account = customer.safeParse((await rowsFor(ask, id, "SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.time_zone, customer.manager FROM customer LIMIT 1"))[0]).data?.customer;
      if (account && !account.manager) found.push({ id, label: account.descriptiveName ? `${account.descriptiveName} (${number})` : `Account ${number}` });
    } catch (error) {
      // A closed account is still in Google's list, and can't be read any more.
      if (!(error instanceof AppError && error.code === "google_no_access_ads")) throw error;
    }
  }
  return found;
}
