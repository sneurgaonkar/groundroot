import { z } from "zod";
import { groupsView } from "../../core/api/groups.ts";
import { reportId, savedReport } from "../../core/api/reports.ts";

export const output = z.discriminatedUnion("page", [
  /** The module's own page: the main point of each report. */
  z.object({ page: z.literal("all"), reports: z.array(z.object({ report: reportId, main: z.string(), period: z.object({ from: z.iso.date(), to: z.iso.date() }) })) }),
  ...reportId.options.map((name) => savedReport.extend({ page: z.literal(name) })),
  /** Two results of a test. They are typed in, or come from two of these emails. Nothing is saved. */
  z.object({ page: z.literal("ab"), emails: z.array(z.object({ id: z.string(), name: z.string(), day: z.iso.date(), tool: z.string(), delivered: z.number(), did: z.number(), what: z.enum(["clicks", "replies"]) })) }),
  /** Pages that were launched together. One of them in full, if `?group=` names it. */
  groupsView.extend({ page: z.literal("groups") }),
]);
export type Body = z.output<typeof output>;
