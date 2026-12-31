// Puts the sums together into numbers with their notes. Everything a page needs
// is asked for at once, so that the ledger of deals is read once and not
// once for each number.
import { formatDay, localDay } from "../core/dates.ts";
import { channelOf } from "../connectors/channels.ts";
import { daySums, firstLead, leadSums, type DaySum, type LeadSum } from "./days.ts";
import { dealTotals, type DealFlow, type DealTotals } from "./deals.ts";
import { CATALOG, loadDefinitions, type Definitions, type Family } from "./definitions.ts";
import { formatValue } from "./format.ts";
import { ninetyDays, spanOf, type Span } from "./periods.ts";
import { allOf, coverage, DAY_METRICS, deletedBefore, halfSample, isLate, lastOkOf, pickSources, type Coverage, type Picked, type Sources, type Without } from "./sources.ts";
import { defineErrors } from "../core/errors.ts";
import type { Bridge, MetricId, MetricsContext, MetricValue, Part, Period, SplitKind } from "./types.ts";

defineErrors({
  no_deals_yet: { status: 409, what: "There are no deals to show yet.", next: "Connect your CRM under Connections, or load the sample company in Settings." },
});

export const NO_CHANNEL = "No channel given";
export const NO_CAMPAIGN = "No campaign given";
export const NOT_SPLIT = "All searches";
const WITHOUT: Record<SplitKind, string> = { channel: NO_CHANNEL, campaign: NO_CAMPAIGN, segment: "No segment given" };
const plural = (count: number, one: string, many = `${one}s`) => `${formatValue(count, "count", null)} ${count === 1 ? one : many}`;

export type Setup = { definitions: Definitions; sources: Sources; without: Without; /** Split by this, and not in each number's own way. */ by?: SplitKind };
export async function prepare(ctx: MetricsContext, ids: readonly MetricId[]): Promise<Setup> {
  const families = [...new Set(ids.flatMap((id) => CATALOG[id].families))];
  const [definitions, { sources, without }] = await Promise.all([loadDefinitions(ctx), pickSources(ctx, families)]);
  return { definitions, sources, without };
}

/** Everything read for a set of periods. */
type Sums = { deals: DealTotals | null; created: LeadSum[]; qualified: LeadSum[]; days: DaySum[]; firstLead: number | null };

/** Deals need the periods and the 90 days behind each win rate. */
async function readSums(ctx: MetricsContext, { definitions, sources, by }: Setup, ids: readonly MetricId[], periods: readonly Period[], spans: readonly Span[]): Promise<Sums> {
  const zone = ctx.workspace.timeZone;
  const some = (...list: MetricId[]) => list.some((id) => ids.includes(id));
  const { deals, leads, spend } = sources;
  const wanted = (["visits", "search", "spend"] as const).flatMap((family) => {
    const source = sources[family];
    const used = ids.some((id) => CATALOG[id].families.includes(family));
    return used ? allOf(source).flatMap(({ id, skips }) => DAY_METRICS[family].map((metric) => ({ metric, sourceId: id, skips }))) : [];
  });
  const [dealSums, created, qualified, days, first] = await Promise.all([
    deals ? dealTotals(ctx, deals.id, spans, spans.flatMap(({ from, to }) => [from, to]), ids.includes("win_rate") ? periods.map((period) => spanOf(ninetyDays(period), zone)) : [], by) : null,
    leads && some("leads") ? leadSums(ctx, leads.id, "created", spans, by) : [],
    leads && some("qualified_leads", "cost_per_qualified_lead") && (spend || some("qualified_leads")) ? leadSums(ctx, leads.id, "qualified", spans, by) : [],
    wanted.length > 0 ? daySums(ctx, wanted, periods, definitions.settings.brandTerms) : [],
    leads ? firstLead(ctx, leads.id) : null,
  ]);
  return { deals: dealSums, created, qualified, days, firstLead: first };
}

/** Rounds each part first, so that the parts always add up to what is shown. */
function parts(list: readonly { label: string; value: number }[], empty: string): Part[] {
  const byLabel = new Map<string, number>();
  for (const { label, value } of list) byLabel.set(label || empty, (byLabel.get(label || empty) ?? 0) + value);
  return [...byLabel].map(([label, value]) => ({ label, value: Math.round(value * 100) / 100 })).filter((part) => part.value !== 0).sort((a, b) => b.value - a.value || (a.label < b.label ? -1 : 1));
}
const total = (list: readonly Part[]) => Math.round(list.reduce((sum, part) => sum + part.value, 0) * 100) / 100;

type Counted = { value: number | null; parts: Part[]; notes: string[]; /** A source says that some of these days can still change. */ unsettled?: boolean };

function countDeals(id: MetricId, deals: DealTotals, i: number, empty: string): Counted {
  const flows = deals.flows[i]!;
  const split = (pick: (flow: DealFlow) => number): Counted => {
    const list = parts(flows.map((flow) => ({ label: flow.channel, value: pick(flow) })), empty);
    return { value: total(list), parts: list, notes: [] };
  };
  switch (id) {
    case "deals_created": return split((flow) => flow.created);
    case "deals_created_value": return split((flow) => flow.new);
    case "pushed_deals": return split((flow) => flow.pushedDeals);
    case "pushed_value": return split((flow) => flow.pushed);
    case "won_revenue": return split((flow) => flow.won);
    case "win_rate": {
      const { won, lost } = deals.closed[i]!;
      if (won + lost === 0) return { value: null, parts: [], notes: ["No deal was won or lost in these 90 days, so there is no win rate."] };
      return { value: won / (won + lost), parts: [], notes: [`${plural(won, "deal")} won and ${formatValue(lost, "count", null)} lost in the 90 days.`] };
    }
    default: {
      const stock = deals.open[2 * i + 1]!;
      const list = parts(stock.map((one) => ({ label: one.channel, value: one.value })), empty);
      const bare = stock.reduce((sum, one) => sum + one.withoutAmount, 0);
      return { value: total(list), parts: list, notes: bare > 0 ? [`${plural(bare, "open deal has", "open deals have")} no amount, so ${bare === 1 ? "it adds" : "they add"} nothing here.`] : [] };
    }
  }
}

function dealNotes(ctx: MetricsContext, source: Picked, deals: DealTotals, period: Period): string[] {
  const { currency } = ctx.workspace;
  return [
    ...(deals.otherCurrency > 0 ? [`${plural(deals.otherCurrency, "deal")} in a currency other than ${currency} ${deals.otherCurrency === 1 ? "is" : "are"} left out, because amounts in different currencies can't be added up.`] : []),
    ...(deals.withoutHistory > 0 ? [`${plural(deals.withoutHistory, "deal")} came without a history. Before ${source.label} first sent ${deals.withoutHistory === 1 ? "it" : "them"}, we count ${deals.withoutHistory === 1 ? "it as if its" : "them as if their"} amount never changed.`] : []),
    ...deletedBefore(ctx, source, period),
  ];
}

const spendIn = (days: readonly DaySum[], i: number) => days.filter((row) => row.i === i && row.metric === "ad_spend");

function count(ctx: MetricsContext, setup: Setup, id: MetricId, sums: Sums, i: number): Counted {
  const { currency } = ctx.workspace;
  if (sums.deals && CATALOG[id].families[0] === "deals") return countDeals(id, sums.deals, i, WITHOUT[setup.by ?? "channel"]);
  const day = (metric: string, keep: (row: DaySum) => boolean, empty: string, label = (row: DaySum) => row.label): Counted => {
    const rows = sums.days.filter((row) => row.i === i && row.metric === metric && keep(row));
    const list = parts(rows.map((row) => ({ label: label(row), value: row.value })), empty);
    return { value: total(list), parts: list, notes: [], unsettled: rows.some((row) => row.unsettled > 0) };
  };
  const sameMoney = (row: DaySum) => (row.currency ?? currency) === currency;
  const otherMoney = () => {
    const others = [...new Set(spendIn(sums.days, i).filter((row) => !sameMoney(row)).map((row) => row.currency!))].sort();
    return others.length > 0 ? [`Spend in ${new Intl.ListFormat("en-US").format(others)} is left out, because amounts in different currencies can't be added up.`] : [];
  };
  switch (id) {
    case "leads": {
      const all = setup.definitions.settings.countImports;
      const rows = sums.created.filter((row) => row.i === i);
      const list = parts(rows.map((row) => ({ label: row.label, value: row.counted + (all ? row.imported : 0) })), WITHOUT[setup.by ?? "channel"]);
      const imported = rows.reduce((sum, row) => sum + row.imported, 0);
      return { value: total(list), parts: list, notes: imported > 0 ? [`${plural(imported, "imported contact")} ${imported === 1 ? "is" : "are"} ${all ? "included" : "left out"}.`] : [] };
    }
    case "qualified_leads": {
      const list = parts(sums.qualified.filter((row) => row.i === i).map((row) => ({ label: row.label, value: row.counted + row.imported })), WITHOUT[setup.by ?? "channel"]);
      return { value: total(list), parts: list, notes: [] };
    }
    case "sessions": case "key_events": return day(id, () => true, NO_CHANNEL);
    case "brand_clicks": case "non_brand_clicks": {
      const result = day("search_clicks", (row) => row.brand === (id === "brand_clicks" ? "yes" : "no"), NOT_SPLIT);
      const unknown = sums.days.filter((row) => row.i === i && row.brand === "unknown");
      const clicks = unknown.reduce((sum, row) => sum + row.value, 0);
      // With nothing sorted at all, a zero would be a lie.
      const sorted = sums.days.some((row) => row.i === i && (row.brand === "yes" || row.brand === "no"));
      const why = setup.definitions.settings.brandTerms === null ? "List your brand words with the Search Console connection to sort them." : "The tool didn't say which searches they came from.";
      return { ...result, value: clicks > 0 && !sorted ? null : result.value, unsettled: result.unsettled || unknown.some((row) => row.unsettled > 0), notes: clicks > 0 ? [`${plural(clicks, "search click")} couldn't be sorted into searches with and without your name. ${why}`] : [] };
    }
    case "ad_spend": {
      const result = setup.by === "channel" ? day(id, sameMoney, NO_CHANNEL, (row) => channelOf(row.platform) ?? row.platform) : day(id, sameMoney, NO_CAMPAIGN);
      return { ...result, notes: otherMoney() };
    }
    default: {
      const rows = spendIn(sums.days, i).filter((row) => sameMoney(row) && row.value > 0);
      const spend = total(parts(rows, "-"));
      // "linkedin_ads" is the channel LinkedIn, by the same rule that names the channel of a contact.
      const channels = new Set(rows.map((row) => channelOf(row.platform)));
      const leads = sums.qualified.filter((row) => row.i === i && channels.has(channelOf(row.label))).reduce((sum, row) => sum + row.counted + row.imported, 0);
      const names = new Intl.ListFormat("en-US").format([...channels].filter((channel) => channel !== null).sort());
      const unsettled = rows.some((row) => row.unsettled > 0);
      if (spend === 0) return { value: null, parts: [], unsettled, notes: ["There was no ad spend in these days, so there is no cost per lead.", ...otherMoney()] };
      if (leads === 0) return { value: null, parts: [], unsettled, notes: [`No qualified lead came from ${names} in these days, so there is no cost per lead.`, ...otherMoney()] };
      return { value: Math.round(spend / leads), parts: [], unsettled, notes: [`${formatValue(spend, "money", currency)} of spend and ${plural(leads, "qualified lead")} from ${names}.`, ...otherMoney()] };
    }
  }
}

export type Numbers = Map<MetricId, MetricValue[]>;
/** Every asked number for every period, in the order asked. */
export const readAll = async (ctx: MetricsContext, setup: Setup, ids: readonly MetricId[], periods: readonly Period[]): Promise<Numbers> => (await readWithBridge(ctx, setup, ids, periods)).numbers;

/** The same, with the bridge of the first period and the sums themselves from the same pass over the deals. No CRM, no bridge. */
export async function readWithBridge(ctx: MetricsContext, setup: Setup, ids: readonly MetricId[], periods: readonly Period[]): Promise<{ numbers: Numbers; bridge: Bridge | null; /** `flows` by period, and in `open` the start and the end of each. */ deals: DealTotals | null }> {
  const [first] = periods;
  if (!first) return { numbers: new Map(ids.map((id) => [id, []])), bridge: null, deals: null };
  const spans = periods.map((period) => spanOf(period, ctx.workspace.timeZone));
  const sums = await readSums(ctx, setup, ids, periods, spans);
  const numbers: Numbers = new Map(ids.map((id) => {
    const { definition, notes: aboutDefinition } = setup.definitions.all[id];
    const { families, unit } = CATALOG[id];
    const used = families.map((family) => setup.sources[family]);
    const known = used.filter((source) => source !== undefined);
    const lastOkAt = lastOkOf(known.flatMap(allOf));
    const shared = {
      definition, currency: unit === "money" ? ctx.workspace.currency : null,
      asOf: lastOkAt === null ? null : new Date(lastOkAt).toISOString(),
      late: known.some((source) => isLate(source, ctx.now)),
    };
    // Next to a real tool, a number from the sample has to say so itself.
    const half = halfSample(setup.sources, families);
    const sample = !half && known.some((source) => source.route === "sample") && besideReal(setup);
    const madeUp = half ? ["Part of this would be yours and part of it the sample company's, so it isn't worked out. Remove the sample, or connect the missing tool."] : sample ? [FROM_SAMPLE] : [];
    return [id, periods.map((period, i): MetricValue => {
      const covers = families.map((family) => withStart(ctx, family, coverage(ctx, family, setup.sources[family], period, spans[i]!, setup.without[family]), sums, spans[i]!));
      const ready = !half && covers.every((cover) => cover.known);
      const counted: Counted = ready ? count(ctx, setup, id, sums, i) : { value: null, parts: [], notes: [] };
      const about = ready && sums.deals && families[0] === "deals" ? dealNotes(ctx, setup.sources.deals!, sums.deals, period) : [];
      if (counted.unsettled) about.push("Some of these days aren't final in the tool yet.");
      return {
        ...shared, sample, period, value: counted.value, parts: counted.parts, complete: !half && covers.every((cover) => cover.complete) && !counted.unsettled,
        notes: [...new Set([...madeUp, ...counted.notes, ...covers.flatMap((cover) => cover.notes), ...about, ...aboutDefinition])],
      };
    })];
  }));
  return { numbers, bridge: setup.sources.deals && sums.deals ? bridgeFrom(ctx, setup, setup.sources.deals, sums.deals, first, spans[0]!) : null, deals: sums.deals };
}

/** Next to a real tool, whatever comes from the sample has to say so itself. */
const FROM_SAMPLE = "This comes from the sample company, because no connected tool brings it yet.";
const besideReal = ({ sources }: Setup) => Object.values(sources).some((source) => source.route !== "sample");

/** Before the first contact or deal there is nothing to count, which is not the same as zero. */
function withStart(ctx: MetricsContext, family: Family, cover: Coverage, sums: Sums, span: Span): Coverage {
  const first = family === "leads" ? sums.firstLead : family === "deals" ? sums.deals?.firstAt ?? null : null;
  if (!cover.known || first === null || span.to > first) return cover;
  return { known: false, complete: false, notes: [...cover.notes, `There is nothing from before ${formatDay(localDay(new Date(first), ctx.workspace.timeZone))}.`] };
}

/** The bridge of the first of the periods that `deals` were read for. */
function bridgeFrom(ctx: MetricsContext, setup: Setup, source: Picked, deals: DealTotals, period: Period, span: Span): Bridge {
  const sum = (pick: (flow: DealFlow) => number) => deals.flows[0]!.reduce((all, flow) => all + pick(flow), 0);
  const open = (which: 0 | 1) => deals.open[which]!.reduce((all, stock) => all + stock.value, 0);
  const reopened = sum((flow) => flow.reopenedDeals), deleted = sum((flow) => flow.deletedDeals);
  return {
    period, currency: ctx.workspace.currency, openAtStart: open(0), new: sum((flow) => flow.new), raised: sum((flow) => flow.raised), lowered: sum((flow) => flow.lowered),
    won: sum((flow) => flow.won), lost: sum((flow) => flow.lost), openAtEnd: open(1), pushedDeals: sum((flow) => flow.pushedDeals), pushedValue: sum((flow) => flow.pushed),
    notes: [
      ...(source.route === "sample" && besideReal(setup) ? [FROM_SAMPLE] : []),
      ...(reopened > 0 ? [`"Raised" includes ${plural(reopened, "deal")} that ${reopened === 1 ? "was" : "were"} closed and opened again.`] : []),
      ...(deleted > 0 ? [`"Lowered" includes ${plural(deleted, "open deal")} that ${deleted === 1 ? "was" : "were"} deleted or merged in the CRM.`] : []),
      ...coverage(ctx, "deals", source, period, span).notes, ...dealNotes(ctx, source, deals, period),
    ],
  };
}
