// A target next to its number, as every page shows it. Part of the agreement in ../contract.ts.
import { z } from "zod";

const day = z.iso.date();
export const targetView = z.object({
  /** The number it is for, and the approved fact that holds the goal. */
  id: z.string(), title: z.string(), factKey: z.string(),
  /** All days of the target, also those to come. */
  period: z.object({ from: day, to: day }), label: z.string(),
  /** In the number's own unit. `value` is what there is so far, or null if nobody knows. */
  goal: z.number(), value: z.number().nullable(),
  /** From 0. The value as a share of the goal, and how much of the time has passed. */
  share: z.number().nullable(), passed: z.number(),
  /** The whole sentence. It says what is, and never what will be. */
  say: z.string(), /** The number is the sample company's, while a real tool brings others. */ sample: z.boolean(), notes: z.array(z.string()),
});
