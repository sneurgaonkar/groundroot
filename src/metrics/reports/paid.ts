// The Paid media report: what each ad platform and campaign cost, and whom it
// brought. Money and clicks come from the platforms. Leads come from the CRM
// and are people, so someone who sends a form three times is one. What the
// platforms call a lead stands beside that, and is never added to it.
import { and, eq, gte, like, notLike } from "drizzle-orm";
import { adName, channelOf } from "../../connectors/channels.ts";
import { REST } from "../../connectors/tools.ts";
import { addDays, formatDay, localDay } from "../../core/dates.ts";
import { AppError } from "../../core/errors.ts";
import { campaigns, dailyMetrics, SAMPLE_PREFIX } from "../../db/schema.ts";
import { compared, expected, TREND_WEEKS } from "../board.ts";
import { finder } from "../campaigns.ts";
import { dayRows, daySums, firstLead, type DaySum } from "../days.ts";
import { loadDefinitions } from "../definitions.ts";
import { newPeople, peopleRows, type PeopleSum } from "../people.ts";
import { spanOf, weeksUpTo } from "../periods.ts";
import { NO_CAMPAIGN } from "../read.ts";
import { numbered, page, readCursor, ROWS_AT_ONCE } from "../rows.ts";
import { allOf, comesFrom, coverage, halfSample, isLate, lastOkOf, pickSources, tooFew, type Coverage, type Picked } from "../sources.ts";
import { standoutsOf } from "../standouts.ts";
import { USUAL_WEEKS } from "../usual.ts";
import type { MetricsContext, Period, RowPage, Unit } from "../types.ts";
import { HALF, mainOf, notesOf, numberOf, oldest, trendOf, windows, type Opens, type Report, type ReportCard, type ReportRow, type ReportTable } from "./shape.ts";
import { wordsOf, type OwnId } from "./words.ts";

export const PAID = ["paid_spend", "paid_clicks", "paid_people", "paid_cost", "paid_platform_leads"] as const;
export type Paid = (typeof PAID)[number];
/** The most important one first. */
const ORDER = ["paid_people", "paid_cost", "paid_spend", "paid_platform_leads", "paid_clicks"];
const METRIC: Record<Exclude<Paid, "paid_people" | "paid_cost">, string> = { paid_spend: "ad_spend", paid_clicks: "ad_clicks", paid_platform_leads: "ad_leads" };
const UNITS: Record<Paid, Unit> = { paid_spend: "money", paid_clicks: "count", paid_people: "count", paid_cost: "money", paid_platform_leads: "count" };
const SPLITS = [
  { id: "keywords", title: "Keywords", rowTitle: "Keyword", rest: "All others", metric: "ad_keyword", note: "In Google Ads. Campaigns without keywords are under all others." },
  { id: "terms", title: "Search terms", rowTitle: "What people typed", rest: "All others", metric: "ad_term", note: "In Google Ads. Google keeps rare searches to itself, so those are under all others." },
  { id: "pages", title: "Landing pages", rowTitle: "Page", rest: "All others", metric: "ad_page", note: "The pages that ads in Google Ads lead to." },
] as const;
/** More than this is a list to search, not one to read. */
const SHOWN = 10, CAMPAIGNS_SHOWN = 20;
/** A platform counts as one you advertise on if it had spend in this many days. A lead can come some days after the last of it. */
const ACTIVE_DAYS = 26 * 7;

type Sourced = Awaited<ReturnType<typeof pickSources>>;
type Setup = { ads: Picked | undefined; crm: Picked | undefined; without: Sourced["without"]; half: boolean; imports: boolean; few: string | null; groups: Group[]; plans: { name: string; linkTag: string | null; matchRules: string[] | null }[] };
/** One row of the table by platform: a channel, and the platforms that belong to it. The CRM often knows only "Other ads", so those stay together. */
type Group = { label: string; channel: string; platforms: string[] };

async function prepare(ctx: MetricsContext): Promise<Setup> {
  const [{ sources, without }, { settings }] = await Promise.all([pickSources(ctx, ["leads", "spend"]), loadDefinitions(ctx)]);
  const { leads: crm, spend: ads } = sources;
  const since = addDays(localDay(ctx.now, ctx.workspace.timeZone), -ACTIVE_DAYS);
  const ours = ads?.route === "sample" ? like(campaigns.id, `${SAMPLE_PREFIX}%`) : notLike(campaigns.id, `${SAMPLE_PREFIX}%`);
  const [platforms, plans] = await Promise.all([
    ads ? ctx.db.selectDistinct({ source: dailyMetrics.source }).from(dailyMetrics).where(and(eq(dailyMetrics.metric, "ad_spend"), gte(dailyMetrics.day, since), comesFrom(ads))) : [],
    ctx.db.select({ name: campaigns.name, linkTag: campaigns.linkTag, matchRules: campaigns.matchRules }).from(campaigns).where(ours).orderBy(campaigns.id),
  ]);
  const byChannel = new Map<string, string[]>();
  for (const source of platforms.map((one) => one.source).sort()) { const channel = channelOf(source) ?? "Other ads"; byChannel.set(channel, [...(byChannel.get(channel) ?? []), source]); }
  const groups = [...byChannel].map(([channel, list]): Group => ({ label: new Intl.ListFormat("en-US").format(list.map(adName)), channel, platforms: list }));
  return { ads, crm, without, half: halfSample(sources, ["leads", "spend"]), imports: settings.countImports, few: tooFew(sources, ["leads"]), groups, plans };
}

type Read = { days: DaySum[]; people: PeopleSum[] };
const AD_METRICS = Object.values(METRIC);
async function read(ctx: MetricsContext, { ads, crm, half, imports, groups }: Setup, periods: readonly Period[], metrics: readonly string[] = AD_METRICS): Promise<Read> {
  const [days, people] = await Promise.all([
    daySums(ctx, allOf(ads).flatMap(({ id, skips }) => metrics.map((metric) => ({ metric, sourceId: id, skips }))), periods, null),
    crm && !half && groups.length > 0 ? newPeople(ctx, { sourceId: crm.id, imports }, periods.map((one) => spanOf(one, ctx.workspace.timeZone))) : [],
  ]);
  const channels = new Set(groups.map((one) => one.channel));
  return { days, people: people.filter((one) => channels.has(channelOf(one.channel) ?? "")) };
}

/**
 * What a campaign is called here, whichever tool names it: the plan's name if there is one, else the ad platform's
 * own. Spaces, dashes and capitals make no difference, so "Clinics: Spring" and "clinics-spring" are one row.
 */
function campaignNames({ plans }: Setup, { days, people }: Read): (label: string) => string {
  const find = finder(plans);
  const key = finder([...new Set([...days.map((one) => one.label), ...people.map((one) => one.campaign)])].filter(Boolean).sort().map((label) => ({ name: label, linkTag: null })));
  return (label) => (label === "" ? NO_CAMPAIGN : find(label)?.name ?? key(label)?.name ?? label);
}

const tidy = (value: number) => Math.round(value * 100) / 100;
type Sum = Record<Paid, number | null>;
/** Adds up what is given. Spend in another currency isn't added, and then there is no cost for each lead either. */
function sum(currency: string, days: readonly DaySum[], people: readonly PeopleSum[]): Sum & { others: string[] } {
  const of = (metric: string) => days.filter((one) => one.metric === metric);
  const total = (list: readonly DaySum[]) => tidy(list.reduce((all, one) => all + one.value, 0));
  const mine = of("ad_spend").filter((one) => (one.currency ?? currency) === currency);
  const others = [...new Set(of("ad_spend").filter((one) => one.value > 0 && (one.currency ?? currency) !== currency).map((one) => one.currency!))].sort();
  const spend = total(mine), found = people.reduce((all, one) => all + one.people, 0);
  return { paid_spend: spend, paid_clicks: total(of("ad_clicks")), paid_people: found, paid_cost: spend > 0 && found > 0 && others.length === 0 ? Math.round(spend / found) : null, paid_platform_leads: total(of("ad_leads")), others };
}

export async function paid(ctx: MetricsContext): Promise<Report> {
  const { workspace: { timeZone, currency } } = ctx;
  const { period, before } = windows(ctx);
  const usual = weeksUpTo(addDays(period.from, -7), USUAL_WEEKS), weeks = weeksUpTo(addDays(period.to, -6), TREND_WEEKS);
  const periods = [period, before, ...usual, ...weeks], spans = periods.map((one) => spanOf(one, timeZone));
  const [setup, words] = await Promise.all([prepare(ctx), wordsOf(ctx, PAID)]);
  const { ads, crm, without, half, few } = setup;
  const [all, splits, first] = await Promise.all([read(ctx, setup, periods), ads ? daySums(ctx, allOf(ads).flatMap(({ id, skips }) => SPLITS.flatMap(({ metric }) => ["spend", "clicks", "leads"].map((what) => ({ metric: `${metric}_${what}`, sourceId: id, skips })))), [period], null) : [], crm ? firstLead(ctx, crm.id) : null]);

  /** Without a number from the platform, or without clicks in a file, there is nothing to show. That isn't zero. */
  const has = (metric: string) => all.days.some((one) => one.metric === metric);
  const covers = periods.map((one, i) => {
    const leads = coverage(ctx, "leads", crm, one, spans[i]!, without.leads);
    return { spend: coverage(ctx, "spend", ads, one, spans[i]!, without.spend), leads: half ? NOT_HALF : first !== null && spans[i]!.to <= first ? { ...leads, known: false } : leads };
  });
  const sums = periods.map((_, i) => sum(currency, all.days.filter((one) => one.i === i), all.people.filter((one) => one.i === i)));
  const needs = (id: Paid, i: number): Coverage[] => (id === "paid_people" || id === "paid_cost" ? [covers[i]!.spend, covers[i]!.leads] : [covers[i]!.spend]);
  const known = (id: Paid, i: number) => needs(id, i).every((one) => one.known) && (id === "paid_people" || id === "paid_cost" || has(METRIC[id]));
  const value = (id: Paid, i: number) => (known(id, i) ? sums[i]![id] : null);
  const complete = (id: Paid, i: number) => needs(id, i).every((one) => one.complete) && !(id !== "paid_people" && all.days.some((one) => one.i === i && one.unsettled > 0));

  const { others } = sums[0]!;
  const otherMoney = others.length > 0 ? [`Spend in ${new Intl.ListFormat("en-US").format(others)} is left out, because amounts in different currencies can't be added up.`] : [];
  const cards = words.map((definition): ReportCard => {
    const id = definition.id as Paid, sources = (id === "paid_people" || id === "paid_cost" ? [ads, crm] : [ads]).flatMap(allOf);
    const now = value(id, 0), asOf = lastOkOf(sources);
    const why = now !== null || !known(id, 0) ? [] : id === "paid_cost" ? [others.length > 0 ? "Part of the spend is in another currency, so there is no cost per lead." : sums[0]!.paid_spend === 0 ? "There was no ad spend in these days, so there is no cost per lead." : "No new person came from ads in these days, so there is no cost per lead."] : [];
    const missing = ads && covers[0]!.spend.known && id !== "paid_people" && id !== "paid_cost" && !has(METRIC[id]) ? [id === "paid_clicks" ? "The ad data has no clicks." : "The ad data doesn't say what the platforms count as leads. Match that column when you upload a file, or connect Google Ads with a key."] : [];
    const card = {
      definition, period, currency: UNITS[id] === "money" ? currency : null, value: now, parts: [], against: [], asOf: asOf === null ? null : new Date(asOf).toISOString(), late: sources.some((one) => isLate(one, ctx.now)), sample: half && ads?.route === "sample" && sources.length > 0,
      complete: complete(id, 0), notes: [...new Set([...missing, ...why, ...(id === "paid_spend" ? otherMoney : []), ...needs(id, 0).flatMap((one) => one.notes)])],
      trend: weeks.map((week, n) => { const i = 2 + USUAL_WEEKS + n; return { weekStart: week.from, value: value(id, i), complete: complete(id, i), definitionVersion: definition.version }; }),
    };
    const level = id === "paid_cost";
    const comparison = compared(card, true, usual.map((_, n) => value(id, 2 + n)), level || id === "paid_people" ? few : null, level);
    return { ...card, comparison, expected: expected({ ...card, comparison }, level) };
  });
  const card = (id: Paid) => cards.find((one) => one.definition.id === id)!;
  const standouts = standoutsOf(cards, ORDER);

  const nothing = cards.every((one) => one.value === null);
  const lead = card("paid_people").value === null ? card("paid_spend") : card("paid_people");
  const trend = lead.trend.some((point) => point.value !== null) ? trendOf(lead, lead.definition.id === "paid_people" ? "New people from ads in each week." : "Ad spend in each week.") : null;
  return {
    report: "paid", period, before, currency, main: mainOf(lead, standouts, period),
    numbers: ["paid_people", "paid_cost", "paid_spend", "paid_clicks", "paid_platform_leads"].map((id) => numberOf(card(id as Paid), complete(id as Paid, 1) ? value(id as Paid, 1) : null)),
    trend, standouts, tables: nothing ? [] : [...tablesOf(ctx, setup, all, period, (id) => value(id, 0) !== null), weekly(weeks, (id, n) => value(id, 2 + USUAL_WEEKS + n), (id, n) => complete(id, 2 + USUAL_WEEKS + n)), ...splitTables(currency, splits, period)],
    notes: [...notesOf(cards), ...(splits.length === 0 && ads && !nothing ? ["Keywords, search terms and landing pages come in once Google Ads is connected with a key. A file has campaigns only."] : [])], asOf: oldest(cards),
  };
}
const NOT_HALF: Coverage = { known: false, complete: false, notes: [HALF] };

const COLUMNS = PAID.map((id) => ({ title: { paid_spend: "Spend", paid_clicks: "Clicks", paid_people: "Leads", paid_cost: "Cost per lead", paid_platform_leads: "Leads the platform counts" }[id], unit: UNITS[id] }));
/** `known` says which columns there are any numbers for at all. */
function tablesOf(ctx: MetricsContext, setup: Setup, all: Read, period: Period, known: (id: Paid) => boolean): ReportTable[] {
  const { currency } = ctx.workspace;
  const now = { days: all.days.filter((one) => one.i === 0), people: all.people.filter((one) => one.i === 0) };
  const row = (label: string, days: readonly DaySum[], people: readonly PeopleSum[], part: string | null, more: Partial<ReportRow> = {}): ReportRow & { spend: number } => {
    const sums = sum(currency, days, people);
    // Spend that is only in another currency is not "nothing spent".
    const values = PAID.map((id) => (id === "paid_cost" ? (known("paid_people") ? sums[id] : null) : !known(id) || (id === "paid_spend" && sums.paid_spend === 0 && sums.others.length > 0) ? null : sums[id]));
    return { label, values, opens: PAID.map((id, i) => (id === "paid_cost" || !values[i] || part === "" ? null : { show: id, part, ...period })), spend: sums.paid_spend!, ...more };
  };
  const plain = (rows: (ReportRow & { spend: number })[]): ReportRow[] => rows.map(({ spend: _, ...one }) => one);

  const platforms = setup.groups.map((group) => row(group.label, now.days.filter((one) => group.platforms.includes(one.platform)), now.people.filter((one) => channelOf(one.channel) === group.channel), `platform:${group.channel}`)).sort((a, b) => b.spend - a.spend);
  const nameOf = campaignNames(setup, now);
  const names = [...new Set([...now.days.map((one) => nameOf(one.label)), ...now.people.map((one) => nameOf(one.campaign))])];
  const of = (list: readonly string[]) => [now.days.filter((one) => list.includes(nameOf(one.label))), now.people.filter((one) => list.includes(nameOf(one.campaign)))] as const;
  const ranked = names.map((name) => row(name, ...of([name]), `campaign:${name}`)).filter((one) => one.values.some((value) => value) || (one.values[0] === null && known("paid_spend"))).sort((a, b) => b.spend - a.spend || (b.values[2] ?? 0) - (a.values[2] ?? 0) || (a.label < b.label ? -1 : 1));
  const rest = ranked.slice(CAMPAIGNS_SHOWN).map((one) => one.label);
  const total = row("All ads", now.days, now.people, null, { total: true });
  return [
    { id: "platforms", title: "Platforms", note: "Leads are people in your CRM. The last column is what each platform counts itself, and it differs: a platform counts each form again, on the day of the click, and also people who only saw an ad.", rowTitle: "Platform", bars: true, columns: COLUMNS, rows: plain([...platforms, total]) },
    { id: "campaigns", title: "Campaigns", note: "Put together by name. Spaces, dashes and capitals make no difference.", rowTitle: "Campaign", bars: true, columns: COLUMNS, rows: plain([...ranked.slice(0, CAMPAIGNS_SHOWN), ...(rest.length > 0 ? [row(`${rest.length} other campaigns`, ...of(rest), "")] : []), total]) },
  ];
}

function weekly(weeks: readonly Period[], value: (id: Paid, n: number) => number | null, complete: (id: Paid, n: number) => boolean): ReportTable {
  return {
    id: "weeks", title: "By week", note: null, rowTitle: "Week from", bars: false, columns: COLUMNS,
    rows: weeks.map((week, n) => ({ label: `${formatDay(week.from)}${complete("paid_spend", n) ? "" : ", not complete"}`, values: PAID.map((id) => value(id, n)), opens: PAID.map((id) => (id !== "paid_cost" && value(id, n) ? { show: id, part: null, ...week } : null)) })).filter((one) => one.values.some((each) => each !== null)),
  };
}

function splitTables(currency: string, days: readonly DaySum[], period: Period): ReportTable[] {
  return SPLITS.flatMap(({ id, title, rowTitle, rest, metric, note }): ReportTable[] => {
    const own = days.filter((one) => one.metric.startsWith(`${metric}_`) && (!one.metric.endsWith("_spend") || (one.currency ?? currency) === currency));
    if (own.length === 0) return [];
    const parts = (["spend", "clicks", "leads"] as const).map((what) => { const found = new Map<string, number>(); for (const one of own) if (one.metric === `${metric}_${what}`) found.set(one.label, tidy((found.get(one.label) ?? 0) + one.value)); return found; });
    const labels = [...new Set(own.map((one) => one.label))].filter((label) => label !== REST).sort((a, b) => (parts[0]!.get(b) ?? 0) - (parts[0]!.get(a) ?? 0) || (parts[1]!.get(b) ?? 0) - (parts[1]!.get(a) ?? 0) || (a < b ? -1 : 1));
    const shown = labels.slice(0, SHOWN);
    const others = parts.map((part) => tidy([...part].reduce((all, [label, value]) => all + (shown.includes(label) ? 0 : value), 0)));
    const opens = (i: number, label: string): Opens | null => (parts[i]!.get(label) ? { show: `${metric}_${["spend", "clicks", "leads"][i]!}`, part: label, ...period } : null);
    return [{
      id, title, note, rowTitle, bars: true, columns: [{ title: "Spend", unit: "money" }, { title: "Clicks", unit: "count" }, { title: "Leads Google counts", unit: "count" }],
      rows: [...shown.map((label) => ({ label, values: parts.map((part) => part.get(label) ?? 0), opens: parts.map((_, i) => opens(i, label)) })), ...(others.some((one) => one > 0) ? [{ label: rest, values: others, opens: [null, null, null] }] : [])],
    }];
  });
}

export const isPaid = (id: string): id is Paid => (PAID as readonly string[]).includes(id);
/** The rows behind one number of this report. A part says which platform or campaign, as `platform:LinkedIn`. The cost shows the spend that it is made of. */
export async function paidRows(ctx: MetricsContext, show: Paid | OwnId, period: Period, { part, after }: { part?: string; after?: string }): Promise<RowPage> {
  const setup = await prepare(ctx);
  const { ads, crm, half, imports, groups } = setup;
  const size = ROWS_AT_ONCE + 1, nothing: RowPage = { rows: [], total: 0, next: null };
  const byDay = (days: Awaited<ReturnType<typeof dayRows>>, untitled: string) => page(days, (row) => row.at, (row) => ({ id: row.id, kind: "day", title: row.title || untitled, detail: row.detail && adName(row.detail), on: String(row.at), value: row.value }));
  const cursor = () => { const found = readCursor(after); if (found && !/^\d{4}-\d{2}-\d{2}$/.test(found.value)) throw new AppError("bad_input"); return found; };
  if (!isPaid(show)) return ads ? byDay(await dayRows(ctx, show, ads, period, { label: part, terms: null, currency: show.endsWith("_spend") ? ctx.workspace.currency : undefined, after: cursor(), size }), REST) : nothing;

  const [kind, name] = part === undefined ? [null, ""] : part.startsWith("platform:") ? ["platform", part.slice("platform:".length)] : part.startsWith("campaign:") ? ["campaign", part.slice("campaign:".length)] : [undefined, ""];
  if (kind === undefined) throw new AppError("bad_input");
  if (!ads) return nothing;
  const now = kind === "campaign" ? await read(ctx, setup, [period]) : null;
  const nameOf = now && campaignNames(setup, now);
  const mine = (labels: readonly string[]) => (nameOf ? [...new Set(labels)].filter((label) => nameOf(label) === name) : null);
  const own = kind === "platform" ? groups.filter((one) => one.channel === name) : groups;
  if (show === "paid_people") {
    if (!crm || half) return nothing;
    const zone = ctx.workspace.timeZone, channels = own.map((one) => one.channel);
    const written = (now?.people ?? await newPeople(ctx, { sourceId: crm.id, imports }, [spanOf(period, zone)])).map((one) => one.channel).filter((channel) => channels.includes(channelOf(channel) ?? ""));
    const rows = await peopleRows(ctx, { sourceId: crm.id, imports }, spanOf(period, zone), { channels: [...new Set(written)], campaigns: mine(now?.people.map((one) => one.campaign) ?? []), after: numbered(after), size });
    return page(rows, (row) => row.at, (row) => ({ id: row.id, kind: "lead", title: row.title, detail: row.detail, on: localDay(new Date(row.at), zone), value: 1 }));
  }
  const labels = mine(now?.days.map((one) => one.label) ?? []);
  return byDay(await dayRows(ctx, METRIC[show === "paid_cost" ? "paid_spend" : show], ads, period, { ...(labels && { labels }), ...(kind === "platform" && { platforms: own.flatMap((one) => one.platforms) }), terms: null, currency: show === "paid_spend" || show === "paid_cost" ? ctx.workspace.currency : undefined, after: cursor(), size }), NO_CAMPAIGN);
}
