import { z } from "zod";
import { numberCard, periodView } from "../../core/contract.ts";
import { sources, moduleRuns } from "../../db/schema.ts";

const instant = z.iso.datetime();

export const output = z.object({
  /** Last week's few numbers that matter. Empty until a tool brings some. */
  numbers: z.object({ period: periodView, cards: z.array(numberCard) }),
  waiting: z.object({
    draftFacts: z.number(),
    connections: z.array(z.object({ id: z.string(), label: z.string() })),
    /** Only owners may see problems and the first steps. */
    problems: z.number().nullable(),
  }),
  firstSteps: z.object({ crm: z.boolean(), definitions: z.boolean(), people: z.boolean() }).nullable(),
  sources: z.array(z.object({ id: z.string(), label: z.string(), route: z.enum(sources.route.enumValues), status: z.enum(sources.status.enumValues), lastOkAt: instant.nullable() })),
  openDecisions: z.object({ total: z.number(), newest: z.array(z.object({ id: z.string(), question: z.string(), askedAt: instant })) }),
  changes: z.array(z.object({ id: z.string(), title: z.string(), kind: z.string(), channel: z.string().nullable(), happenedOn: z.iso.date() })),
  runs: z.array(z.object({ id: z.string(), module: z.string(), started: instant, status: z.enum(moduleRuns.status.enumValues), errorPlain: z.string().nullable() })),
  /** How many rows are stored. Plain counts, not metrics: those come from src/metrics. */
  stored: z.array(z.object({ kind: z.enum(["companies", "leads", "deals", "calls", "meetings", "campaigns"]), rows: z.number() })),
});
export type Body = z.output<typeof output>;
