import type { z } from "zod";
import { automationsBody } from "../../automations/shapes.ts";

export const output = automationsBody;
export type Body = z.output<typeof output>;
