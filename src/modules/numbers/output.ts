import type { z } from "zod";
import { numbersBoard } from "../../core/contract.ts";

/** The same shape as /api/numbers, which answers when another period is picked. */
export const output = numbersBoard;
export type Body = z.output<typeof output>;
