import type { z } from "zod";
import { voicesView } from "../../core/api/voices.ts";

export const output = voicesView;
export type Body = z.output<typeof output>;
