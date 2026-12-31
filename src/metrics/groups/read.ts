// What is known about a group of pages: how many Google has, how they did
// since the launch and in their first whole week, and what the rule says.
import { desc, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import type { groupDetail, IndexState } from "../../core/api/groups.ts";
import { SEARCH_CAPS } from "../../connectors/searches.ts";
import { addDays, formatDay, localDay, weekStart } from "../../core/dates.ts";
import { pageGroups, SAMPLE_PREFIX, user } from "../../db/schema.ts";
import { listSitePages, pageKey, pathOf, type SitePage } from "../../site/index.ts";
import { daySums } from "../days.ts";
import { bucket, searchSource, type SearchSource } from "../search/read.ts";
import { pickSources } from "../sources.ts";
import type { MetricsContext } from "../types.ts";
import { belongs, coversInWords } from "./members.ts";
import { decideOn, judge, lastDay, mainOf, readRule, stateOf, type Facts } from "./rule.ts";

export type Group = typeof pageGroups.$inferSelect;
export type GroupDetail = z.output<typeof groupDetail>;
type Launched = { page: SitePage; key: string; on: string };

/** A page can go up a few days before the launch. One that is older was there already. */
const EARLY_DAYS = 7;
const SAVED_WEEKS = 26;
/** Fewer other new pages than this say nothing about what is usual. */
const ENOUGH_OTHERS = 5;
const PAGES_SHOWN = 100, WAVES_SHOWN = 26;

const isSample = (group: Group) => group.id.startsWith(SAMPLE_PREFIX);
export const isChecked = ({ indexState }: Pick<SitePage, "indexState">): boolean => indexState !== null && indexState !== "unclear";

/** A page without a date counts from the day we first saw it. */
const startedOn = ({ publishedOn, firstSeenAt }: SitePage, timeZone: string): string => publishedOn ?? localDay(firstSeenAt, timeZone);
export function membersOf(group: Pick<Group, "pattern" | "urlsJson" | "launchedOn">, site: readonly SitePage[], timeZone: string): { launched: Launched[]; older: number } {
  const mine = belongs({ pattern: group.pattern, urls: group.urlsJson }), first = addDays(group.launchedOn, -EARLY_DAYS);
  const all = site.filter((page) => mine(page.url)).map((page): Launched => ({ page, key: pageKey(page.url)!, on: startedOn(page, timeZone) }));
  const launched = all.filter((one) => one.on >= first);
  return { launched, older: all.length - launched.length };
}

const listGroups = ({ db }: Pick<MetricsContext, "db">) => db.select().from(pageGroups).orderBy(desc(pageGroups.launchedOn), pageGroups.name);
/** The website's pages for a group. The sample's group only ever sees the sample's. */
export function sitesFor({ db }: Pick<MetricsContext, "db">): (group: Group) => Promise<SitePage[]> {
  let own: Promise<SitePage[]> | null = null, sample: Promise<SitePage[]> | null = null;
  return (group) => (isSample(group) ? (sample ??= listSitePages(db, "sample")) : (own ??= listSitePages(db)));
}

function grouped<T>(list: readonly T[], by: (one: T) => string): [string, T[]][] {
  const all = new Map<string, T[]>();
  for (const one of list) { const same = all.get(by(one)); if (same) same.push(one); else all.set(by(one), [one]); }
  return [...all];
}

type WeekRow = { week: string; page: string; clicks: number; views: number; final: number };
type Weeks = { source: SearchSource; by: Map<string, Map<string, { clicks: number; views: number }>>; /** Weeks with numbers, and whether they are final. */ final: Map<string, boolean>; /** The most clicks that a page can have had which was left out of a full week. */ cut: Map<string, number> };
/** Clicks and views of every page, by week. */
async function readWeeks(ctx: MetricsContext, sample: boolean, from: string): Promise<Weeks | null> {
  const source = await searchSource(ctx, sample ? "sample" : undefined);
  if (!source || source.sample !== sample) return null;
  const rows = await ctx.db.all<WeekRow>(sql`select week_start as week, page, clicks, impressions as views, is_final as final from search_rows where source_id = ${source.id} and query = '' and page <> '' and week_start >= ${from}`);
  const weeks: Weeks = { source, by: new Map(), final: new Map(), cut: new Map() };
  for (const [saved, list] of grouped(rows, (row) => row.week)) {
    const week = bucket(saved, from);
    weeks.final.set(week, (weeks.final.get(week) ?? true) && list.every((row) => row.final === 1));
    if (list.length >= SEARCH_CAPS.pages) weeks.cut.set(week, list.map((row) => row.clicks).sort((a, b) => b - a)[Math.ceil(SEARCH_CAPS.pages / 2) - 1]!);
    const pages = weeks.by.get(week) ?? new Map<string, { clicks: number; views: number }>();
    weeks.by.set(week, pages);
    for (const { page, clicks, views } of list) {
      const key = pageKey(page), known = key !== null && pages.get(key);
      if (key !== null) pages.set(key, known ? { clicks: known.clicks + clicks, views: known.views + views } : { clicks, views });
    }
  }
  return weeks;
}

const weeksFrom = (first: string, last: string): string[] => { const list: string[] = []; for (let day = first; addDays(day, 6) <= last; day = addDays(day, 7)) list.push(day); return list; };

/** What the rule asks for, as it stands now. */
function factsFor(group: Group, ruleWeeks: number, launched: readonly Launched[], weeks: Weeks | null, weekStartsOn: number): Facts {
  const count = { pages: launched.length, checked: launched.filter(({ page }) => isChecked(page)).length, indexed: launched.filter(({ page }) => page.indexState === "indexed").length };
  if (!weeks) return { ...count, clicks: null, most: null, whole: false };
  let clicks = 0, more = 0, whole = true;
  for (const week of weeksFrom(weekStart(group.launchedOn, weekStartsOn), lastDay(group.launchedOn, ruleWeeks, weekStartsOn))) {
    const pages = weeks.by.get(week);
    whole &&= weeks.final.get(week) ?? false;
    for (const { key } of launched) { const row = pages?.get(key); if (row) clicks += row.clicks; else more += weeks.cut.get(week) ?? 0; }
  }
  return { ...count, clicks, most: clicks + more, whole };
}

/** The numbers that the rule goes by, or null while its time isn't over or something is missing. The nightly job saves them. */
export async function resultFor(ctx: MetricsContext, group: Group, site: readonly SitePage[]): Promise<Facts | null> {
  const { weekStartsOn, timeZone } = ctx.workspace, rule = readRule(group.ruleJson);
  if (!rule || localDay(ctx.now, timeZone) < decideOn(group.launchedOn, rule.weeks, weekStartsOn)) return null;
  const { launched } = membersOf(group, site, timeZone);
  const facts = factsFor(group, rule.weeks, launched, await readWeeks(ctx, isSample(group), weekStart(group.launchedOn, weekStartsOn)), weekStartsOn);
  return judge(rule, facts).met === null ? null : facts;
}

const STATES: { id: IndexState | "none"; title: string; text: string }[] = [
  { id: "indexed", title: "In the index", text: "They can show up in search." },
  { id: "seen", title: "Read, but left out", text: "Google read them and didn't keep them. Often they are too much alike, or say too little." },
  { id: "waiting", title: "Known, not read yet", text: "Google knows the address and will come later. Links from your other pages help." },
  { id: "unknown", title: "Not known to Google", text: "Check that they are in your sitemap, and link to them." },
  { id: "blocked", title: "Blocked", text: "Your website tells Google to stay away, or it asks for a sign-in or gives an error." },
  { id: "left_out", title: "Counted as another page", text: "Google takes them for a copy, or they lead on to another address." },
  { id: "none", title: "Not checked yet", text: "Their turn comes in one of the next nights." },
  { id: "unclear", title: "No clear answer", text: "Google didn't say. We ask again in a few days." },
];
const stateId = ({ indexState }: SitePage) => STATES.find((one) => one.id === indexState)?.id ?? "none";
const titleOf = (page: SitePage): string => STATES.find((one) => one.id === stateId(page))!.title;

/** The list, with the main point of each. It reads searches only for a rule whose time is over and that isn't settled yet. */
export async function readGroups(ctx: MetricsContext) {
  const { timeZone, weekStartsOn } = ctx.workspace, today = localDay(ctx.now, timeZone), siteOf = sitesFor(ctx);
  const groups = (await listGroups(ctx)).map((group) => {
    const rule = readRule(group.ruleJson), on = rule && decideOn(group.launchedOn, rule.weeks, weekStartsOn);
    return { group, rule, on, due: rule !== null && !rule.result && on !== null && today >= on };
  });
  // Every page's weeks are a large read, so the groups share one that begins with the oldest launch.
  const read = (sample: boolean) => {
    const launches = groups.filter(({ group, due }) => due && isSample(group) === sample).map(({ group }) => group.launchedOn).sort();
    return launches.length > 0 ? readWeeks(ctx, sample, weekStart(launches[0]!, weekStartsOn)) : null;
  };
  const [ownWeeks, sampleWeeks] = await Promise.all([read(false), read(true)]);
  return Promise.all(groups.map(async ({ group, rule, on, due }) => {
    const { launched } = membersOf(group, await siteOf(group), timeZone);
    const counted = rule?.result ?? factsFor(group, rule?.weeks ?? 0, launched, due ? (isSample(group) ? sampleWeeks : ownWeeks) : null, weekStartsOn);
    const state = rule && on ? stateOf(today, group.launchedOn, on, judge(rule, counted).met) : today < group.launchedOn ? "ahead" : null;
    return { id: group.id, name: group.name, sample: isSample(group), launchedOn: group.launchedOn, decision: group.decision, main: mainOf({ ...counted, clicks: null, launchedOn: group.launchedOn, today, state, on, decision: group.decision }) };
  }));
}

export async function readGroup(ctx: MetricsContext, id: string, mayDecide: boolean): Promise<GroupDetail | null> {
  const { db, workspace: { timeZone, weekStartsOn }, now } = ctx;
  const [found] = await db.select({ group: pageGroups, by: user.name }).from(pageGroups).leftJoin(user, eq(user.id, pageGroups.decidedBy)).where(eq(pageGroups.id, id)).limit(1);
  if (!found) return null;
  const { group, by } = found, sample = isSample(group), today = localDay(now, timeZone);
  const site = await sitesFor(ctx)(group);
  const { launched, older } = membersOf(group, site, timeZone);
  const start = weekStart(group.launchedOn, weekStartsOn), oldest = addDays(weekStart(today, weekStartsOn), -7 * SAVED_WEEKS);
  const from = start < oldest ? oldest : start;
  // The sample's pages with a real tool's numbers would mean nothing, and the other way around.
  const side = site.some((page) => page.sample);
  const [weeks, { sources: { visits: visitSource } }] = await Promise.all([readWeeks(ctx, side, oldest), pickSources(ctx, ["visits"])]);
  const since = [...(weeks?.by ?? [])].filter(([week]) => week >= from).map(([, pages]) => pages);
  const total = (keys: readonly string[]) => (weeks && since.length > 0 ? since.reduce((all, pages) => keys.reduce((sum, key) => { const row = pages.get(key); return row ? { clicks: sum.clicks + row.clicks, views: sum.views + row.views } : sum; }, all), { clicks: 0, views: 0 }) : { clicks: null, views: null });

  const firstWeek = (list: readonly Launched[]) => {
    const known = list.flatMap(({ key, on }) => {
      const week = weekStart(on, weekStartsOn) === on ? on : addDays(weekStart(on, weekStartsOn), 7), pages = weeks?.by.get(week);
      return pages ? [pages.get(key) ?? { clicks: 0, views: 0 }] : [];
    });
    const each = (field: "clicks" | "views") => known.reduce((sum, one) => sum + one[field], 0) / known.length;
    return known.length === 0 ? null : { pages: known.length, seen: known.filter((one) => one.views > 0).length / known.length, clicks: each("clicks"), views: each("views") };
  };
  const mine = new Set(launched.map((one) => one.key));
  const others = site.filter((page) => page.publishedOn !== null && page.publishedOn >= oldest).map((page): Launched => ({ page, key: pageKey(page.url)!, on: page.publishedOn! })).filter((one) => !mine.has(one.key));
  const usual = firstWeek(others);

  const visits = visitSource && (visitSource.route === "sample") === side && launched.length > 0
    ? (await daySums(ctx, [{ metric: "page_sessions", sourceId: visitSource.id }], [{ from: group.launchedOn, to: today }], null)).filter(({ label }) => [...mine].some((key) => pathOf(key) === (label.replace(/\/+$/, "") || "/"))).reduce((sum, one) => sum + one.value, 0)
    : null;

  const rule = readRule(group.ruleJson), on = rule && decideOn(group.launchedOn, rule.weeks, weekStartsOn);
  const facts = factsFor(group, rule?.weeks ?? 0, launched, weeks, weekStartsOn);
  const judged = rule && judge(rule, rule.result ?? facts);
  const state = rule && on ? stateOf(today, group.launchedOn, on, judged!.met) : today < group.launchedOn ? "ahead" : null;
  const all = total([...mine]);

  const waves = grouped(launched, (one) => weekStart(one.on, weekStartsOn)).sort(([a], [b]) => (a < b ? -1 : 1)).slice(-WAVES_SHOWN).map(([week, list]) => ({
    week, pages: list.length, checked: list.filter(({ page }) => isChecked(page)).length, indexed: list.filter(({ page }) => page.indexState === "indexed").length, first: firstWeek(list), ...total(list.map((one) => one.key)),
  }));
  const order = (page: SitePage) => (stateId(page) === "indexed" ? 1 : 0);
  const pages = launched.toSorted((a, b) => order(a.page) - order(b.page) || (a.on === b.on ? (a.key < b.key ? -1 : 1) : a.on < b.on ? 1 : -1)).slice(0, PAGES_SHOWN).map(({ page, key, on }) => ({ url: page.url, title: page.title ?? pathOf(key), on, state: titleOf(page), ...total([key]) }));

  const listed = group.urlsJson?.length ?? 0, notes: string[] = [];
  if (site.length === 0) notes.push("Your website's pages aren't known yet. An owner can name the website in Brain, in an approved public fact called company.website.");
  if (older > 0) notes.push(`${older === 1 ? "One page fits" : `${older} pages fit`} this group and ${older === 1 ? "was" : "were"} online more than a week before the launch, so ${older === 1 ? "it isn't" : "they aren't"} counted.`);
  if (listed > launched.length + older) notes.push(`${listed - launched.length - older} of the ${listed} addresses aren't in your website's own list of pages, its sitemap. They can't be checked, and aren't counted.`);
  if (launched.some(({ page }) => page.publishedOn === null)) notes.push("Some pages don't say when they were published. They count from the day Groundroot first saw them.");
  if (!weeks) notes.push("Clicks aren't known. Connect Search Console to see them.");
  else {
    if (weeks.cut.size > 0) notes.push(`Your website has more pages than we keep search numbers for. A page outside the ${SEARCH_CAPS.pages.toLocaleString("en-US")} that count most in a week shows no clicks for it.`);
    const open = [...weeks.final].filter(([, final]) => !final).map(([week]) => week).sort()[0];
    if (open) notes.push(`Not final: the week from ${formatDay(open)}. Its clicks can still go up.`);
    if (start < oldest) notes.push(`Search numbers are kept for ${SAVED_WEEKS} weeks, so clicks before ${formatDay(oldest)} aren't in here.`);
  }
  if (visits !== null) notes.push("Visits are only counted on days when a page was among the 25 where most visits start.");
  if (group.launchedOn <= today && usual && usual.pages < ENOUGH_OTHERS) notes.push(`Only ${usual.pages} other new ${usual.pages === 1 ? "page" : "pages"} went online in the last ${SAVED_WEEKS} weeks. That is too few to compare a first week with.`);

  return {
    id, name: group.name, sample: sample || side, launchedOn: group.launchedOn, covers: coversInWords({ pattern: group.pattern, urls: group.urlsJson }), mayDecide: mayDecide && today >= group.launchedOn,
    main: mainOf({ ...(rule?.result ?? facts), clicks: all.clicks, launchedOn: group.launchedOn, today, state, on, decision: group.decision }),
    decision: group.decision && group.decidedAt ? { kind: group.decision, by, at: group.decidedAt.toISOString() } : null,
    rule: rule && on && state ? { decideOn: on, state, fixedOn: rule.result?.on ?? null, checks: judged!.checks } : null,
    numbers: { pages: launched.length, checked: facts.checked, indexed: facts.indexed, ...all, visits },
    states: STATES.map(({ id: which, title, text }) => ({ id: which, title, text, count: launched.filter(({ page }) => stateId(page) === which).length })).filter((one) => one.count > 0),
    waves, usual: usual && usual.pages >= ENOUGH_OTHERS ? usual : null, pages, more: launched.length - pages.length, notes,
  };
}
