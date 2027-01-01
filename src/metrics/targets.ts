// Each target next to what there is so far: the goal, its share, and how much
// of the time has passed. Every page reads them here, so they can't disagree.
// It says what is. Whether the goal will be met is not for us to say.
import { and, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import type { targetView } from "../core/api/targets.ts";
import { formatDay } from "../core/dates.ts";
import { facts, SAMPLE_PREFIX } from "../db/schema.ts";
import { CATALOG } from "./definitions.ts";
import { formatValue } from "./format.ts";
import { spanOf, today } from "./periods.ts";
import { prepare, readAll } from "./read.ts";
import { allOf, NOT_OVER } from "./sources.ts";
import { pickTargets, TARGETED_IDS, wordFor, type Targeted } from "./target-rules.ts";
import type { MetricsContext, Period } from "./types.ts";

export type Target = z.output<typeof targetView>;

const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
/** Never 100% before it is all there, and never 0% once something is. */
const percent = (share: number): string => `${share >= 1 ? Math.floor(share * 100) : share <= 0 ? 0 : Math.min(99, Math.max(1, Math.round(share * 100)))}%`;

/** "31 so far, 69% of the goal of 45, with 70% of the month gone." */
export function sayTarget({ goal, value, passed, word, write }: { goal: number; value: number | null; passed: number; word: string; write: (value: number) => string }): string {
  if (value === null) return `The goal is ${write(goal)}. We don't know yet how much of it is there.`;
  return `${write(value)} so far, ${percent(value / goal)} of the goal of ${write(goal)}, with ${passed >= 1 ? `the ${word} over` : `${percent(passed)} of the ${word} gone`}.`;
}

/**
 * The target that counts for each of these numbers on `asOf`, and what there is
 * up to then. Pages that are open now leave `asOf` out. What is written down
 * about earlier days, such as a week's review, names the last of its days.
 */
export async function readTargets(ctx: MetricsContext, ids: readonly Targeted[] = TARGETED_IDS, asOf = today(ctx)): Promise<Target[]> {
  if (ids.length === 0) return [];
  const { workspace: { timeZone, fiscalYearStartMonth, currency } } = ctx;
  const [rows, setup] = await Promise.all([
    ctx.db.select({ id: facts.id, key: facts.key, value: facts.valueJson }).from(facts).where(and(eq(facts.status, "approved"), sql`${facts.key} glob 'target.*'`)).limit(1000),
    prepare(ctx, ids),
  ]);
  // The sample company's goal says nothing about the numbers of a real one.
  const real = (id: Targeted) => CATALOG[id].families.some((family) => allOf(setup.sources[family]).some((source) => source.route !== "sample"));
  const mine = rows.filter((row) => row.id.startsWith(SAMPLE_PREFIX)), own = rows.filter((row) => !row.id.startsWith(SAMPLE_PREFIX));
  const [all, without] = [[...own, ...mine], own].map((some) => pickTargets(some, asOf, fiscalYearStartMonth)) as [ReturnType<typeof pickTargets<(typeof rows)[number]>>, ReturnType<typeof pickTargets<(typeof rows)[number]>>];
  const picked = ids.flatMap((id) => (real(id) ? without : all).get(id) ?? []);
  if (picked.length === 0) return [];

  const periods: Period[] = [...new Set(picked.map(({ period }) => period.from))].map((from) => ({ from, to: asOf }));
  const numbers = await readAll(ctx, setup, picked.map(({ id }) => id), periods);
  return picked.map(({ id, fact, goal: { amount: goal }, period }): Target => {
    const { value, sample, definition: { title, unit }, notes } = numbers.get(id)![periods.findIndex(({ from }) => from === period.from)]!;
    const whole = spanOf(period, timeZone), end = Math.min(spanOf({ from: asOf, to: asOf }, timeZone).to, ctx.now.getTime());
    const passed = Math.min(1, Math.max(0, (end - whole.from) / (whole.to - whole.from)));
    const word = wordFor(period, fiscalYearStartMonth);
    return {
      id, title, factKey: fact.key, period, goal, value, share: value === null ? null : value / goal, passed,
      label: word === "month" ? MONTH.format(new Date(period.from)) : `${formatDay(period.from)} to ${formatDay(period.to)}`,
      say: sayTarget({ goal, value, passed, word, write: (one) => formatValue(one, unit, currency) }),
      sample,
      // That it isn't over is said by how much of it has passed.
      notes: notes.filter((note) => note !== NOT_OVER),
    };
  });
}
