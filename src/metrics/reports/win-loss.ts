// The Win and loss report: which deals were won and lost, and what they had in
// common. It covers half a year, because few companies end enough deals in a
// month to say anything. Two things that happen together don't have to have
// anything to do with each other, so it never says that one made the other.
import { inArray, sql } from "drizzle-orm";
import { formatDay, localDay } from "../../core/dates.ts";
import { AppError } from "../../core/errors.ts";
import { quotes as quoteTable } from "../../db/schema.ts";
import { TOPICS } from "../../voices/topics.ts";
import { formatValue } from "../format.ts";
import { spanOf } from "../periods.ts";
import { numbered, page, ROWS_AT_ONCE } from "../rows.ts";
import { readRivals, rivalsIn, saidOnDeals, type SaidQuote } from "../said-on-deals.ts";
import { coverage, isLate, pickSources, type Picked } from "../sources.ts";
import type { MetricsContext, Period, RowPage } from "../types.ts";
import { chanceOfDifference, middle } from "../usual.ts";
import { windows, type Opens, type Report, type ReportNumber, type ReportRow, type ReportTable } from "./shape.ts";
import { wordsOf } from "./words.ts";

export const WIN_LOSS_WEEKS = 26;
/** With fewer deals than this, one more or less changes the rate too much to show it. */
export const LEAST_DEALS = 10;
/** A group stands out from all others by this much at least, and luck alone would do that less than once in twenty times. */
const LEAST_APART = 0.1, LUCK = 0.05;
/** A reason that was used this often is one of a list. One used less can be a sentence about a person, so it isn't kept in the copy. */
const LEAST_REASON = 3, LONGEST_REASON = 60;
const MOST_GROUPS = 12;
const MOST_DEALS = 20_000;
const SIZES: [label: string, most: number][] = [["Under 50 people", 49], ["50 to 99 people", 99], ["100 to 249 people", 249], ["250 to 999 people", 999], ["1,000 people or more", Infinity]];
const DAY = 86_400_000;

export const WIN_LOSS_SHOWS = ["wl_win_rate", "wl_won", "wl_lost", "wl_deals", "wl_size", "wl_quotes"] as const;
export type WinLossShow = (typeof WIN_LOSS_SHOWS)[number];
type By = "reason" | "industry" | "size" | "source" | "competitor" | "topic";

type Row = { id: string; companyId: string | null; won: number; amount: number | null; currency: string; createdOn: number; closedAt: number; source: string | null; reason: string | null; industry: string | null; employees: number | null };
type Deal = Omit<Row, "won"> & { won: boolean; days: number; /** Every group it is in, by what it is split by. "" is for what the CRM doesn't say. */ in: Record<By, string[]> };
type Read = { deals: Deal[]; quotes: SaidQuote[]; /** The CRM's own spelling of each group. */ labels: Map<string, string>; otherCurrency: number; cut: boolean; rivals: number; heard: Set<string> };

const plain = (text: string | null) => (text ?? "").trim().replace(/\s+/g, " ");
const keyOf = (by: By, name: string) => `${by}:${name.toLowerCase()}`;
/** Two answers for deals nobody put a competitor in. */
const NONE_NAMED = "none of them";

async function read(ctx: MetricsContext, source: Picked, period: Period): Promise<Read> {
  const { db, workspace: { timeZone, currency } } = ctx;
  const span = spanOf(period, timeZone);
  const ended = sql`d.source_id = ${source.id} and d.is_open = 0 and d.deleted_at is null and d.closed_at >= ${span.from} and d.closed_at < ${span.to}`;
  const rivals = await readRivals(db, source.route === "sample");
  const [rows, said] = await Promise.all([
    db.all<Row>(sql`select d.id, d.company_id as companyId, d.is_won as won, d.amount, d.currency, d.created_on as createdOn, d.closed_at as closedAt, d.source, d.close_reason as reason, c.segment as industry, c.employees
      from deals d left join companies c on c.id = d.company_id where ${ended} order by d.closed_at desc, d.id limit ${MOST_DEALS + 1}`),
    saidOnDeals(db, sql`select d.id, d.company_id, d.created_on, d.closed_at as until from deals d where ${ended} and d.currency = ${currency}`, rivals),
  ]);
  const named = new Map<string, Set<string>>(), topics = new Map<string, Set<string>>();
  const add = (to: Map<string, Set<string>>, deal: string, what: string) => to.set(deal, (to.get(deal) ?? new Set()).add(what));
  for (const mention of said.mentions) for (const rival of mention.rivals) add(named, mention.deal, rival.name);
  for (const quote of said.quotes) add(topics, quote.deal, quote.topic);
  const spelled = new Map<string, Map<string, number>>();
  /** "Price" and "price" are one group, under the spelling that is used most. */
  const group = (by: By, name: string): string => { const key = keyOf(by, name), all = spelled.get(key) ?? new Map<string, number>(); spelled.set(key, all.set(name, (all.get(name) ?? 0) + 1)); return key; };
  const mine = rows.slice(0, MOST_DEALS).filter((row) => row.currency === currency);
  const deals = mine.map((row): Deal => {
    const reason = plain(row.reason);
    const against = [...new Set([...named.get(row.id) ?? [], ...rivalsIn(reason, rivals).map((one) => one.name)])];
    const heard = said.heard.has(row.id) || against.length > 0;
    return {
      ...row, won: row.won === 1, days: Math.max(0, Math.round((row.closedAt - row.createdOn) / DAY)),
      in: {
        reason: [group("reason", reason)], industry: [group("industry", plain(row.industry))], source: [group("source", plain(row.source))],
        size: [group("size", row.employees === null ? "" : SIZES.find(([, most]) => row.employees! <= most)![0])],
        // Silence says nothing about competitors, so a deal without a call is in neither.
        competitor: !heard || rivals.length === 0 ? [] : against.length > 0 ? against.map((name) => group("competitor", name)) : [group("competitor", NONE_NAMED)],
        topic: [...topics.get(row.id) ?? []].map((topic) => group("topic", topic)),
      },
    };
  });
  const labels = new Map([...spelled].map(([key, all]) => [key, [...all].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]![0]]));
  return { deals, quotes: said.quotes, labels, otherCurrency: rows.length - mine.length - (rows.length > MOST_DEALS ? 1 : 0), cut: rows.length > MOST_DEALS, rivals: rivals.length, heard: said.heard };
}

/** The reasons that are used often enough to be one of a list, and short enough. */
function listedReasons(deals: readonly Deal[], labels: Read["labels"]): Set<string> {
  const times = new Map<string, number>();
  for (const deal of deals) times.set(deal.in.reason[0]!, (times.get(deal.in.reason[0]!) ?? 0) + 1);
  return new Set([...times].filter(([key, many]) => key !== keyOf("reason", "") && many >= LEAST_REASON && labels.get(key)!.length <= LONGEST_REASON).map(([key]) => key));
}

/** The most lost deals first. */
function rankedReasons(deals: readonly Deal[], listed: ReadonlySet<string>, labels: Read["labels"]): { key: string; label: string; some: Deal[] }[] {
  const lostIn = (some: readonly Deal[]) => some.filter((one) => !one.won).length;
  return [...listed].map((key) => ({ key, label: labels.get(key)!, some: deals.filter((one) => one.in.reason[0] === key) }))
    .sort((a, b) => lostIn(b.some) - lostIn(a.some) || b.some.length - a.some.length || (a.label < b.label ? -1 : 1));
}

const rate = (deals: readonly Deal[]) => deals.filter((one) => one.won).length / deals.length;
const middleOf = (values: readonly (number | null)[]) => { const known = values.filter((one) => one !== null); return known.length > 0 ? Math.round(middle(known)) : null; };
type Verdict = { row: ReportRow; apart: number; say: string };

/** What to do with a group that stands out. Written here once, so the same numbers always give the same advice. */
const ADVICE: Record<Exclude<By, "reason">, { more: (name: string) => string; less: (name: string) => string }> = {
  industry: { more: (name) => `Do more: ${name}`, less: (name) => `Stop, or change how you sell: ${name}` },
  size: { more: (name) => `Do more: ${name.toLowerCase()}`, less: (name) => `Stop, or change how you sell: ${name.toLowerCase()}` },
  source: { more: (name) => `Do more: deals from ${name}`, less: (name) => `Stop, or change it: deals from ${name}` },
  competitor: { more: (name) => `Keep doing what you do against ${name}`, less: (name) => `Stop going in unprepared against ${name}` },
  topic: { more: (name) => `Do more: talk about "${name}"`, less: (name) => `Stop leaving it open: find a better answer on "${name}"` },
};

/** A group stands out only by this rule: enough deals in it and outside it, far enough apart, and hardly by luck. */
export function verdictOn(won: number, of: number, wonRest: number, ofRest: number): "more" | "less" | null {
  if (of < LEAST_DEALS || ofRest < LEAST_DEALS) return null;
  const apart = won / of - wonRest / ofRest;
  return Math.abs(apart) < LEAST_APART || chanceOfDifference(won, of, wonRest, ofRest) >= LUCK ? null : apart > 0 ? "more" : "less";
}

export async function winLoss(ctx: MetricsContext): Promise<Report> {
  const { period, before } = windows(ctx, WIN_LOSS_WEEKS);
  const { db, workspace: { currency, timeZone } } = ctx;
  const [{ sources, without }, words] = await Promise.all([pickSources(ctx, ["deals"]), wordsOf(ctx, ["wl_win_rate", "wl_won", "wl_lost", "wl_size"])]);
  const source = sources.deals, cover = coverage(ctx, "deals", source, period, spanOf(period, timeZone), without.deals);
  const then = spanOf(before, timeZone);
  const [found, past] = source && cover.known ? await Promise.all([
    read(ctx, source, period),
    db.get<{ first: number | null; won: number; lost: number }>(sql`select (select min(created_on) from deals where source_id = ${source.id}) as first, count(*) filter (where is_won = 1) as won, count(*) filter (where is_won = 0) as lost
      from deals where source_id = ${source.id} and is_open = 0 and deleted_at is null and currency = ${currency} and closed_at >= ${then.from} and closed_at < ${then.to}`),
  ]) : [null, null];
  const deals = found?.deals ?? [], won = deals.filter((one) => one.won).length, lost = deals.length - won;
  const asOf = source?.lastOkAt ? new Date(source.lastOkAt).toISOString() : null;
  // Half of the time before would look like a drop or a rise that wasn't there.
  const known = past?.first != null && past.first <= then.from ? past : null;
  const nothing = !found ? cover.notes[0] ?? "No deals are here yet." : `No deal was won or lost in the ${WIN_LOSS_WEEKS} weeks up to ${formatDay(period.to)}.`;
  const size = middleOf(deals.map((one) => one.amount));
  const number = (i: number, value: number | null, earlier: number | null, say: string): ReportNumber => ({
    id: words[i]!.id, title: words[i]!.title, unit: words[i]!.unit, currency: words[i]!.unit === "money" ? currency : null, value: deals.length === 0 ? null : value, before: earlier, state: "unknown", say: deals.length === 0 ? nothing : say,
    late: !!source && isLate(source, ctx.now), complete: cover.complete, sample: false, notes: deals.length === 0 ? [nothing] : [], opens: { show: words[i]!.id, part: null, ...period },
  });
  const worth = (some: readonly Deal[]) => `Together worth ${formatValue(some.reduce((sum, one) => sum + (one.amount ?? 0), 0), "money", currency)}.`;
  const pastEnded = known ? known.won + known.lost : 0;
  const numbers = [
    number(0, deals.length > 0 ? won / deals.length : null, known && pastEnded > 0 ? known.won / pastEnded : null, `Of ${count(deals.length, "deal")} won or lost.`),
    number(1, won, known?.won ?? null, worth(deals.filter((one) => one.won))), number(2, lost, known?.lost ?? null, worth(deals.filter((one) => !one.won))),
    number(3, size, null, `${formatValue(deals.filter((one) => one.amount !== null).length, "count", null)} of ${count(deals.length, "deal")} ${deals.length === 1 ? "has" : "have"} an amount.`),
  ];
  const base = { report: "win-loss" as const, period, before, currency, numbers, trend: null, standouts: { state: "nothing" as const, say: "", found: [], held: [] }, asOf };
  if (!found || deals.length === 0) return { ...base, main: nothing, tables: [], notes: cover.notes };

  const tool = source!.label, verdicts: Verdict[] = [];
  const opens = (show: WinLossShow, part: string): Opens => ({ show, part, ...period });
  const quotesOn = (some: readonly Deal[], topic?: string) => { const ids = new Set(some.map((one) => one.id)); return new Set(found.quotes.filter((one) => ids.has(one.deal) && (topic === undefined || one.topic === topic)).map((one) => one.id)).size; };
  const quotesCell = (many: number, part: string) => (many > 0 ? opens("wl_quotes", part) : null);

  /** One row for each group: always its number of deals, and the rest only if there are enough of them. */
  const split = (by: Exclude<By, "reason" | "topic">, among: readonly Deal[], empty: string): ReportRow[] => {
    const keys = [...new Set(among.flatMap((one) => one.in[by]))], unnamed = keyOf(by, ""), none = keyOf("competitor", NONE_NAMED);
    const groups = keys.map((key) => ({ key, label: key === unnamed ? empty : key === none ? "No competitor named" : found.labels.get(key)!, some: among.filter((one) => one.in[by].includes(key)) }));
    const last = (key: string) => (key === unnamed || key === none ? 1 : 0);
    const place = (label: string) => SIZES.findIndex(([name]) => name === label);
    groups.sort((a, b) => last(a.key) - last(b.key) || (by === "size" ? place(a.label) - place(b.label) : b.some.length - a.some.length || (a.label < b.label ? -1 : 1)));
    const rows = groups.slice(0, MOST_GROUPS).map(({ key, label, some }): ReportRow => {
      const enough = some.length >= LEAST_DEALS, quotes = quotesOn(some);
      if (!last(key)) judge(by, key, label, some, among);
      return {
        label, ...(!enough && { note: "Too few deals for a rate" }),
        values: [some.length, enough ? rate(some) : null, enough ? middleOf(some.map((one) => one.amount)) : null, enough ? middleOf(some.map((one) => one.days)) : null, quotes],
        opens: [opens("wl_deals", key), enough ? opens("wl_win_rate", key) : null, null, null, quotesCell(quotes, key)],
      };
    });
    const rest = groups.slice(MOST_GROUPS);
    return rest.length === 0 ? rows : [...rows, { label: `${formatValue(rest.length, "count", null)} smaller groups`, values: [new Set(rest.flatMap((one) => one.some)).size, null, null, null, null], opens: [null, null, null, null, null] }];
  };
  const judge = (by: Exclude<By, "reason">, key: string, label: string, some: readonly Deal[], among: readonly Deal[]) => {
    const inside = new Set(some), rest = among.filter((one) => !inside.has(one));
    const [a, b] = [some, rest].map((all) => all.filter((one) => one.won).length) as [number, number];
    const verdict = verdictOn(a, some.length, b, rest.length);
    if (!verdict) return;
    const often = verdict === "more" ? "winning more often" : "winning less often";
    verdicts.push({
      apart: Math.abs(a / some.length - b / rest.length), say: `${ADVICE[by][verdict](label)}.`,
      row: { label: ADVICE[by][verdict](label), note: `It went together with ${often}.`, values: [a / some.length, b / rest.length, some.length], opens: [opens("wl_win_rate", key), null, opens("wl_deals", key)] },
    });
  };
  const columns: ReportTable["columns"] = [{ title: "Deals", unit: "count" }, { title: "Win rate", unit: "rate" }, { title: "Middle deal size", unit: "money" }, { title: "Middle time to close", unit: "days" }, { title: "Quotes", unit: "count" }];
  const table = (id: string, title: string, rowTitle: string, note: string | null, rows: ReportRow[]): ReportTable => ({ id, title, note, rowTitle, bars: true, columns, rows });

  const heard = deals.filter((one) => found.heard.has(one.id) || one.in.competitor.length > 0), listed = listedReasons(deals, found.labels);
  const noReason = deals.every((one) => one.in.reason[0] === keyOf("reason", ""));
  const tables: ReportTable[] = [
    {
      id: "reasons", title: "Why, as your CRM says", rowTitle: "Reason", bars: true, columns: [{ title: "Lost deals", unit: "count" }, { title: "Won deals", unit: "count" }, { title: "Middle deal size", unit: "money" }, { title: "Quotes", unit: "count" }],
      note: noReason ? `${tool} hasn't brought a reason for any of these deals. An owner can pick the field that holds it under Connections, in the settings of ${tool}.`
        : `Picked or typed by your team in ${tool}. A reason that was used less than ${LEAST_REASON} times is in one row with the others, because it can be a sentence about a person.`,
      rows: noReason ? [] : reasonRows(),
    },
    table("industries", "By industry", "Industry", null, split("industry", deals, "No industry in your CRM")),
    table("sizes", "By company size", "People", null, split("size", deals, "No size in your CRM")),
    table("sources", "By source", "Source", "Where the deals came from, as your CRM says.", split("source", deals, "No source in your CRM")),
    table("competitors", "By competitor", "Competitor", found.rivals === 0 ? "No competitor is approved in the Brain yet. Add one there, and the deals that named it show up here." : heard.length === 0 ? "No call with one of these deals could be read, and no reason names a competitor."
      : `The ${count(heard.length, "deal")} with a call we could read or a competitor in the reason. A competitor counts once a customer named it before the deal ended. A deal can name two.`, found.rivals === 0 ? [] : split("competitor", heard, "")),
    {
      id: "topics", title: "What came up on calls", rowTitle: "Topic", bars: true, columns: [{ title: "Lost deals", unit: "count" }, { title: "Won deals", unit: "count" }, { title: "Win rate", unit: "rate" }, { title: "Quotes", unit: "count" }],
      note: found.heard.size === 0 ? "No call with one of these deals could be read." : `How many deals had each topic on a call before they ended, among the ${count(found.heard.size, "deal")} with a call we could read.`,
      rows: topicRows(),
    },
  ];

  function reasonRows(): ReportRow[] {
    const row = (label: string, part: string, some: readonly Deal[]): ReportRow => {
      const wins = some.filter((one) => one.won).length, quotes = quotesOn(some);
      return { label, values: [some.length - wins, wins, middleOf(some.map((one) => one.amount)), quotes], opens: [some.length > wins ? opens("wl_lost", part) : null, wins > 0 ? opens("wl_won", part) : null, null, quotesCell(quotes, part)] };
    };
    const groups = rankedReasons(deals, listed, found!.labels);
    const unnamed = deals.filter((one) => one.in.reason[0] === keyOf("reason", "")), rare = deals.filter((one) => !listed.has(one.in.reason[0]!) && one.in.reason[0] !== keyOf("reason", ""));
    return [...groups.slice(0, MOST_GROUPS).map(({ key, label, some }) => row(label, key, some)), ...groups.length > MOST_GROUPS ? [row("Other listed reasons", MORE_REASONS, groups.slice(MOST_GROUPS).flatMap((one) => one.some))] : [],
      ...rare.length > 0 ? [row("Rarer reasons", RARE, rare)] : [], ...unnamed.length > 0 ? [row("No reason given", keyOf("reason", ""), unnamed)] : []];
  }
  function topicRows(): ReportRow[] {
    const among = deals.filter((one) => found!.heard.has(one.id));
    return TOPICS.map((topic) => ({ topic, key: keyOf("topic", topic), some: among.filter((one) => one.in.topic.includes(keyOf("topic", topic))) })).filter((one) => one.some.length > 0)
      .map((one) => ({ ...one, wins: one.some.filter((deal) => deal.won).length })).sort((a, b) => b.some.length - b.wins - (a.some.length - a.wins) || (a.topic < b.topic ? -1 : 1))
      .map(({ topic, key, some, wins }): ReportRow => {
        const enough = some.length >= LEAST_DEALS, quotes = quotesOn(some, topic);
        judge("topic", key, topic, some, among);
        return { label: topic[0]!.toUpperCase() + topic.slice(1), ...(!enough && { note: "Too few deals for a rate" }), values: [some.length - wins, wins, enough ? wins / some.length : null, quotes], opens: [some.length > wins ? opens("wl_lost", key) : null, wins > 0 ? opens("wl_won", key) : null, enough ? opens("wl_win_rate", key) : null, quotesCell(quotes, key)] };
      });
  }
  verdicts.sort((a, b) => b.apart - a.apart || (a.row.label < b.row.label ? -1 : 1));
  const rule = `A group is named here if it has at least ${LEAST_DEALS} deals, its win rate is at least ${LEAST_APART * 100} points away from all other deals, and luck alone would do that less than once in twenty times.`;
  tables.unshift({
    id: "verdicts", title: "Where to do more, and where to stop", rowTitle: "What to do", bars: false, columns: [{ title: "Win rate", unit: "rate" }, { title: "All other deals", unit: "rate" }, { title: "Deals", unit: "count" }],
    note: verdicts.length > 0 ? `${rule} It shows what went together, not why. Read the deals before you act on it.` : `Nothing stands out. ${rule}`, rows: verdicts.map((one) => one.row),
  });
  return {
    ...base, tables,
    main: `${formatValue(won, "count", null)} of ${count(deals.length, "deal")} that ended in the ${WIN_LOSS_WEEKS} weeks up to ${formatDay(period.to)} ${won === 1 ? "was" : "were"} won, which is ${formatValue(won / deals.length, "rate", null)}. ${verdicts[0]?.say ?? "No group of deals did clearly better or worse than the others."}`,
    notes: [
      ...cover.notes, "A deal counts on the day it was won or lost, as your CRM says now. Middle means that half of the deals have more, and half have less.",
      ...(found.otherCurrency > 0 ? [`${count(found.otherCurrency, "deal")} in another currency ${found.otherCurrency === 1 ? "is" : "are"} left out, because amounts in different currencies can't be put side by side.`] : []),
      ...(found.cut ? [`Only the newest ${formatValue(MOST_DEALS, "count", null)} deals are counted here.`] : []),
    ],
  };
}
const RARE = "rare:", MORE_REASONS = "more:";
const count = (many: number, one: string) => `${formatValue(many, "count", null)} ${many === 1 ? one : `${one}s`}`;

/**
 * The deals or quotes behind a number, newest first. They are counted again in the same way, so they always fit it.
 * Without `sees`, what customers said stays out unless it was cleared, and so do reasons in a colleague's own words.
 */
export async function winLossRows(ctx: MetricsContext, show: WinLossShow, period: Period, { part, after, sees }: { part?: string | undefined; after?: string | undefined; sees: boolean }): Promise<RowPage> {
  const source = (await pickSources(ctx, ["deals"])).sources.deals, cursor = numbered(after);
  if (!source) return { rows: [], total: 0, next: null };
  const { deals, quotes, labels } = await read(ctx, source, period);
  const listed = listedReasons(deals, labels), zone = ctx.workspace.timeZone, { currency } = ctx.workspace;
  const others = new Set(rankedReasons(deals, listed, labels).slice(MOST_GROUPS).map((one) => one.key));
  const isIn = (deal: Deal): boolean => {
    if (part === undefined) return true;
    if (part === RARE) return !listed.has(deal.in.reason[0]!) && deal.in.reason[0] !== keyOf("reason", "");
    if (part === MORE_REASONS) return others.has(deal.in.reason[0]!);
    return Object.values(deal.in).some((keys) => keys.includes(part));
  };
  if (part !== undefined && part !== RARE && part !== MORE_REASONS && !/^(?:reason|industry|size|source|competitor|topic):/.test(part)) throw new AppError("bad_input");
  const some = deals.filter((one) => isIn(one) && (show === "wl_won" ? one.won : show === "wl_lost" ? !one.won : show === "wl_size" ? one.amount !== null : true));
  const slice = <T extends { id: string; at: number }>(all: T[]) => {
    const sorted = all.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
    return sorted.filter((one) => !cursor || one.at < cursor.value || (one.at === cursor.value && one.id > cursor.id)).slice(0, ROWS_AT_ONCE + 1).map((one) => ({ ...one, total: sorted.length }));
  };
  const day = (at: number) => localDay(new Date(at), zone);

  if (show === "wl_quotes") {
    const ids = new Set(some.map((one) => one.id)), topic = part?.startsWith("topic:") ? part.slice("topic:".length) : null;
    const chosen = slice([...new Map(quotes.filter((one) => ids.has(one.deal) && (topic === null || one.topic === topic)).map((one) => [one.id, one])).values()]);
    const texts = new Map((await ctx.db.select({ id: quoteTable.id, text: quoteTable.text, cleared: quoteTable.approvedForUse, company: sql<string | null>`(select name from companies where companies.id = ${quoteTable.companyId})` }).from(quoteTable)
      .where(inArray(quoteTable.id, sql`(select value from json_each(${JSON.stringify(chosen.map((one) => one.id))}))`))).map((one) => [one.id, one]));
    return page(chosen, (row) => row.at, (row) => {
      const one = texts.get(row.id), told = sees || one?.cleared;
      return { id: row.id, kind: "quote", title: told ? `“${one?.text ?? ""}”` : "You can read this once an owner or editor clears it for use.", detail: [one?.company, row.topic].filter(Boolean).join(" · "), on: day(row.at), value: 1 };
    });
  }
  const chosen = slice(some.map((one) => ({ ...one, at: one.closedAt })));
  const names = new Map((await ctx.db.all<{ id: string; name: string; company: string | null }>(sql`select d.id, d.name, c.name as company from deals d left join companies c on c.id = d.company_id where d.id in (select value from json_each(${JSON.stringify(chosen.map((one) => one.id))}))`)).map((one) => [one.id, one]));
  return page(chosen, (row) => row.at, (row) => {
    const reason = plain(row.reason), named = names.get(row.id);
    return {
      id: row.id, kind: "deal", title: named?.name ?? "", on: day(row.at), value: show === "wl_size" ? row.amount! : 1,
      detail: [named?.company, row.won ? "Won" : "Lost", show !== "wl_size" && row.amount !== null ? formatValue(row.amount, "money", currency) : null, `${count(row.days, "day")} to close`, reason && (sees || listed.has(row.in.reason[0]!)) ? reason : null].filter(Boolean).join(" · "),
    };
  });
}
