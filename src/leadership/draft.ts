// Puts a month's summary together from the Funnel, Pipeline and Paid media
// reports and the weekly reviews that a person approved. Every sentence here is
// ours and complete without any AI. What's needed stays empty: only a person
// can know that, and a made-up wish would be read as theirs.
import { addDays } from "../core/dates.ts";
import type { Db } from "../db/index.ts";
import { fill } from "../ai/verify.ts";
import { buildReport, formatValue, isSampleOnly, NO_CHANNEL, readTargets, type MetricsContext, type ReportId } from "../metrics/index.ts";
import { packetOf as reviewPacket, weekLabel } from "../review/body.ts";
import { listReviews, loadReview, type Loaded } from "../review/store.ts";
import type { SummaryBody } from "./body.ts";

const SOURCES = [["funnel", "Funnel"], ["pipeline", "Pipeline"], ["paid", "Paid media"]] as const satisfies readonly [ReportId, string][];
/** Inside a sentence, some titles need more words than in a report's table. */
const SAY: Record<string, string> = { funnel_lead: "Companies that became a lead", funnel_qualified: "Companies that were qualified", funnel_deal: "Companies that got a deal", funnel_won: "Companies that became a customer" };
/** The first thing leaders ask, in the order they ask it. The table has the rest. */
const FIRST = ["funnel_lead", "funnel_won", "open_pipeline", "won_revenue", "paid_spend", "paid_people"];
/** For these, more isn't better, or nobody can say. */
const LESS_IS_BETTER = ["paid_cost", "pushed_value"], NEITHER = ["paid_spend", "paid_clicks", "paid_platform_leads"];
const REVIEW_LINES = 4, NEXT_LINES = 3;
/** With fewer leads than this, "the most" is luck. */
const FEW = 5;

export async function makeBody(ctx: MetricsContext, month: string, version: number): Promise<SummaryBody> {
  const reports = await Promise.all(SOURCES.map(async ([id, title]) => ({ id, title, to: `/m/reports/${id}`, ...await buildReport(ctx, id) })));
  const facts: SummaryBody["packet"]["facts"] = {};
  const fact = (label: string, shown: string, to: string, direction?: "up" | "down" | "same"): string => {
    const id = `f${Object.keys(facts).length + 1}`;
    facts[id] = { label, shown, to, ...(direction && { direction }) };
    return id;
  };
  const cite = (...of: Parameters<typeof fact>) => `{{${fact(...of)}}}`;
  const { period } = reports[0]!;

  const known = reports.flatMap(({ title: report, to, numbers }) => numbers.flatMap((number) => {
    // A number of the sample company next to real ones belongs to nobody here.
    if (number.value === null || number.sample) return [];
    const { id, unit, currency, state } = number, title = SAY[id] ?? number.title;
    // Only what is unusual has moved. A small difference is never called a change.
    const value = fact(title, formatValue(number.value, unit, currency), to, state === "above" ? "up" : state === "below" ? "down" : "same");
    return [{ id, title, state, row: { report, title: number.title, value, before: number.before === null ? null : fact(`${title}, before`, formatValue(number.before, unit, currency), to), say: number.say } }];
  }));
  const [sample, targets] = await Promise.all([isSampleOnly(ctx), readTargets(ctx, undefined, period.to)]);
  const find = (id: string) => known.find((one) => one.id === id);

  const stands = FIRST.flatMap((id) => { const one = find(id); return one ? [`${one.title}: {{${one.row.value}}}${one.row.before ? `, against {{${one.row.before}}} before` : ""}.`] : []; });

  const unusual = known.filter((one) => one.state === "above" || one.state === "below");
  const reviews = await approved(ctx.db, period, sample);
  const moved = [
    ...unusual.map((one) => `${one.title}: {{${one.row.value}}}, ${one.state} the usual level.`),
    ...reviews.flatMap(({ id, body: { week }, findings }) => findings.flatMap(({ body }) => (body.kind !== "move" || !body.number || !body.change ? [] : [{ id, week, body }]))).slice(0, REVIEW_LINES).map(({ id, week, body }) => {
      const to = reviewPage(id), label = `${body.title}, ${weekLabel(week)}`;
      return `${body.title}, ${cite(label, weekLabel(week), to)}: ${cite(label, body.number!, to)}, ${cite(`${label}: how far from usual`, body.change!, to)} the usual level.`;
    }),
  ];

  const better = unusual.filter((one) => !NEITHER.includes(one.id) && (one.state === "below") === LESS_IS_BETTER.includes(one.id));
  const table = (report: ReportId, id: string) => reports.find((one) => one.id === report && !one.numbers.some((number) => number.sample))?.tables.find((one) => one.id === id)?.rows.filter((row) => !row.total) ?? [];
  const money = (value: number) => formatValue(value, "money", ctx.workspace.currency);
  const most = <T extends { values: (number | null)[] }>(rows: T[], column: number) => rows.toSorted((a, b) => (b.values[column] ?? 0) - (a.values[column] ?? 0))[0];
  const sources = table("pipeline", "sources").filter((row) => row.label !== NO_CHANNEL && (row.values[1] ?? 0) > 0), source = sources.length > 1 ? most(sources, 1) : undefined;
  // "3 other campaigns" is no campaign, and has no page of its own to open.
  const ads = table("paid", "campaigns").filter((row) => (row.values[2] ?? 0) >= FEW && row.opens[2] !== null), ad = ads.length > 1 ? most(ads, 2) : undefined;
  const working = [
    ...better.map((one) => `Now better than usual: ${one.title[0]!.toLowerCase()}${one.title.slice(1)}, at {{${one.row.value}}}.`),
    ...(source ? [`The most new deal value: ${cite("Source with the most new deal value", source.label, "/m/reports/pipeline")}, with ${cite("New deal value from that source", money(source.values[1]!), "/m/reports/pipeline")}.`] : []),
    ...(ad ? [`The campaign with the most leads from ads: ${cite("Campaign with the most leads from ads", ad.label, "/m/reports/paid")}, with ${cite("Leads from that campaign", formatValue(ad.values[2]!, "count", null), "/m/reports/paid")}${ad.values[3] === null || ad.values[3] === undefined ? "" : ` at ${cite("Cost per lead of that campaign", money(ad.values[3]), "/m/reports/paid")} each`}.`] : []),
  ];

  // What someone already agreed to in a review. The same step can stand in several weeks.
  const next = new Set<string>();
  for (const { id, body, findings } of reviews) {
    const packet = reviewPacket(body);
    for (const finding of findings) if (finding.body.kind === "move" && next.size < NEXT_LINES) {
      const pieces = fill(finding.body.next, packet);
      const known = [...next].some((line) => fill(line, { facts, quotes: {}, changes: {} }).map((piece) => piece.text).join("") === pieces.map((piece) => piece.text).join(""));
      if (!known) next.add(pieces.map((piece) => (piece.kind === "text" ? piece.text : cite(`${finding.body.title}, ${weekLabel(body.week)}`, piece.text, reviewPage(id)))).join(""));
    }
  }

  const notes = reports.flatMap(({ title, numbers }) => {
    const missing = numbers.filter((one) => one.value === null || !one.complete), late = numbers.some((one) => one.late);
    return [...(numbers.some((one) => one.sample) ? [`${title}: the sample company's numbers are left out.`] : []), ...(late ? [`${title}: part of the data was late when the numbers were taken.`] : []), ...[...new Set(missing.flatMap((one) => one.notes))].slice(0, 2).map((note) => `${title}: ${note}`)];
  });
  if (reviews.length === 0) notes.push("No weekly review of these weeks is approved, so nothing from one is in here.");
  return {
    v: 1, month, period, frozenAt: ctx.now.toISOString(), version, rev: 0, sample,
    sections: {
      stands: stands.join("\n") || "The reports have no numbers yet.",
      moved: moved.join("\n") || "Nothing in the reports was out of the ordinary.",
      working: working.join("\n") || "Nothing in the reports stands out as better than usual.",
      next: [...next].join("\n"), needed: "",
    },
    numbers: known.map((one) => one.row), packet: { facts }, notes: [...new Set(notes)], targets: targets.filter((one) => !one.sample), written: "template", writtenCode: null,
  };
}

const reviewPage = (id: string) => `/m/weekly-review?review=${id}`;
/** The approved reviews of weeks that end in the reports' days or up to a week after, newest first. */
async function approved(db: Db, period: { from: string; to: string }, sample: boolean): Promise<Loaded[]> {
  const listed = (await listReviews(db, false)).filter((one) => one.to >= period.from && one.to <= addDays(period.to, 7));
  return (await Promise.all(listed.map((one) => loadReview(db, one.id)))).filter((one): one is Loaded => one !== null && one.body.sample === sample);
}
