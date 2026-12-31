import { z } from "zod";
import { linkState } from "../../core/api/links.ts";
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

const sitePage = z.object({ url: z.string(), title: z.string().nullable() });
/** The page "Internal links". A reader gets the approved ones. */
export const links = z.object({
  page: z.literal("links"), canEdit: z.boolean(), ai: z.enum(["on", "off", "limit"]).nullable(),
  /** Made-up ones, because no page of your own website is known yet. */
  sample: z.boolean(),
  /** How far the look over the website is. See src/metrics/links.ts. */
  round: z.object({ startedAt: z.iso.datetime().nullable(), pages: z.number(), done: z.number(), left: z.number(), later: z.number(), failed: z.number(), refused: z.number(), unanswered: z.number(), cut: z.number(), /** Not read yet, so nothing can lead to them. */ untitled: z.number() }),
  links: z.array(z.object({
    id: z.string(), from: sitePage, to: sitePage, phrase: z.string(), sentence: z.string(), state: linkState, by: z.string().nullable(), at: z.iso.datetime().nullable(),
    /** For an approved one, as of the last look at its page. "gone": the words aren't there any more. */
    onSite: z.enum(["there", "not_yet", "gone"]).nullable(),
  })),
});
export type LinksBody = z.output<typeof links>;

export const output = z.union([library, links, main]);
