import type { z } from "zod";
import { cleanupBody } from "../../cleanup/shapes.ts";

export const output = cleanupBody;
export type Body = z.output<typeof output>;
