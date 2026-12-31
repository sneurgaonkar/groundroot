// The fixed list of things Ask can look up. The AI fills in this form and
// nothing else. Code checks it, runs it and never turns any of it into a query.
import { and, asc, desc, eq, gte, isNull, lte, sql, type SQLWrapper } from "drizzle-orm";
import { z } from "zod";
import { readFacts } from "../brain/index.ts";
import { outside, STATE_NAMES } from "../brain/playbook.ts";
import { addDays, daysBetween, formatDay, formatTime, localDay, weekStart } from "../core/dates.ts";
import type { Role } from "../core/http.ts";
import type { Workspace } from "../core/module.ts";
import { openPages } from "../core/modules.ts";
import { findPages } from "../core/find-pages.ts";
import { kindsInWords, type Page } from "../core/page-list.ts";
import type { Db } from "../db/index.ts";
import { calls, campaigns, changes, companies, deals, FACT_TYPES, facts, meetings, user } from "../db/schema.ts";
import { formatValue, METRICS, readMetric, readPipeline, readWeeks, type MetricId, type MetricsContext, type MetricValue, type Unit } from "../metrics/index.ts";
import { compare as compareWithUsual, USUAL_WEEKS, type Move } from "../metrics/usual.ts";
import { average, change, share, total } from "./compare.ts";
import { lookInCrm } from "./crm.ts";
import { nothing, type Found, type FoundFact, type Source } from "./packet.ts";
import { before, dates, nameDays, namedPeriod, NAMED_PERIODS, span, weekOfMonth, WEEKS_OF_MONTH, whenOf, type NamedPeriod, type Span, type WeekOfMonth } from "./periods.ts";
import { MISSING_TEXT, NOT_FOUND, type Missing } from "./refuse.ts";
import { pickQuotes, searchWords, TOPICS, type Topic } from "./words.ts";

/** The parts of the app Ask reads through. Tests pass stand-ins. */
export type Doors = { readMetric: typeof readMetric; readWeeks: typeof readWeeks; readPipeline: typeof readPipeline; formatValue: typeof formatValue; readFacts: typeof readFacts; openPages: (db: Db, role: Role) => Promise<Page[]> };
export const realDoors: Doors = { readMetric, readWeeks, readPipeline, formatValue, readFacts, openPages: (db, role) => openPages(db, role) };
export type LookupContext = {
  env: Pick<Env, "DB" | "SEARCH">; db: Db; workspace: Workspace; now: Date; role: Role; doors: Doors;
  /** The time that a number is compared with goes by its own name or dates, never "the week before". */
  ownNames?: boolean;
  /** Leaves out what was written in the CRM, for whoever answers to someone outside Groundroot, such as an AI assistant. */
  withoutCrmText?: boolean;
};

export const MAX_LOOKUPS = 4;
const MOST_WORDS = 5;
const TREND_WEEKS = [4, 8, 12, 26] as const;

// --- The form the AI fills in: flat, with only the fields that apply ---

/**
 * Left out means null. The models write fields in this order and can't go back.
 * So the first ones, which many questions need, must always be written, or a
 * comparison is lost without a word. The rest may be left out: a model that has
 * to write every field sometimes never finishes.
 */
const always = <S extends z.ZodType>(field: S) => field.nullable();
const maybe = <S extends z.ZodType>(field: S) => field.nullable().default(null);
const short = maybe(z.string().trim().max(120));
export const lookupForm = z.object({
  kind: z.enum(["metric", "trend", "bridge", "words", "fact", "company", "campaign"]),
  metric: always(z.enum(METRICS)),
  period: always(z.enum([...NAMED_PERIODS, "dates", "week_of", ...WEEKS_OF_MONTH.map((which) => `${which}_week_of_month` as const)])),
  from: always(z.string().max(10)), to: always(z.string().max(10)),
  compare: always(z.enum(["before", "usual"])),
  part: always(z.string().trim().max(120)),
  weeks: maybe(z.number()),
  // The AI often lists more, with the question's own words first. Asking it again for fewer takes seconds and finds nothing better.
  words: maybe(z.array(z.string().trim().min(1).max(60)).max(50).transform((words) => words.slice(0, MOST_WORDS))),
  topic: maybe(z.enum(TOPICS)),
  text: short,
  fact_type: maybe(z.enum(FACT_TYPES)),
});
export type LookupForm = z.output<typeof lookupForm>;

/** `week` is a whole company week: the one with `day` in it, or the first or last of that day's month. */
export type When = { named: NamedPeriod } | { from: string; to: string } | { week: "of" | WeekOfMonth; day: string };
export type Lookup =
  | { kind: "metric"; metric: MetricId; when: When; compare: "before" | "usual" | null; part: string | null }
  | { kind: "trend"; metric: MetricId; weeks: number }
  | { kind: "bridge"; when: When }
  | { kind: "words"; phrases: string[]; topic: Topic | null; when: When | null }
  | { kind: "fact"; text: string | null; type: (typeof FACT_TYPES)[number] | null }
  | { kind: "company"; text: string }
  | { kind: "campaign"; text: string | null }
  /** What people logged. The AI can't pick this one: it gets the changes that belong to a number. */
  | { kind: "changes"; when: When }
  /** Where in Groundroot something is. The AI can't pick this one either: code sees that a question asks for a page. */
  | { kind: "page"; text: string };
export const LOOKUP_KINDS: readonly Lookup["kind"][] = ["metric", "trend", "bridge", "words", "fact", "company", "campaign", "changes", "page"];

const isDay = (day: string | null): day is string => { try { return day !== null && addDays(day, 0) === day; } catch { return false; } };

/** The time that a form names, or the reason why it can't be one. Null if it names none. */
export function toWhen({ period, from, to }: Pick<LookupForm, "period" | "from" | "to">): When | string | null {
  if (period === null) return null;
  if (period !== "dates" && period.includes("week_of")) {
    if (!isDay(from)) return `With period "${period}", give a day in "from" as YYYY-MM-DD.`;
    return { week: period === "week_of" ? "of" : WEEKS_OF_MONTH.find((which) => period === `${which}_week_of_month`)!, day: from };
  }
  if (period !== "dates") return { named: period as NamedPeriod };
  if (!isDay(from) || !isDay(to)) return "With period \"dates\", give \"from\" and \"to\" as YYYY-MM-DD.";
  if (from > to) return "\"from\" must not be after \"to\".";
  if (daysBetween(from, to) > 730) return "Dates can cover two years at most.";
  return { from, to };
}

/** From the form to one exact lookup, or the reason why it can't be one. */
export function toLookup(form: LookupForm): Lookup | string {
  const time = toWhen(form);
  if (typeof time === "string") return time;
  switch (form.kind) {
    case "metric":
      if (!form.metric) return "A metric lookup needs \"metric\".";
      if (!time) return "A metric lookup needs \"period\".";
      return { kind: "metric", metric: form.metric, when: time, compare: form.compare, part: form.part || null };
    case "trend":
      if (!form.metric) return "A trend lookup needs \"metric\".";
      return { kind: "trend", metric: form.metric, weeks: TREND_WEEKS.find((weeks) => weeks >= (form.weeks ?? 12)) ?? 26 };
    case "bridge": return time ? { kind: "bridge", when: time } : "A bridge lookup needs \"period\".";
    case "words":
      if (!form.topic && !form.words?.length) return "A words lookup needs \"words\" or \"topic\".";
      return { kind: "words", phrases: form.words ?? [], topic: form.topic, when: time };
    case "fact": return form.text || form.fact_type ? { kind: "fact", text: form.text || null, type: form.fact_type } : "A fact lookup needs \"text\" or \"fact_type\".";
    case "company": return form.text ? { kind: "company", text: form.text } : "A company lookup needs its name in \"text\".";
    case "campaign": return { kind: "campaign", text: form.text || null };
  }
}

/**
 * "February, and January against the month before" is one comparison written
 * as two, and it would leave two different months called "the month before".
 * Here it becomes February against the month before.
 */
export function joinLookups(ctx: Clock, lookups: readonly Lookup[]): Lookup[] {
  const kept = [...lookups];
  for (let i = 0; i < kept.length; i++) {
    const newer = kept[i]!;
    if (newer.kind !== "metric" || newer.compare === "usual") continue;
    const { period, named } = periodOf(ctx, newer.when);
    const prior = before(period, named);
    const at = kept.findIndex((older, j) => {
      if (j === i || older.kind !== "metric" || older.metric !== newer.metric || older.compare === "usual" || simple(older.part ?? "all") !== simple(newer.part ?? "all")) return false;
      const days = spanOf(ctx, older.when);
      return days.from === prior.from && days.to === prior.to;
    });
    if (at < 0) continue;
    kept[i] = { ...newer, compare: "before", part: newer.part ?? (kept[at] as typeof newer).part };
    kept.splice(at, 1);
    if (at < i) i--;
  }
  return kept;
}
/** Do these numbers start from different times? Then "the week before" could mean more than one week. */
export const manyTimes = (ctx: Clock, lookups: readonly Lookup[]): boolean =>
  new Set(lookups.flatMap((lookup) => { if (lookup.kind !== "metric") return []; const { from, to } = spanOf(ctx, lookup.when); return [`${from} ${to}`]; })).size > 1;

// --- Running them ---

/**
 * A new source gets a kind of its own: a line in `lookupForm`, `Lookup` and `LOOKUP_KINDS`, a case in `toLookup` and
 * here, one in looked.ts, and a sentence in PLAN_INSTRUCTION. The playbook's facts need none: a new type in FACT_TYPES
 * is found by "fact". Saved reports will need one.
 */
export async function look(ctx: LookupContext, lookup: Lookup): Promise<Found> {
  switch (lookup.kind) {
    case "metric": return lookMetric(ctx, lookup);
    case "trend": return lookTrend(ctx, lookup);
    case "bridge": return lookBridge(ctx, lookup.when);
    case "words": return lookWords(ctx, lookup);
    case "fact": return lookFact(ctx, lookup);
    case "company": return lookCompany(ctx, lookup.text);
    case "campaign": return lookCampaign(ctx, lookup.text);
    case "changes": return lookChanges(ctx, lookup.when);
    case "page": return lookPage(ctx, lookup.text);
  }
}

type Clock = Pick<LookupContext, "now" | "workspace">;
/** The days, and the name we know them by if they have one. */
function periodOf({ now, workspace }: Clock, when: When): { period: Span; named: NamedPeriod | null } {
  if ("named" in when) return { period: namedPeriod(when.named, now, workspace), named: when.named };
  const today = localDay(now, workspace.timeZone);
  const start = "week" in when ? weekStart(when.day, workspace.weekStartsOn) : "";
  const { from, to } = !("week" in when) ? when : when.week === "of" ? { from: start, to: addDays(start, 6) } : weekOfMonth(when.week, when.day, workspace.weekStartsOn);
  // Days to come hold nothing yet, so a period that runs into them ends today.
  return nameDays(from, from <= today && to > today ? today : to, now, workspace);
}
export const spanOf = (ctx: Clock, when: When): Span => periodOf(ctx, when).period;
const metricsOf = ({ db, workspace, now }: LookupContext): MetricsContext => ({ db, workspace, now });
const title = (period: Span) => (period.name ? `${period.name} (${period.dates})` : period.dates);
const present = <T>(items: (T | null | undefined | false)[]): T[] => items.filter((item): item is T => Boolean(item));
const simple = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function numberLink(metric: MetricId, period: { from: string; to: string }): string {
  return `/m/numbers?${new URLSearchParams({ metric, from: period.from, to: period.to })}`;
}
const OWNER_OF: Record<MetricId, Missing> = {
  leads: "crm", qualified_leads: "crm", deals_created: "crm", deals_created_value: "crm", open_pipeline: "crm", pushed_deals: "crm", pushed_value: "crm", won_revenue: "crm", win_rate: "crm",
  sessions: "web_analytics", key_events: "web_analytics", brand_clicks: "search_tool", non_brand_clicks: "search_tool", ad_spend: "ad_platform", cost_per_qualified_lead: "ad_platform",
};

/** What a reader must know before trusting a number. */
function warnings(value: MetricValue, period: Span, ctx: LookupContext): string[] {
  const name = value.definition.title;
  const today = localDay(ctx.now, ctx.workspace.timeZone);
  return present([
    // Ours below says it with the period's name.
    ...value.notes.filter((note) => note !== "This period isn't over yet."),
    value.late && `Late: ${name} may be missing the newest days.${value.asOf ? ` The oldest part is from ${formatDay(localDay(new Date(value.asOf), ctx.workspace.timeZone))}.` : ""}`,
    !value.complete && (period.to >= today ? `Not final: ${title(period)} isn't over yet, so ${name} will still change.` : `Not final: some days of ${name} for ${title(period)} are still coming in.`),
  ]);
}
/** A change of a rate is in points, or 24% to 30% would read as "6%". */
const sizeText = (ctx: LookupContext, size: number, unit: Unit, currency: string | null) =>
  unit === "rate" ? `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(size * 100)} points` : ctx.doors.formatValue(size, unit, currency);
const wayWord = { up: "up", down: "down", same: "no change" } as const;

async function lookMetric(ctx: LookupContext, { metric, when, compare, part }: Extract<Lookup, { kind: "metric" }>): Promise<Found> {
  const { period, named } = periodOf(ctx, when);
  if (period.from > localDay(ctx.now, ctx.workspace.timeZone)) return nothing("I can't predict that. I only show what has already happened.", "Ask about a time that has passed.");
  const { readMetric: read, formatValue: show } = ctx.doors;
  const prior = compare === "before" ? before(period, named) : null;
  const earlier = prior && ctx.ownNames ? nameDays(prior.from, prior.to, ctx.now, ctx.workspace).period : prior;
  const [now, then] = await Promise.all([read(metricsOf(ctx), metric, period), earlier && read(metricsOf(ctx), metric, earlier)]);
  // Ad platforms know a campaign by its link tag. People know its name, or only its channel.
  const known = now.definition.splitBy === "campaign" ? await ctx.db.select({ name: campaigns.name, tag: campaigns.linkTag, channel: campaigns.channel }).from(campaigns).limit(1_000) : [];
  const alsoCalled = new Map<string, string[]>();
  for (const value of present([now, then])) {
    for (const item of value.parts) {
      const campaign = known.find((row) => row.tag === item.label || row.name === item.label);
      if (campaign) { item.label = campaign.name; alsoCalled.set(campaign.name, present([campaign.tag, campaign.channel])); }
    }
  }
  const { definition: { title: name, unit, text }, currency } = now;
  const notes = [...warnings(now, period, ctx), ...(then && earlier ? warnings(then, earlier, ctx) : [])];
  if (now.asOf === null && !now.value) return nothing(`No connected tool shares ${name.toLowerCase()} yet.`, MISSING_TEXT[OWNER_OF[metric]], now.notes);
  if (now.value === null) return nothing(`${name} can't be worked out for ${title(period)}.`, now.notes[0] ?? "Try a longer time.", notes);

  const source = (at: Span): Source => ({ kind: "number", label: `${name}, ${title(at)}`, detail: text, link: numberLink(metric, at) });
  const about = (at: Span | null, ...more: (string | null)[]) => present([name, at?.name, ...more]);
  const facts: FoundFact[] = [];
  const during = whenOf(period, ctx.now, ctx.workspace, { against: earlier }), beforeThat = earlier && whenOf(earlier, ctx.now, ctx.workspace);
  /** One number, and how it differs from the time before. */
  const add = (label: string | null, value: number, old: number | null) => {
    const of = label ? `${name} from ${label}` : name;
    const small = of.replace(name, name.toLowerCase());
    const moved = old !== null && earlier ? change(value, old, unit) : null;
    facts.push({ label: `${of}, ${title(period)}`, shown: show(value, unit, currency), about: about(period, label, moved && earlier!.name), direction: moved?.direction, when: during, source: source(period) });
    if (!moved || !earlier) return;
    facts.push({ label: `${of}, ${title(earlier)}`, shown: show(old!, unit, currency), about: about(earlier, label), when: beforeThat!, source: source(earlier) });
    const than = `against ${earlier.name ?? earlier.dates}: ${wayWord[moved.direction]}`;
    facts.push({ label: `Difference in ${small} ${than}`, shown: sizeText(ctx, moved.size, unit, currency), about: about(period, label, earlier.name), direction: moved.direction, when: during, source: source(period) });
    if (moved.share !== null) facts.push({ label: `Difference in ${small} ${than}, in percent`, shown: show(moved.share, "rate", null), about: about(period, label, earlier.name), direction: moved.direction, when: during, source: source(period) });
  };
  const addShare = (label: string, value: number) => {
    const portion = unit === "rate" ? null : share(value, now.value!);
    if (portion !== null) facts.push({ label: `Share of ${name.toLowerCase()} from ${label}, ${title(period)}`, shown: show(portion, "rate", null), about: about(period, label), when: during, source: source(period) });
  };

  const partOf = (value: MetricValue | null | undefined | false, label: string) => (value ? value.parts.find((item) => item.label === label)?.value ?? 0 : null);
  const wanted = part && simple(part);
  if (wanted && wanted !== "all") {
    const labels = [...new Set([...now.parts, ...(then ? then.parts : [])].map((item) => item.label))];
    const names = (label: string) => [label, ...(alsoCalled.get(label) ?? [])].map(simple).filter(Boolean);
    const matches = labels.filter((label) => names(label).includes(wanted));
    const close = matches.length > 0 ? matches : labels.filter((label) => names(label).some((name) => name.includes(wanted) || wanted.includes(name)));
    if (close.length === 0) {
      return labels.length === 0
        ? nothing(NOT_FOUND, `${name} isn't split up that way. Ask for the total.`, notes)
        : nothing(NOT_FOUND, `${name} for ${title(period)} is split into ${new Intl.ListFormat("en-US").format(labels.slice(0, 8))}. ${MISSING_TEXT[OWNER_OF[metric]]}`, notes);
    }
    if (close.length > 1 && unit !== "rate") add(`all ${close.length} parts that match "${part}"`, total(close.map((label) => partOf(now, label)!)), then ? total(close.map((label) => partOf(then, label)!)) : null);
    for (const label of close.slice(0, 4)) { add(label, partOf(now, label)!, partOf(then, label)); addShare(label, partOf(now, label)!); }
  }
  if (!wanted || wanted === "all" || facts.length > 0) add(null, now.value, then ? then.value : null);
  if (wanted === "all") {
    const rows = [...new Set([...now.parts, ...(then ? then.parts : [])].map((item) => item.label))].map((label) => ({ label, value: partOf(now, label)!, old: partOf(then, label) }));
    // With something to compare, the biggest moves matter most.
    rows.sort((a, b) => (then ? Math.abs(b.value - (b.old ?? 0)) - Math.abs(a.value - (a.old ?? 0)) : b.value - a.value) || a.label.localeCompare(b.label));
    rows.slice(0, 5).forEach((row, i) => { add(row.label, row.value, row.old); if (i === 0) addShare(row.label, row.value); });
    if (rows.length > 5) notes.push(`Only the first 5 of ${rows.length} parts are here. The Numbers page has all of them.`);
  }

  if (compare === "usual") {
    const move = await usualLevel(ctx, metric, period, now.value, unit);
    const usual = move?.usual ?? null;
    if (!move || usual === null) notes.push("There isn't a usual level for that time. It needs a whole week with 8 weeks before it.");
    else {
      const moved = change(now.value, usual, unit);
      const eight = whenOf(span(addDays(period.from, -7 * USUAL_WEEKS), addDays(period.from, -1), `the ${USUAL_WEEKS} weeks before`), ctx.now, ctx.workspace);
      facts.push({ label: `Usual ${name.toLowerCase()}: the middle of the 8 weeks before`, shown: show(usual, unit, currency), about: [name], when: { ...eight, names: [...eight.names, "weeks before"] }, source: source(span(addDays(period.from, -7 * USUAL_WEEKS), addDays(period.from, -1), null)) });
      facts.push({ label: `Difference in ${name.toLowerCase()} against the usual level: ${wayWord[moved.direction]}`, shown: sizeText(ctx, moved.size, unit, currency), about: about(period), direction: moved.direction, when: during, source: source(period) });
      if (moved.share !== null) facts.push({ label: `Difference in ${name.toLowerCase()} against the usual level: ${wayWord[moved.direction]}, in percent`, shown: show(moved.share, "rate", null), about: about(period), direction: moved.direction, when: during, source: source(period) });
      const verdict = { above: "above the usual level", below: "below the usual level", usual: "close to the usual level", too_early: null }[move.state];
      if (verdict) facts.push({ label: `Is ${name.toLowerCase()} out of the ordinary, ${title(period)}`, shown: verdict, about: about(period), text: true, when: during, source: source(period) });
      const first = facts.find((fact) => fact.label === `${name}, ${title(period)}`);
      if (first && !first.direction) first.direction = moved.direction;
    }
  }
  const logged = compare ? await changesBetween(ctx, earlier?.from ?? addDays(period.from, -7), period.to) : [];
  return { facts, quotes: [], changes: logged, notes, grades: present([wanted !== null && "shown" as const, logged.length > 0 && "same_time" as const]) };
}

/** By the same noise rules as the Numbers page, so that both call the same week normal. */
async function usualLevel(ctx: LookupContext, metric: MetricId, period: Span, value: number, unit: Unit): Promise<Move | null> {
  const thisWeek = weekStart(localDay(ctx.now, ctx.workspace.timeZone), ctx.workspace.weekStartsOn);
  const isWeek = weekStart(period.from, ctx.workspace.weekStartsOn) === period.from && daysBetween(period.from, period.to) === 6;
  const ago = daysBetween(period.from, thisWeek) / 7;
  if (!isWeek || ago < 1 || ago > 52) return null;
  const from = addDays(period.from, -7 * USUAL_WEEKS);
  const weeks = (await ctx.doors.readWeeks(metricsOf(ctx), metric, ago + USUAL_WEEKS)).filter((week) => week.weekStart >= from && week.weekStart < period.from);
  return compareWithUsual(unit, value, weeks.map((week) => week.value));
}

async function changesBetween(ctx: LookupContext, from: string, to: string, most = 5): Promise<Found["changes"]> {
  const rows = await ctx.db.select().from(changes).where(and(gte(changes.happenedOn, from), lte(changes.happenedOn, to))).orderBy(desc(changes.happenedOn), asc(changes.id)).limit(most);
  return rows.map((row) => showChange(ctx, row));
}
const MOST_CHANGES = 20;
async function lookChanges(ctx: LookupContext, when: When): Promise<Found> {
  const period = spanOf(ctx, when);
  // One more than is shown tells whether there are more.
  const found = await changesBetween(ctx, period.from, period.to, MOST_CHANGES + 1);
  if (found.length === 0) return nothing(`Nobody logged a change for ${title(period)}.`, "Try a longer time.");
  return { facts: [], quotes: [], changes: found.slice(0, MOST_CHANGES), grades: ["shown"], notes: found.length > MOST_CHANGES ? [`Only the newest ${MOST_CHANGES} changes are here. Ask for a shorter time to see the others.`] : [] };
}
const showChange = ({ now, workspace }: Clock, row: typeof changes.$inferSelect): Found["changes"][number] => ({ on: formatDay(row.happenedOn), title: row.title, when: whenOf(span(row.happenedOn, row.happenedOn), now, workspace, { event: true }), source: { kind: "change", label: row.title, detail: `Logged on ${formatDay(row.happenedOn)}`, link: null } });

async function lookTrend(ctx: LookupContext, { metric, weeks }: Extract<Lookup, { kind: "trend" }>): Promise<Found> {
  const points = await ctx.doors.readWeeks(metricsOf(ctx), metric, weeks);
  const known = points.filter((point): point is typeof point & { value: number } => point.value !== null);
  const last = known.at(-1);
  if (!last) return nothing(NOT_FOUND, MISSING_TEXT[OWNER_OF[metric]]);
  const week = (start: string) => span(start, addDays(start, 6), null);
  const now = await ctx.doors.readMetric(metricsOf(ctx), metric, week(last.weekStart));
  const { definition: { title: name, unit, text }, currency } = now;
  const all = span(points[0]!.weekStart, addDays(points.at(-1)!.weekStart, 6), null);
  if (now.asOf === null && known.every((point) => point.value === 0)) return nothing(`No connected tool shares ${name.toLowerCase()} yet.`, MISSING_TEXT[OWNER_OF[metric]]);
  const show = (value: number) => ctx.doors.formatValue(value, unit, currency);
  const source = (at: Span): Source => ({ kind: "number", label: `${name}, ${at.dates}`, detail: text, link: numberLink(metric, at) });
  const pick = (better: (a: number, b: number) => boolean) => known.reduce((best, point) => (better(point.value, best.value) ? point : best));
  const high = pick((a, b) => a > b), low = pick((a, b) => a < b);
  const mean = average(known.map((point) => point.value), unit)!;
  const whole = whenOf(all, ctx.now, ctx.workspace);
  /** A week among these weeks: "in the last few weeks, the lowest was" is true of it too. */
  const during = (at: Span) => { const own = whenOf(at, ctx.now, ctx.workspace); return { ...own, names: [...own.names, ...whole.names.filter((name) => / \w+s$/.test(name))] }; };
  const at = (words: string, point: { weekStart: string; value: number }): FoundFact[] => [
    { label: `${name}, ${words}`, shown: show(point.value), about: [name], when: during(week(point.weekStart)), source: source(week(point.weekStart)) },
    { label: `Dates of ${words}`, shown: week(point.weekStart).dates, text: true, when: during(week(point.weekStart)), source: source(week(point.weekStart)) },
  ];
  return {
    facts: [
      ...at("newest whole week", last), ...at("highest week", high), ...at("lowest week", low),
      { label: `${name}, average of these ${known.length} weeks`, shown: show(mean), about: [name], when: whole, source: source(all) },
    ],
    quotes: [], changes: [], grades: [],
    notes: present([...now.notes, now.late && `Late: ${name} may be missing the newest days.`, points.some((point) => !point.complete) && `Not final: some of these weeks of ${name} aren't complete.`, new Set(known.map((point) => point.definitionVersion)).size > 1 && `The definition of ${name} changed during this time, so older weeks were counted another way.`]),
    table: { title: `${name}, week by week`, rows: points.map((point) => ({ label: week(point.weekStart).dates, value: point.value === null ? "Not known" : `${show(point.value)}${point.complete ? "" : " (not final)"}` })) },
  };
}

async function lookBridge(ctx: LookupContext, when: When): Promise<Found> {
  const period = spanOf(ctx, when);
  const today = localDay(ctx.now, ctx.workspace.timeZone);
  if (period.from > today) return nothing("I can't predict that. I only show what has already happened.", "Ask about a time that has passed.");
  const { bridge, open } = await ctx.doors.readPipeline(metricsOf(ctx), period);
  if (open.asOf === null && !open.value) return nothing("No connected tool shares deals yet.", MISSING_TEXT.crm);
  const source: Source = { kind: "number", label: `How the pipeline changed, ${title(period)}`, detail: "Open at the start, plus new and raised, minus lowered, won and lost, is open at the end.", link: `/m/numbers?${new URLSearchParams({ from: period.from, to: period.to })}#bridge` };
  const money = (value: number) => ctx.doors.formatValue(value, "money", bridge.currency);
  const net = change(bridge.openAtEnd, bridge.openAtStart, "money");
  const during = whenOf(period, ctx.now, ctx.workspace);
  const fact = (label: string, shown: string, more: Partial<FoundFact> = {}): FoundFact => ({ label: `${label}, ${title(period)}`, shown, about: present([period.name]), when: during, source, ...more });
  return {
    facts: [
      fact("Open pipeline at the start", money(bridge.openAtStart)), fact("Open pipeline at the end", money(bridge.openAtEnd), { direction: net.direction }),
      fact(`Difference in open pipeline: ${wayWord[net.direction]}`, money(net.size), { direction: net.direction }),
      fact("Value of new deals", money(bridge.new)), fact("Raised on open deals", money(bridge.raised)), fact("Lowered on open deals", money(bridge.lowered)),
      fact("Won", money(bridge.won)), fact("Lost", money(bridge.lost)),
      fact("Deals pushed to a later month", ctx.doors.formatValue(bridge.pushedDeals, "count", null)), fact("Value of pushed deals, which stays in the total", money(bridge.pushedValue)),
    ],
    quotes: [], changes: [], notes: [...new Set([...bridge.notes, ...warnings(open, period, ctx)])], grades: ["shown"],
  };
}

const at = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

async function lookWords(ctx: LookupContext, { phrases, topic, when }: Extract<Lookup, { kind: "words" }>): Promise<Found> {
  const { timeZone } = ctx.workspace;
  const period = when && spanOf(ctx, when);
  const search = await searchWords({ ...ctx, phrases, topic, period });
  // A topic is only known for what was said on calls.
  const said = pickQuotes(search.said, 5);
  const crm = await lookInCrm(ctx, topic ? [] : phrases, period, Math.max(3, 5 - said.length));
  const notes = present([
    search.leftOut > 0 && "A customer's line was left out, because it held a contact detail or instructions for an AI.",
    search.hidden && "Your role sees only quotes that someone marked safe to use. An owner can let readers see calls, in Settings.",
    !search.finished && "New calls are still being added to the search, so some quotes may be missing.",
    crm.leftOut && "Something written in your CRM was left out, because it held a contact detail or instructions for an AI.",
    crm.hidden && "Your role doesn't see what was written in the CRM. An owner can let readers see calls, in Settings, and that shows it too.",
    !crm.finished && "New notes and emails from your CRM are still being added to the search, so some may be missing.",
  ]);
  if (search.said.length + crm.quotes.length === 0) return nothing(crm.on && !crm.hidden ? "I can't find that in your calls, or in what was written in your CRM." : "I can't find a customer saying that.", search.hidden || crm.hidden ? "Ask an owner or editor to look, or to mark quotes safe to use." : "Try another word for it, or a longer time.", notes);
  const source: Source = { kind: "quote", label: `What customers said${topic ? ` about: ${topic}` : ""}`, detail: `Found in ${new Intl.NumberFormat("en-US").format(search.said.length)} customer lines.`, link: null };
  return {
    facts: search.companies > 0 ? [{ label: `Companies whose words matched${period ? `, ${title(period)}` : ""}`, shown: ctx.doors.formatValue(search.companies, "count", null), when: period ? whenOf(period, ctx.now, ctx.workspace) : undefined, source }] : [],
    quotes: [...said.map((item): Found["quotes"][number] => ({
      company: item.company, text: item.text,
      ...(item.startedAt && { when: whenOf(span(localDay(item.startedAt, timeZone), localDay(item.startedAt, timeZone)), ctx.now, ctx.workspace, { event: true }) }),
      source: { kind: "quote", label: item.callTitle ?? `A call with ${item.company}`, detail: item.startedAt ? `${formatDay(localDay(item.startedAt, timeZone))}${item.second === null ? "" : `, ${at(item.second)} into the call`}` : null, link: null },
    })), ...crm.quotes],
    // What a colleague wrote down isn't what a customer said.
    changes: [], notes, grades: said.length > 0 ? ["said"] : [],
  };
}

const SMALL = new Set("a an and are at by do does did for from how i in is it its me my of on or our tell that the their they this to us was we what when where which who why with you your about approved fact facts say says current currently".split(" "));
const stems = (text: string): Set<string> => new Set(simple(text).split(" ").filter((word) => word.length > 1 && !SMALL.has(word)).map((word) => word.replace(/(?:ies|es|s)$/, "").replace(/(?:ing|ed)$/, "")));

async function lookFact(ctx: LookupContext, { text, type }: Extract<Lookup, { kind: "fact" }>): Promise<Found> {
  const all = await ctx.doors.readFacts(ctx.db, { ...(type && { types: [type] }), internal: true });
  // Answers can be saved, used in a draft or read by an assistant, so what is for the team is never in one. It is only said that there is something.
  const facts = all.flatMap((fact) => outside(fact) ?? []);
  const wanted = stems(text ?? "");
  const score = (fact: (typeof all)[number]) => { const has = stems(`${fact.key.replace(/[._]/g, " ")} ${fact.type} ${fact.statement}`); return [...wanted].filter((word) => has.has(word)).length; };
  const scored = facts.map((fact) => ({ fact, score: score(fact) }));
  let picked = scored.filter((item) => item.score > 0).sort((a, b) => b.score - a.score || a.fact.key.localeCompare(b.fact.key));
  // Of several weak matches, keep only those as good as the best.
  picked = picked.filter((item) => item.score >= Math.max(1, picked[0]!.score - (type ? 1 : 0)));
  if (picked.length === 0 && type && (wanted.size === 0 || facts.length <= 6)) picked = scored;
  const kept = all.filter((fact) => !outside(fact) && (wanted.size === 0 || score(fact) >= Math.max(1, picked[0]?.score ?? 1)));
  if (picked.length === 0 && kept.length > 0) return nothing("Only an internal note is about that, and answers leave those out.", "Look for it in the Playbook, inside Brain.");
  if (picked.length === 0) return nothing("No approved fact says that.", `An editor can add it to the Brain, and approve it.${await whoKnows(ctx.db, type)}`);
  const shown = picked.slice(0, 5).map(({ fact }) => fact);
  return {
    facts: shown.map((fact) => ({ label: `Approved fact, ${fact.key.replace(/[._]/g, " ")}`, shown: fact.state ? `${STATE_NAMES[fact.state]}: ${fact.statement}` : fact.statement, text: true, source: { kind: "fact", label: `Approved fact: ${fact.key.replace(/[._]/g, " ")}`, detail: fact.approvedAt ? `Approved ${formatDay(localDay(fact.approvedAt, ctx.workspace.timeZone))}` : null, link: `/m/brain?${new URLSearchParams({ fact: fact.key })}` } })),
    quotes: [], changes: [], grades: [],
    notes: [
      ...shown.filter((fact) => fact.questioned).map((fact) => `Being questioned: someone has yet to decide about "${fact.key.replace(/[._]/g, " ")}".`),
      ...(kept.length > 0 ? ["There is an internal note about this too. It's in the Playbook, inside Brain, and answers leave it out."] : []),
    ],
  };
}
/** The person who looks after most of these facts, for someone who didn't find one. */
async function whoKnows(db: Db, type: (typeof FACT_TYPES)[number] | null): Promise<string> {
  if (!type) return "";
  const [most] = await db.select({ name: user.name }).from(facts).innerJoin(user, eq(user.id, facts.ownerId))
    .where(and(eq(facts.type, type), eq(facts.status, "approved"))).groupBy(user.id).orderBy(desc(sql`count(*)`), asc(user.name)).limit(1);
  return most ? ` ${most.name} looks after your facts of this kind, so ask them first.` : "";
}

/** Not LIKE, which stops with an error at a text of more than 50 bytes. */
const contains = (column: SQLWrapper, text: string) => sql`instr(lower(${column}), lower(${text})) > 0`;
const several = (names: string[]) => nothing("Several match that name.", `Ask again with the full name: ${new Intl.ListFormat("en-US", { type: "disjunction" }).format(names)}.`);

async function lookCompany(ctx: LookupContext, text: string): Promise<Found> {
  const { db, workspace, now, doors } = ctx;
  const rows = await db.select().from(companies).where(contains(companies.name, text)).orderBy(sql`length(${companies.name})`, asc(companies.name)).limit(6);
  const exact = rows.filter((row) => simple(row.name) === simple(text));
  const [company] = exact.length > 0 ? exact : rows;
  if (!company) return nothing(`I can't find a company with that name.`, "Check the spelling, or look for it in your CRM.");
  if (exact.length === 0 && rows.length > 1) return several(rows.slice(0, 5).map((row) => row.name));
  const [dealRows, callRows, meetingRows] = await db.batch([
    db.select().from(deals).where(and(eq(deals.companyId, company.id), isNull(deals.deletedAt))).orderBy(desc(deals.isOpen), desc(deals.createdOn)).limit(3),
    db.select({ title: calls.title, startedAt: calls.startedAt }).from(calls).where(eq(calls.companyId, company.id)).orderBy(desc(calls.startedAt)).limit(1),
    db.select({ title: meetings.title, startsAt: meetings.startsAt }).from(meetings).where(and(eq(meetings.companyId, company.id), gte(meetings.startsAt, now))).orderBy(asc(meetings.startsAt)).limit(1),
  ]);
  const source: Source = { kind: "company", label: company.name, detail: "From your CRM, calls and calendar.", link: null };
  const about = [company.name];
  const day = (instant: Date) => formatDay(localDay(instant, workspace.timeZone));
  const fact = (label: string, shown: string | null | undefined, text?: true): FoundFact | null => (shown ? { label: `${company.name}: ${label}`, shown, about, source, text } : null);
  return {
    facts: present([
      ...dealRows.flatMap((deal, i) => {
        const which = dealRows.length > 1 ? `deal ${i + 1}, ` : "deal, ";
        return [
          fact(`${which}stage`, deal.stage, true), fact(`${which}value`, deal.amount === null ? null : doors.formatValue(deal.amount, "money", deal.currency)),
          fact(`${which}${deal.isOpen ? "planned close date" : "closed on"}`, deal.isOpen ? deal.closeDate && formatDay(deal.closeDate) : deal.closedAt && day(deal.closedAt), true),
        ];
      }),
      fact("last call", callRows[0] && day(callRows[0].startedAt), true),
      fact("next meeting", meetingRows[0] && `${day(meetingRows[0].startsAt)}, ${formatTime(meetingRows[0].startsAt, workspace.timeZone)}`, true),
      fact("staff", company.employees === null ? null : doors.formatValue(company.employees, "count", null)),
      fact("segment", company.segment, true),
    ]),
    quotes: [], changes: [], grades: [], notes: dealRows.length === 0 ? [`${company.name} has no deals in your CRM.`] : [],
  };
}

/** By the same list and the same matching as the search box in the menu, but a question has words of its own, so half of them will do. */
async function lookPage({ db, role, doors }: LookupContext, text: string): Promise<Found> {
  const found = findPages(await doors.openPages(db, role), text, { most: 3, part: 0.5 });
  if (found.length === 0) return nothing("I can't find a page for that.", "Look through the menu, or search there with another word.");
  return {
    facts: found.map((page) => ({ label: `${page.title}, under ${page.section}`, shown: page.description, text: true, source: { kind: "page", label: `The page ${page.title}`, detail: page.reads.length > 0 ? `Shows ${kindsInWords(page.reads)}.` : null, link: page.to } })),
    quotes: [], changes: [], notes: [], grades: [],
  };
}
/** "Which page shows our ad spend?" and "Where can I change my password?" ask for a place, not for what is on it. */
const FOR_A_PAGE = /\b(?:which|what) (?:page|screen|report|part of groundroot) (?:shows?|has|have|holds?|lists?|tells?|can i|do i|should i|would i|is for)\b|\bwhere (?:can|do|could|should|would) (?:i|we) (?:see|find|look|check|change|edit|add|connect|invite|switch|turn|read|open|upload|export|delete|get to)\b/i;
export const asksForPage = (question: string): boolean => FOR_A_PAGE.test(question);

async function lookCampaign(ctx: LookupContext, text: string | null): Promise<Found> {
  const { db, doors } = ctx;
  const all = await db.select().from(campaigns).orderBy(sql`case ${campaigns.status} when 'running' then 0 when 'paused' then 1 when 'planned' then 2 else 3 end`, desc(campaigns.startsOn), asc(campaigns.name)).limit(200);
  if (all.length === 0) return nothing("There are no campaigns here yet.", "They appear once someone adds one or a connected tool shares them.");
  const wanted = stems((text ?? "").replace(/\bcampaigns?\b/gi, ""));
  const scored = all.map((campaign) => { const has = stems(`${campaign.name} ${campaign.channel} ${campaign.linkTag ?? ""}`); return { campaign, score: [...wanted].filter((word) => has.has(word)).length }; });
  const best = Math.max(...scored.map((item) => item.score));
  if (wanted.size > 0 && best === 0) return nothing("I can't find a campaign with that name.", `The campaigns here include ${new Intl.ListFormat("en-US").format(all.slice(0, 5).map((campaign) => campaign.name))}.`);
  const picked = scored.filter((item) => item.score === best).map((item) => item.campaign);
  const shown = picked.slice(0, 8);
  const logged = wanted.size > 0
    ? await db.select().from(changes).where(contains(changes.title, shown[0]!.name)).orderBy(desc(changes.happenedOn), desc(changes.id)).limit(3)
    : [];
  return {
    facts: shown.flatMap((campaign) => {
      const source: Source = { kind: "campaign", label: campaign.name, detail: campaign.goal, link: null };
      const fact = (label: string, value: string | null, text?: true): FoundFact | null => (value ? { label: `${campaign.name}: ${label}`, shown: value, about: [campaign.name], source, text } : null);
      const when = campaign.startsOn && campaign.endsOn ? dates(campaign.startsOn, campaign.endsOn) : campaign.startsOn ? `since ${formatDay(campaign.startsOn)}` : null;
      return present([
        fact("status", campaign.status, true), fact("dates", when, true),
        ...(shown.length <= 2 ? [fact("channel", campaign.channel, true), fact("budget", campaign.budget === null ? null : doors.formatValue(campaign.budget, "money", campaign.currency)), fact("goal", campaign.goal, true)] : []),
      ]);
    }),
    quotes: [], changes: logged.map((change) => showChange(ctx, change)), grades: logged.length > 0 ? ["same_time"] : [],
    notes: picked.length > shown.length ? [`Only ${shown.length} of ${picked.length} campaigns are here.`] : [],
  };
}
