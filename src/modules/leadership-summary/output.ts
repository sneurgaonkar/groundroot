import { z } from "zod";
import { summaryView } from "../../core/api/leadership.ts";

const status = z.enum(["draft", "approved"]);
export const output = z.object({
  summary: summaryView.nullable(),
  /** This is the newest one there is. */
  newest: z.boolean(),
  making: z.object({ running: z.boolean(), error: z.object({ what: z.string(), next: z.string() }).nullable() }),
  ai: z.enum(["on", "off", "limit"]),
  /** The one that can be made now. */
  month: z.object({ label: z.string(), has: status.nullable() }),
  others: z.array(z.object({ id: z.string(), label: z.string(), status, version: z.number() })),
});
export type Body = z.output<typeof output>;
