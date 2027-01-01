import { z } from "zod";
import { reviewView } from "../../core/api/review.ts";

const status = z.enum(["draft", "approved"]);
export const output = z.object({
  canEdit: z.boolean(), isOwner: z.boolean(),
  review: reviewView.nullable(),
  /** This is the newest one there is. */
  newest: z.boolean(),
  /** All the others this person may open, newest week first. */
  others: z.array(z.object({ id: z.string(), label: z.string(), status, version: z.number() })),
  /** Only for owners and editors. */
  work: z.object({
    making: z.object({ running: z.boolean(), error: z.object({ what: z.string(), next: z.string() }).nullable() }),
    ai: z.enum(["on", "off", "limit"]),
    weeks: z.array(z.object({ from: z.iso.date(), label: z.string(), has: status.nullable() })),
    questions: z.array(z.object({ id: z.string(), question: z.string() })), moreQuestions: z.boolean(),
    slack: z.object({ on: z.boolean(), connected: z.boolean() }),
  }).nullable(),
});
export type Body = z.output<typeof output>;
