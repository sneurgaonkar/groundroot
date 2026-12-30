import { z } from "zod";

/** Nothing: what is on these pages depends on who asks, so each page asks for it itself, through src/core/api/followups.ts. */
export const output = z.object({});
export type Body = z.output<typeof output>;
