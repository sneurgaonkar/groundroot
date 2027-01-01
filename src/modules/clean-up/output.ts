import { z } from "zod";
import { automation } from "../../automations/shapes.ts";
import { cleanupBody } from "../../cleanup/shapes.ts";

export const output = cleanupBody.extend({
  automations: z.array(automation),
  /** Slack or Teams is connected, so a note has somewhere to go. */
  slack: z.boolean(),
  currency: z.string(),
});
export type Body = z.output<typeof output>;
