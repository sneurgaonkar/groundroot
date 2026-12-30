import { z } from "zod";
import { draftRow, recipeView } from "../../core/api/write.ts";

export const output = z.object({
  canEdit: z.boolean(),
  ai: z.enum(["on", "off", "limit"]),
  recipes: z.array(recipeView),
  drafts: z.array(draftRow),
  /** To pick from, for recipes that use one. The ended ones too, because a follow-up comes after the event. */
  campaigns: z.array(z.object({ id: z.string(), name: z.string(), ended: z.boolean() })),
});
export type Body = z.output<typeof output>;
