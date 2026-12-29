import { z } from "zod";
import { sources, moduleRuns } from "../../db/schema.ts";

const instant = z.iso.datetime();

export const output = z.object({
  sources: z.array(z.object({ id: z.string(), label: z.string(), route: z.enum(sources.route.enumValues), status: z.enum(sources.status.enumValues), lastOkAt: instant.nullable() })),
  openDecisions: z.object({ total: z.number(), newest: z.array(z.object({ id: z.string(), question: z.string(), askedAt: instant })) }),
  changes: z.array(z.object({ id: z.string(), title: z.string(), kind: z.string(), channel: z.string().nullable(), happenedOn: z.iso.date() })),
  runs: z.array(z.object({ id: z.string(), module: z.string(), started: instant, status: z.enum(moduleRuns.status.enumValues), errorPlain: z.string().nullable() })),
  /** How many rows are stored. Plain counts, not metrics: those come from src/metrics. */
  stored: z.array(z.object({ kind: z.enum(["companies", "leads", "deals", "calls", "meetings", "campaigns"]), rows: z.number() })),
});
export type Body = z.output<typeof output>;
