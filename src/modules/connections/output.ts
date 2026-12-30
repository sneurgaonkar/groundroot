import { z } from "zod";
import { toolView } from "../../core/contract.ts";

export const output = z.object({ tools: z.array(toolView) });
export type Body = z.output<typeof output>;
export type ToolShown = Body["tools"][number];
export type Connection = NonNullable<ToolShown["connection"]>;
export type KeyHelp = NonNullable<ToolShown["routes"][number]["needsKey"]>;
