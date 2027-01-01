// The Pipeline report: what is open and where it stands, and what moved.
// The CRM gives no score for how good a deal is, so there is none here.
import { formatDay } from "../../core/dates.ts";
import { expected, readBoardAnd } from "../board.ts";
import { stageTotals, type DealFlow, type DealStock } from "../deals.ts";
import { spanOf } from "../periods.ts";
import { NO_CHANNEL, prepare } from "../read.ts";
import { coverage } from "../sources.ts";
import { standoutsOf } from "../standouts.ts";
import type { MetricsContext } from "../types.ts";
import { mainOf, notesOf, numberOf, oldest, trendOf, whole, windows, type Opens, type Report, type ReportTable } from "./shape.ts";

const IDS = ["open_pipeline", "deals_created_value", "won_revenue", "win_rate", "pushed_value"] as const;
const FLOWS = [["new", "Plus new deals"], ["raised", "Plus amounts raised"], ["lowered", "Less amounts lowered"], ["won", "Less won"], ["lost", "Less lost"]] as const;

export async function pipeline(ctx: MetricsContext): Promise<Report> {
  const { period, before } = windows(ctx);
  const [now, then] = [period, before].map((one) => spanOf(one, ctx.workspace.timeZone)) as [ReturnType<typeof spanOf>, ReturnType<typeof spanOf>];
  const setup = await prepare(ctx, IDS);
  const source = setup.sources.deals;
  // Each of these puts the whole history of deals together, which is the slow part, so everything but the stages comes from one read.
  const [{ board, earlier, deals: totals }, stages] = await Promise.all([readBoardAnd(ctx, IDS, period, before), source ? stageTotals(ctx, source.id, now.to) : []]);
  const cards = board.cards.map((card) => ({ ...card, expected: expected(card) }));
  const standouts = standoutsOf(cards);
  const tables: ReportTable[] = [];

  if (totals && source && cards[0]!.value !== null) {
    const known = totals.firstAt !== null && totals.firstAt < then.from && coverage(ctx, "deals", source, before, then).known;
    const opens = (show: string, part: string | null, days = period): Opens => ({ show, part, ...days });
    const sum = (i: number, name: (typeof FLOWS)[number][0]) => totals.flows[i]!.reduce((all, flow) => all + flow[name], 0);
    const [atStart, atEnd, atStartBefore] = totals.open as [DealStock[], DealStock[], DealStock[]];
    const open = (stocks: readonly DealStock[]) => stocks.reduce((all, stock) => all + stock.value, 0);
    const several = new Set(stages.map((one) => one.pipeline)).size > 1;
    tables.push({
      id: "stages", title: "Open deals by stage", note: `As they stood at the end of ${formatDay(period.to)}. Half of the deals have been in their stage for longer than the middle number of days, and half for less.`, rowTitle: "Stage", bars: true,
      columns: [{ title: "Value", unit: "money" }, { title: "Deals", unit: "count" }, { title: "Middle time in stage", unit: "days" }],
      rows: stages.map((one) => ({ label: several ? `${one.pipeline ?? "No pipeline given"}: ${one.stage}` : one.stage, values: [one.value, one.deals, one.days], opens: [opens("stage_open", one.key), null, null] })),
    }, {
      id: "movement", title: "How open pipeline moved", note: "From what was open at the start to what was open at the end.", rowTitle: "What happened", bars: false,
      columns: [{ title: "These 28 days", unit: "money" }, { title: "28 days before", unit: "money" }],
      rows: [
        { label: "Open at the start", total: true, values: [open(atStart), known ? open(atStartBefore) : null], opens: [known ? opens("open_pipeline", null, before) : null, null] },
        ...FLOWS.map(([name, label]) => ({ label, values: [sum(0, name), known ? sum(1, name) : null], opens: [sum(0, name) > 0 ? opens(`bridge_${name}`, null) : null, known && sum(1, name) > 0 ? opens(`bridge_${name}`, null, before) : null] })),
        { label: "Open at the end", total: true, values: [open(atEnd), known ? open(atStart) : null], opens: [opens("open_pipeline", null), known ? opens("open_pipeline", null, before) : null] },
      ],
    });
    const flows = new Map(totals.flows[0]!.map((flow) => [flow.channel, flow]));
    const stock = new Map(atEnd.map((one) => [one.channel, one.value]));
    const channels = [...new Set([...stock.keys(), ...flows.keys()])].sort((a, b) => (stock.get(b) ?? 0) - (stock.get(a) ?? 0) || (a < b ? -1 : 1));
    const link = (show: string, channel: string, value: number) => (value > 0 ? opens(show, channel || NO_CHANNEL) : null);
    const flow = (channel: string, name: keyof DealFlow & ("new" | "won" | "lost")) => flows.get(channel)?.[name] ?? 0;
    tables.push({
      id: "sources", title: "By source", note: "Where the deals came from, as your CRM says.", rowTitle: "Source", bars: true,
      columns: [{ title: "Open", unit: "money" }, { title: "New", unit: "money" }, { title: "Won", unit: "money" }, { title: "Lost", unit: "money" }],
      rows: channels.map((channel) => {
        const values = [stock.get(channel) ?? 0, flow(channel, "new"), flow(channel, "won"), flow(channel, "lost")];
        return { label: channel || NO_CHANNEL, values, opens: ["open_pipeline", "bridge_new", "bridge_won", "bridge_lost"].map((show, i) => link(show, channel, values[i]!)) };
      }),
    });
  }
  return {
    report: "pipeline", period, before, currency: ctx.workspace.currency, main: mainOf(cards[0]!, standouts, period),
    numbers: cards.map((card, i) => numberOf(card, whole(earlier(IDS[i]!)))),
    trend: cards[0]!.value === null ? null : trendOf(cards[0]!, "What was open at the end of each week."), standouts, tables, notes: notesOf(cards), asOf: oldest(cards),
  };
}
