import { z } from "zod";
import { platformView, toolView } from "../../core/contract.ts";

export const output = z.object({ platform: platformView, tools: z.array(toolView) });
export type Body = z.output<typeof output>;
export type ToolShown = Body["tools"][number];
export type Connection = NonNullable<ToolShown["connection"]>;
