// The exact shape allowed out. Anything job.ts returns is checked against it
// before it reaches a screen, so a mistake shows an error and never raw data.
import { z } from "zod";

export const output = z.object({
  campaigns: z.array(z.object({ id: z.string(), name: z.string(), channel: z.string(), startsOn: z.string().nullable() })),
});
export type Body = z.output<typeof output>;
