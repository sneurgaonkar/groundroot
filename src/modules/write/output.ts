import { z } from "zod";
import { linkState } from "../../core/api/links.ts";
import { TOPIC_STATES, voiceFields } from "../../core/api/studio.ts";
import { draftRow, libraryRow, recipeView } from "../../core/api/write.ts";

export const main = z.object({
  canEdit: z.boolean(),
  ai: z.enum(["on", "off", "limit"]),
  recipes: z.array(recipeView),
  drafts: z.array(draftRow),
  /** To pick from, for recipes that use one. The ended ones too, because a follow-up comes after the event. */
  campaigns: z.array(z.object({ id: z.string(), name: z.string(), ended: z.boolean() })),
  /** People with an approved voice profile. */
  voices: z.array(z.object({ id: z.string(), name: z.string() })),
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

const repeats = z.object({ title: z.string(), url: z.string() }).nullable();
const idea = z.object({
  origin: z.enum(["search", "question"]), ref: z.string(), title: z.string(), repeats,
  gap: z.object({ kind: z.enum(["next_page", "rarely_clicked"]), query: z.string(), page: z.string(), seen: z.number().nullable(), clicks: z.number(), place: z.number() }).nullable(),
});
const named = z.object({ id: z.string(), name: z.string() });
export const topics = z.object({
  page: z.literal("topics"),
  topics: z.array(z.object({
    id: z.string(), title: z.string(), brief: z.string().nullable(), status: z.enum(TOPIC_STATES), origin: z.enum(["search", "question", "person"]), dueOn: z.string().nullable(), late: z.boolean(),
    owner: named.nullable(), draft: z.object({ id: z.string(), title: z.string() }).nullable(), repeats, mark: z.string(),
  })),
  people: z.array(named),
  /** Null without any search numbers. */
  search: z.object({ ideas: z.array(idea), more: z.number(), sample: z.boolean(), notes: z.array(z.string()), period: z.object({ from: z.string(), to: z.string() }) }).nullable(),
  questions: z.object({ ideas: z.array(idea), more: z.number() }),
  /** How many of the website's pages a topic was compared with. */
  pages: z.number(),
});
export type Topics = z.output<typeof topics>;
export const voice = z.object({
  page: z.literal("voice"),
  mine: voiceFields.extend({ approvedAt: z.iso.datetime().nullable(), mark: z.string() }).nullable(),
  /** Names of others who can be written for. Empty for a reader. */
  others: z.array(z.string()),
});
export type VoiceBody = z.output<typeof voice>;
export const output = z.union([library, links, topics, voice, main]);
