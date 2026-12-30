// The real moves of one finished week, for the weekly review: what the noise
// rules in usual.ts call unusual, split every way we can, and first of all
// whether the data can be trusted. Arithmetic only. It never says why.
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { addDays, instantOf, localDay } from "../core/dates.ts";
import { facts } from "../db/schema.ts";
import { readBoard, type Card } from "./board.ts";
import { CATALOG } from "./definitions.ts";
import { leadSums } from "./days.ts";
import { formatValue } from "./format.ts";
import { lastWeekStart, spanOf, weekFrom, weeksUpTo, type Span } from "./periods.ts";
import { prepare, readAll, type Setup } from "./read.ts";
import { rowsBehind } from "./rows.ts";
import { allOf, isLate, type Picked } from "./sources.ts";
import { partMoves, sizeOf, STANDOUT_ORDER, usualParts, type PartMove } from "./standouts.ts";
import { USUAL_WEEKS } from "./usual.ts";
import { METRICS, type MetricId, type MetricsContext, type Period, type SplitKind } from "./types.ts";

/** The plan's limit: five findings a week at most. */
export const MOST_MOVES = 5;
const DEALS_NAMED = 5;
/** From here on, an import is large enough to bend a number. The same steps as the noise rule for counts. */
const BULK = { atLeast: 5, share: 0.2, withoutUsual: 20 };

/** Which other ways a number can be split, besides its own. Rates can't be: the parts of a rate don't add up. */
const ALSO_BY: Partial<Record<MetricId, readonly SplitKind[]>> = {
  leads: ["campaign", "segment"], qualified_leads: ["campaign", "segment"], ad_spend: ["channel"],
  deals_created: ["segment"], deals_created_value: ["segment"], open_pipeline: ["segment"], pushed_deals: ["segment"], pushed_value: ["segment"], won_revenue: ["segment"],
};
const BY_DEAL: readonly MetricId[] = ["deals_created", "deals_created_value", "open_pipeline", "pushed_deals", "pushed_value", "won_revenue"];
/** Two numbers about the same deals make one finding. The first one is kept. */
const SAME_THING: Partial<Record<MetricId, MetricId>> = { pushed_deals: "pushed_value", deals_created: "deals_created_value" };

/**
 * The parts add up to the number, to its usual level and to the difference. A week's deals have no usual level of
 * their own, so for "deal" they add up to the number only. `id` is the deal's, and null for what is left over.
 */
export type Split =
  | { by: SplitKind; parts: PartMove[] }
  | { by: "deal"; parts: { id: string | null; count: number; value: number }[] };
export type RealMove = {
  id: MetricId; title: string; state: "above" | "below"; value: number; usual: number; difference: number;
  /** In whole percent of the usual level. null where that says nothing: for a rate, or with nothing as the usual level. */
  percent: number | null;
  /** The week before. */
  before: number | null;
  splits: Split[];
  /** Up to 50 of the contacts or deals behind it, largest first, to find the companies it is about. */
  rows: string[];
  notes: string[];
};
/** Why a number can't be judged this week. `count` is how many contacts were imported. */
export type DataProblem = { kind: "sync" | "definition" | "import"; metrics: MetricId[]; titles: string[]; source: string | null; on: string | null; count: number | null; counted: boolean };
export type WeekMoves = {
  week: Period;
  /** Everything here comes from the sample company. */
  sample: boolean;
  /** Where ad spend comes from, if it is of the same kind as the rest: the sample or a real tool. */
  spendFrom: Pick<Picked, "id" | "skips">[];
  moves: RealMove[];
  /** Unusual too, and left out because five is the most. */
  more: string[];
  problems: DataProblem[];
  /** Numbers that aren't final, because their source is late or still filling the week in. */
  notFinal: string[]; late: string[];
  ordinary: number;
  /** Numbers with less than eight whole weeks behind them, so nobody can call a change real yet. */
  early: string[];
  /** Numbers that could be compared, and numbers there are at all. */
  compared: number; known: number;
};

const tidy = (value: number) => Math.round(value * 100) / 100;

export async function readMoves(ctx: MetricsContext, weekStart: string): Promise<WeekMoves> {
  const week = weekFrom(weekStart);
  const span = spanOf(week, ctx.workspace.timeZone);
  const [setup, board] = await Promise.all([prepare(ctx, METRICS), readBoard(ctx, METRICS, week)]);
  // Next to a real tool, the made-up company's numbers are nobody's news.
  const cards = board.cards.filter((card) => !card.sample);
  const comparable = cards.filter((card) => card.value !== null && card.comparison.usual !== null);
  const settled = comparable.filter((card) => !card.late && card.complete);
  const unusual = settled.filter((card) => card.comparison.state === "above" || card.comparison.state === "below")
    .sort((a, b) => STANDOUT_ORDER.indexOf(a.definition.id) - STANDOUT_ORDER.indexOf(b.definition.id));

  const problems = await problemsOf(ctx, setup, span, week, cards, unusual);
  const spoiled = new Set(problems.flatMap((problem) => problem.metrics));
  const ids = new Set(unusual.map((card) => card.definition.id));
  const real = unusual.filter(({ definition: { id } }) => !spoiled.has(id) && !(SAME_THING[id] && ids.has(SAME_THING[id])));
  const shown = real.slice(0, MOST_MOVES);
  const sample = Object.values(setup.sources).length > 0 && Object.values(setup.sources).every((source) => source.route === "sample");
  const { spend } = setup.sources;
  return {
    week, sample, spendFrom: spend && (spend.route === "sample") === sample ? allOf(spend).map(({ id, skips }) => ({ id, ...(skips && { skips }) })) : [],
    moves: await withSplits(ctx, setup, week, shown), more: real.slice(MOST_MOVES).map((card) => card.definition.title), problems,
    notFinal: cards.filter((card) => card.value !== null && (card.late || !card.complete)).map((card) => card.definition.title),
    late: [...new Set(Object.values(setup.sources).flatMap(allOf).filter((source) => isLate(source, ctx.now)).map((source) => source.label))],
    ordinary: settled.length - unusual.length,
    early: cards.filter((card) => card.comparison.state === "too_early").map((card) => card.definition.title),
    compared: settled.length, known: cards.filter((card) => card.value !== null).length,
  };
}

/** Each split takes one more read, so only real moves get them. */
async function withSplits(ctx: MetricsContext, setup: Setup, week: Period, cards: readonly Card[]): Promise<RealMove[]> {
  const before = weeksUpTo(addDays(week.from, -7), USUAL_WEEKS);
  const kinds = [...new Set(cards.flatMap((card) => ALSO_BY[card.definition.id] ?? []))];
  const more = new Map(await Promise.all(kinds.map(async (by) => {
    const ids = cards.map((card) => card.definition.id).filter((id) => ALSO_BY[id]?.includes(by));
    return [by, await readAll(ctx, { ...setup, by }, ids, [week, ...before])] as const;
  })));
  return Promise.all(cards.map(async (card): Promise<RealMove> => {
    const { definition: { id, title, unit, splitBy }, comparison, trend, notes } = card;
    const value = card.value!, usual = comparison.usual!;
    const splits: Split[] = [];
    if (card.against.length > 0 && (splitBy === "channel" || splitBy === "campaign")) splits.push({ by: splitBy, parts: card.against });
    for (const by of ALSO_BY[id] ?? []) {
      const [now, ...earlier] = more.get(by)!.get(id)!;
      splits.push({ by, parts: partMoves(now!.parts, usualParts(usual, earlier.map((one) => one.parts), unit)) });
    }
    const family = CATALOG[id].families[0]!;
    const behind = family === "deals" || family === "leads" ? await rowsBehind(ctx, id, week) : null;
    if (behind && BY_DEAL.includes(id)) {
      const named = behind.rows.slice(0, DEALS_NAMED);
      const rest = tidy(value - named.reduce((sum, row) => sum + row.value, 0));
      splits.push({ by: "deal", parts: [...named.map((row) => ({ id: row.id, count: 1, value: row.value })), ...(rest !== 0 ? [{ id: null, count: behind.total - named.length, value: rest }] : [])] });
    }
    const difference = unit === "rate" ? value - usual : tidy(value - usual);
    const percent = usual === 0 || unit === "rate" ? null : Math.round((Math.abs(difference) / usual) * 100);
    return {
      id, title, state: comparison.state as "above" | "below", value, usual, difference, percent: percent !== null && percent >= 1 && percent <= 1000 ? percent : null,
      before: trend.at(-2)?.value ?? null, splits, rows: behind?.rows.map((row) => row.id) ?? [], notes,
    };
  }));
}

/** A failed sync, a changed definition or a bulk import ends a finding, before anyone looks for reasons. */
async function problemsOf(ctx: MetricsContext, setup: Setup, span: Span, week: Period, cards: readonly Card[], unusual: readonly Card[]): Promise<DataProblem[]> {
  const about = (list: readonly Card[]) => ({ metrics: list.map((card) => card.definition.id), titles: list.map((card) => card.definition.title) });
  const problems: DataProblem[] = [];

  // Its last run failed, and nothing has come in since the week ended.
  const sources = [...new Map(Object.values(setup.sources).flatMap(allOf).map((source) => [source.id, source])).values()];
  const failed = new Set((await ctx.db.all<{ id: string }>(sql`
    select source_id as id from sync_runs r where status = 'failed' and started >= ${span.from}
      and started = (select max(started) from sync_runs later where later.source_id = r.source_id and later.status <> 'running')`)).map((row) => row.id));
  const uses = (card: Card, source: Picked) => CATALOG[card.definition.id].families.some((family) => allOf(setup.sources[family]).some((one) => one.id === source.id));
  for (const source of sources.filter((one) => failed.has(one.id) && (one.lastOkAt ?? 0) < span.to)) {
    const touched = cards.filter((card) => uses(card, source));
    if (touched.length > 0) problems.push({ kind: "sync", ...about(touched), source: source.label, on: source.lastOkAt === null ? null : localDay(new Date(source.lastOkAt), ctx.workspace.timeZone), count: null, counted: false });
  }

  // Contacts from a file all carry the day they were added, not the day they were won.
  const { leads } = setup.sources;
  if (leads && cards.some((card) => card.definition.id === "leads")) {
    const imported = (await leadSums(ctx, leads.id, "created", [span])).reduce((sum, row) => sum + row.imported, 0);
    const card = cards.find((one) => one.definition.id === "leads")!;
    const usual = card.comparison.usual;
    if (imported >= BULK.atLeast && (usual === null ? imported >= BULK.withoutUsual : imported >= usual * BULK.share)) {
      const touched = cards.filter(({ definition: { id } }) => id === "leads" || ((id === "qualified_leads" || id === "cost_per_qualified_lead") && unusual.some((one) => one.definition.id === id)));
      problems.push({ kind: "import", ...about(touched), source: leads.label, on: null, count: imported, counted: setup.definitions.settings.countImports });
    }
  }

  // Old weeks are counted the new way too. But a number that moved right after its rule did deserves a look at the rule first.
  const keysOf = (id: MetricId) => [CATALOG[id].key, ...(CATALOG[id].also ?? [])];
  const keys = [...new Set(unusual.flatMap((card) => keysOf(card.definition.id)))];
  if (keys.length > 0) {
    const until = instantOf(week.to, "00:00", ctx.workspace.timeZone).getTime() + 7 * 24 * 60 * 60_000;
    const changed = await ctx.db.select({ key: facts.key, at: facts.approvedAt }).from(facts)
      .where(and(inArray(facts.key, keys), eq(facts.status, "approved"), isNotNull(facts.supersedesId), sql`${facts.approvedAt} >= ${span.from}`, sql`${facts.approvedAt} < ${until}`));
    for (const { key, at } of changed) {
      const touched = unusual.filter((card) => keysOf(card.definition.id).includes(key) && !problems.some((problem) => problem.metrics.includes(card.definition.id)));
      if (touched.length > 0) problems.push({ kind: "definition", ...about(touched), source: null, on: localDay(at!, ctx.workspace.timeZone), count: null, counted: false });
    }
  }
  return problems;
}

/** The finished weeks someone can look back at, newest first, as far as the first load of a tool goes. */
export const finishedWeeks = (ctx: Pick<MetricsContext, "now" | "workspace">, count = 26): Period[] => weeksUpTo(lastWeekStart(ctx), count).reverse();

/** How a move reads: the number, its usual level and how far apart they are. */
export function wordsOf(move: Pick<RealMove, "id" | "value" | "usual" | "difference" | "before">, currency: string) {
  const { unit } = CATALOG[move.id];
  const show = (value: number) => formatValue(value, unit, unit === "money" ? currency : null);
  const size = (value: number) => sizeOf(value, unit, unit === "money" ? currency : null);
  return { value: show(move.value), usual: show(move.usual), difference: size(move.difference), before: move.before === null ? null : show(move.before), show, size };
}
