import type { z } from "zod";
import { numbersBoard, presetName } from "../../core/contract.ts";

/** The same shape as /api/numbers, which answers when another period is picked, and which period this is. Null: days of someone's own choice. */
export const output = numbersBoard.extend({ preset: presetName.nullable() });
export type Body = z.output<typeof output>;
