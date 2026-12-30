import { z } from "zod";
import { readyQuestion } from "../../core/contract.ts";

export const output = z.object({
  ai: z.enum(["on", "off", "limit"]),
  /** Only questions whose data is here. */
  examples: z.array(z.string()),
  ready: z.array(z.object({ id: readyQuestion, label: z.string() })),
});
export type Body = z.output<typeof output>;
