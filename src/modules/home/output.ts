import { z } from "zod";
import { numberCard, periodView, standoutsView } from "../../core/contract.ts";
import { moduleRuns } from "../../db/schema.ts";

const instant = z.iso.datetime();

export const output = z.object({
  /** Nothing is connected, noted or waiting: the first visit to a new install. */
  empty: z.boolean(),
  /** Last week, and what in it is unusual among all the numbers. */
  standouts: standoutsView,
  /** The few numbers that matter most. Empty until a tool brings some. */
  numbers: z.object({ period: periodView, cards: z.array(numberCard) }),
  /** A reader can't act on any of this, so for them it is empty. */
  waiting: z.object({
    draftFacts: z.number(),
    /** What may have to change in the Brain, and nobody has decided about yet. */
    suggestions: z.number(),
    /** The newest weekly review that nobody has approved yet. */
    review: z.object({ id: z.string(), from: z.iso.date(), to: z.iso.date() }).nullable(),
    /** Tomorrow's meetings with a company we know. */
    meetings: z.object({ day: z.iso.date(), meetings: z.number() }).nullable(),
    questions: z.object({ total: z.number(), newest: z.string().nullable() }),
    connections: z.array(z.object({ id: z.string(), label: z.string() })),
    /** Changes on watched pages that nobody has shared or dismissed. */
    signals: z.number(),
    /** Planned campaigns whose first day is within a week, or already past. */
    campaigns: z.number(),
    /** Only owners may see problems and the first steps. */
    problems: z.number().nullable(),
  }),
  firstSteps: z.object({ crm: z.boolean(), definitions: z.boolean(), people: z.boolean() }).nullable(),
  changes: z.array(z.object({ id: z.string(), title: z.string(), kind: z.string(), channel: z.string().nullable(), happenedOn: z.iso.date() })),
  /** The last run of each module that is still going or didn't finish well. */
  runs: z.array(z.object({ id: z.string(), module: z.string(), started: instant, status: z.enum(moduleRuns.status.enumValues), errorPlain: z.string().nullable() })),
});
export type Body = z.output<typeof output>;
