import { z } from "zod";
import { draftRow, libraryRow, recipeView } from "../../core/api/write.ts";

export const main = z.object({
  canEdit: z.boolean(),
  ai: z.enum(["on", "off", "limit"]),
  recipes: z.array(recipeView),
  drafts: z.array(draftRow),
  /** To pick from, for recipes that use one. The ended ones too, because a follow-up comes after the event. */
  campaigns: z.array(z.object({ id: z.string(), name: z.string(), ended: z.boolean() })),
});
export type Body = z.output<typeof main>;
export const library = z.object({ page: z.literal("library"), canEdit: z.boolean(), files: z.array(libraryRow), /** The recipes that ship with the app. */ ours: z.array(z.object({ id: z.string(), title: z.string(), purpose: z.string() })) });
export type Library = z.output<typeof library>;
export const output = z.union([library, main]);
