// The Revenue report: what customers pay again and again, how that moved over
// the last whole month, and whether what sales won was billed. Everything is
// told for one currency at a time. A copy of it holds only totals. Which
// customer stands behind one is read when someone looks.
import { formatDay, localDay } from "../../core/dates.ts";
import { AppError } from "../../core/errors.ts";
import { formatValue } from "../format.ts";
import { spanOf } from "../periods.ts";
import { billedRows, CLOSE_ENOUGH, daysOf, GAPS, gapRows, monthIn, monthOf, nextMonth, revenueMonths, revenueRows, wonAndBilled, type Gap, type RevenueMonth, type RevenuePart } from "../revenue.ts";
import { numbered, page, ROWS_AT_ONCE } from "../rows.ts";
import { coverage, halfSample, isLate, pickSources, type Picked } from "../sources.ts";
import type { MetricsContext, Period, RowPage } from "../types.ts";
import { HALF, type Opens, type Report, type ReportNumber, type ReportTable } from "./shape.ts";
import { wordsOf } from "./words.ts";

/** How many whole months the tables go back. */
export const REVENUE_MONTHS_SHOWN = 12;
/** More currencies than this would bury the page. The rest are named under it. */
const MOST_CURRENCIES = 4;
const MOVES = ["rev_recurring", "rev_new", "rev_grown", "rev_shrunk", "rev_lost"] as const;
export const REVENUE_SHOWS = [...MOVES, "rev_billed", "rev_paid", "rev_gap"] as const;
export type RevenueShow = (typeof REVENUE_SHOWS)[number];
const PART: Record<Exclude<(typeof MOVES)[number], "rev_recurring">, RevenuePart> = { rev_new: "new", rev_grown: "grown", rev_shrunk: "shrunk", rev_lost: "lost" };

const NAMES = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
export const monthName = (month: string): string => NAMES.format(new Date(`${month}-01T00:00:00Z`));
const customers = (count: number) => `${formatValue(count, "count", null)} ${count === 1 ? "customer" : "customers"}`;
const zero = (month: string, currency: string): RevenueMonth => ({ month, currency, start: 0, end: 0, new: 0, grown: 0, shrunk: 0, lost: 0, billed: 0, paid: 0, customers: { new: 0, grown: 0, shrunk: 0, lost: 0, end: 0 } });

/** The last month that was over when the tool was last read. An old file is shown as of its own time. */
function lastMonth({ now, workspace: { timeZone } }: MetricsContext, source: Picked | undefined): string {
  return nextMonth(monthOf(localDay(new Date(Math.min(now.getTime(), source?.lastOkAt ?? now.getTime())), timeZone)), -1);
}

/** What the table says about each kind, and the question that a gap opens. */
const SAYS: Record<Gap, { label: string; note: string }> = {
  nothing: { label: "Won, and nothing billed", note: "Was the invoice forgotten, or is it in another tool?" },
  other_currency: { label: "Won, and billed in another currency", note: "Which of the two currencies is right? The amounts aren't compared." },
  less: { label: "Billed less than was won", note: "Does the deal cover more than a year, or is an invoice missing?" },
  more: { label: "Billed more than was won", note: "Did the customer buy more, and the CRM doesn't know?" },
  no_deal: { label: "Billed, and no deal was won", note: "Is the deal missing in the CRM, or still open?" },
  no_company: { label: "Billed, and the company isn't known", note: "Which company is it? The customer's email in the billing tool doesn't say." },
  agree: { label: "Billed what was won", note: `The two are at most ${CLOSE_ENOUGH * 100}% apart.` },
  running: { label: "Too early to say", note: "The first year isn't over." },
  before: { label: "Were customers before", note: "Their invoices are for more than the deal, so the two aren't compared." },
};
const isGap = (part: string): part is Gap => (GAPS as readonly string[]).includes(part);

export async function revenue(ctx: MetricsContext): Promise<Report> {
  const [{ sources, without }, words] = await Promise.all([pickSources(ctx, ["revenue", "deals"]), wordsOf(ctx, MOVES)]);
  const source = sources.revenue, { timeZone } = ctx.workspace, last = lastMonth(ctx, source), period = daysOf(last), before = daysOf(nextMonth(last, -1));
  const cover = coverage(ctx, "revenue", source, period, spanOf(period, timeZone), without.revenue);
  const first = nextMonth(last, 1 - REVENUE_MONTHS_SHOWN), all = source ? await revenueMonths(ctx, source.id, first, last) : [];
  // The workspace's own first, and then the one that most customers pay in.
  const weight = (currency: string) => (currency === ctx.workspace.currency ? Infinity : all.filter((one) => one.currency === currency).reduce((most, one) => Math.max(most, one.customers.end), 0));
  const currencies = [...new Set(all.map((one) => one.currency))].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : 1)), main = currencies[0] ?? ctx.workspace.currency, shown = currencies.slice(0, MOST_CURRENCIES);
  const at = (month: string, currency: string) => all.find((one) => one.month === month && one.currency === currency) ?? zero(month, currency);
  const now = at(last, main), then = at(nextMonth(last, -1), main), months = Array.from({ length: REVENUE_MONTHS_SHOWN }, (_, i) => nextMonth(first, i));
  const has = all.length > 0, recurs = all.some((one) => one.start > 0 || one.end > 0);
  const nothing = !source || !cover.known ? cover.notes[0]! : `Nothing was billed in the ${REVENUE_MONTHS_SHOWN} months up to ${monthName(last)}.`;
  const opens = (show: RevenueShow, month: string, part: string): Opens => ({ show, part, ...daysOf(month) });
  const late = !!source && isLate(source, ctx.now);

  const values = (one: RevenueMonth) => [one.end, one.new, one.grown, one.shrunk, one.lost];
  const counts = [now.customers.end, now.customers.new, now.customers.grown, now.customers.shrunk, now.customers.lost];
  const numbers = words.map(({ id, title, unit }, i): ReportNumber => ({
    id, title, unit, currency: main, value: has ? values(now)[i]! : null, before: has ? values(then)[i]! : null, state: "unknown", say: !has ? nothing : counts[i] === 0 ? "No customer." : `From ${customers(counts[i]!)}.`,
    late, complete: cover.complete, sample: source?.route === "sample", notes: has ? [] : [nothing], opens: opens(id as RevenueShow, last, main),
  }));
  const asOf = source?.lastOkAt ? new Date(source.lastOkAt).toISOString() : null;
  const base = { report: "revenue" as const, period, before, currency: main, numbers, trend: null, standouts: { state: "nothing" as const, say: "", found: [], held: [] }, asOf };
  if (!has) return { ...base, main: nothing, tables: [], notes: cover.notes };

  const tables: ReportTable[] = [], notes: string[] = [];
  const named = (title: string, currency: string) => (currencies.length > 1 ? `${title}, ${currency}` : title);
  for (const currency of shown) {
    const rows = months.map((month) => at(month, currency));
    const cell = (show: RevenueShow, one: RevenueMonth, value: number) => (value !== 0 ? opens(show, one.month, currency) : null);
    if (rows.some((one) => one.start > 0 || one.end > 0)) tables.push({
      id: `bridge_${currency}`, title: named("How recurring revenue moved", currency), currency, rowTitle: "Month", bars: false, note: "From what came in each month at the start to what came in each month at the end.",
      columns: ["At the start", "New", "Grown", "Shrunk", "Lost", "At the end"].map((title) => ({ title, unit: "money" })),
      rows: rows.map((one) => ({
        label: monthName(one.month), values: [one.start, one.new, one.grown, one.shrunk === 0 ? 0 : -one.shrunk, one.lost === 0 ? 0 : -one.lost, one.end],
        opens: [one.start === 0 ? null : opens("rev_recurring", nextMonth(one.month, -1), currency), cell("rev_new", one, one.new), cell("rev_grown", one, one.grown), cell("rev_shrunk", one, one.shrunk), cell("rev_lost", one, one.lost), cell("rev_recurring", one, one.end)],
      })),
    });
    if (rows.some((one) => one.billed !== 0 || one.paid !== 0)) tables.push({
      id: `billed_${currency}`, title: named("Billed and paid", currency), currency, rowTitle: "Month of the invoice", bars: true, note: "By the month in which the invoice was sent, without tax. What a yearly customer is billed is all in one month.",
      columns: [{ title: "Billed", unit: "money" }, { title: "Paid so far", unit: "money" }], rows: rows.map((one) => ({ label: monthName(one.month), values: [one.billed, one.paid], opens: [cell("rev_billed", one, one.billed), cell("rev_paid", one, one.paid)] })),
    });
  }
  let asks = "";
  // A tool that brings no invoices at all can't say that one is missing.
  const billed = all.some((one) => one.billed !== 0);
  if (!sources.deals) notes.push("No connected tool has brought deals yet, so what was billed can't be put beside what was won.");
  else if (halfSample(sources, ["revenue", "deals"])) notes.push(HALF);
  else if (billed) {
    const found = await wonAndBilled(ctx, { deals: sources.deals.id, revenue: source!.id, currency: main, to: period.to, zone: timeZone });
    const forgotten = found.find((one) => one.gap === "nothing");
    if (forgotten) asks = ` ${customers(forgotten.customers)} that ${forgotten.customers === 1 ? "was" : "were"} won more than a month ago ${forgotten.customers === 1 ? "has" : "have"} no invoice yet.`;
    if (found.length > 0) tables.push({
      id: "won_billed", title: named("Won deals beside what was billed", main), currency: main, rowTitle: "What the two say", bars: false,
      note: `For companies whose first deal was won in the last two years: what was won and what was billed in the year from then on. Customers without a won deal are here with what they were billed in the last 12 months. A gap is a question, and not always a mistake. Open one to see whom it is about.`,
      columns: [{ title: "Customers", unit: "count" }, { title: "Amount", unit: "money" }],
      rows: GAPS.flatMap((gap) => { const one = found.find((row) => row.gap === gap); return one ? [{ ...SAYS[gap], values: [one.customers, one.value], opens: [opens("rev_gap", last, `${gap}:${main}`), null] }] : []; }),
    });
  }
  if (currencies.length > 1) notes.push(`Customers pay in ${new Intl.ListFormat("en-US").format(currencies)}. Amounts in different currencies are never added together, so each has tables of its own. The numbers at the top are in ${main}.`);
  if (currencies.length > shown.length) notes.push(`Only the ${MOST_CURRENCIES} currencies that most customers pay in have tables here.`);
  if (source!.route !== "sample" && monthOf(localDay(new Date(source!.createdAt), timeZone)) > first) notes.push(`${source!.label} says what a subscription brings today, and not what it brought before. So the months before ${formatDay(localDay(new Date(source!.createdAt), timeZone))}, when it was connected, are worked out with today's amounts: new and lost customers are right, and what grew or shrank back then isn't known.`);

  const change = now.end - now.start, money = (value: number) => formatValue(value, "money", main);
  const said = !recurs ? `No subscription brings anything in yet. In ${monthName(last)}, ${money(now.billed)} was billed.`
    : `At the end of ${monthName(last)}, ${money(now.end)} came in each month from ${customers(now.customers.end)}. That is ${change === 0 ? "the same as" : `${money(Math.abs(change))} ${change > 0 ? "more" : "less"} than`} a month before.`;
  return { ...base, main: `${said}${asks}`, tables, notes: [...notes, ...cover.notes] };
}

const SHORT_REF = /^[\w.-]{1,40}$/;
const titleOf = ({ company, ref }: { company: string | null; ref: string | null }): string => company ?? (ref && SHORT_REF.test(ref) ? `Customer ${ref}, whose company we don't know` : "A customer whose company we don't know");

/** The customers behind one number, read as it is now. `part` is the currency, and for a gap its kind too. */
export async function revenueReportRows(ctx: MetricsContext, show: RevenueShow, period: Period, { part = ctx.workspace.currency, after }: { part?: string; after?: string }): Promise<RowPage & { currency: string }> {
  const month = monthIn(period), [kind, currency] = show === "rev_gap" ? part.split(":") as [string, string?] : ["", part];
  if (!/^[A-Z]{3}$/.test(currency ?? "") || (show === "rev_gap" && !isGap(kind))) throw new AppError("bad_input");
  const { sources } = await pickSources(ctx, ["revenue", "deals"]), source = sources.revenue, more = { after: numbered(after), size: ROWS_AT_ONCE + 1 }, of = currency!;
  const money = (value: number) => formatValue(value, "money", of), { timeZone } = ctx.workspace;
  if (!source) return { rows: [], total: 0, next: null, currency: of };
  if (show === "rev_gap") {
    if (!sources.deals || halfSample(sources, ["revenue", "deals"])) return { rows: [], total: 0, next: null, currency: of };
    const found = await gapRows(ctx, { deals: sources.deals.id, revenue: source.id, currency: of, to: period.to, zone: timeZone }, kind as Gap, more);
    const both = kind !== "no_deal" && kind !== "no_company";
    return { ...page(found, (row) => row.value, (row) => ({ id: row.id, kind: "company", title: titleOf(row), detail: both ? `Won ${money(row.won)}, billed ${kind === "other_currency" ? "in another currency" : money(row.billed)}` : null, on: localDay(new Date(row.at), timeZone), value: row.value })), currency: of };
  }
  const simple = show === "rev_billed" || show === "rev_paid";
  const found = simple ? await billedRows(ctx, source.id, show === "rev_billed" ? "billed" : "paid", month, of, more) : await revenueRows(ctx, source.id, show === "rev_recurring" ? "recurring" : PART[show], month, of, more);
  const moved = show === "rev_grown" || show === "rev_shrunk";
  return { ...page(found, (row) => row.value, (row) => ({ id: row.id, kind: "company", title: titleOf(row), detail: moved ? `From ${money(row.was)} to ${money(row.now)} a month` : null, on: period.to, value: row.value })), currency: of };
}
