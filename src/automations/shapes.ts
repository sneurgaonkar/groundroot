// What the page gets about automations. Checked before it reaches the screen.
import { z } from "zod";
import { place, REACTIONS, TRIGGERS } from "../core/api/automations.ts";

export const automation = z.object({
  id: z.string(), on: z.boolean(), by: z.string().nullable(), sentence: z.string(),
  /** null for one that this version doesn't know. It never runs. */
  rule: z.object({ when: z.enum(TRIGGERS), then: z.enum(REACTIONS), amount: z.number().nullable(), names: z.boolean(), to: place }).nullable(),
  runs: z.array(z.object({ id: z.string(), at: z.iso.datetime(), done: z.boolean().nullable(), /** It goes out with the next morning message. */ waits: z.boolean(), problem: z.object({ what: z.string(), next: z.string() }).nullable() })),
  /** Every time it acted, or tried to, in the last 90 days. */
  total: z.number(),
});
export type AutomationRow = z.output<typeof automation>;
