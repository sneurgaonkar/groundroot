import { z } from "zod";
import { reportId, savedReport } from "../../core/api/reports.ts";

export const output = z.discriminatedUnion("page", [
  /** The module's own page: the main point of each report. */
  z.object({ page: z.literal("all"), reports: z.array(z.object({ report: reportId, main: z.string(), period: z.object({ from: z.iso.date(), to: z.iso.date() }) })) }),
  ...reportId.options.map((name) => savedReport.extend({ page: z.literal(name) })),
]);
export type Body = z.output<typeof output>;
