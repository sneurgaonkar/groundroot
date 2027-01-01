// Write: recipes and drafts. Part of the agreement in ../contract.ts.
import { z } from "zod";
import { recipeSchema } from "../../recipes/format.ts";
import { studioActions, studioApi } from "./studio.ts";

const id = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
const instant = z.iso.datetime();
const ok = z.object({ ok: z.literal(true) });
/** The file name of ours, and "own-" and a short name for one that an owner added. */
export const recipeName = z.string().regex(/^[a-z][a-z0-9-]{0,59}$/, "Use a title with at least one letter.");
export const MOST_TEXT = 20_000;
const title = z.string().trim().min(1, "Give the draft a name.").max(120, "Use 120 characters or fewer.");
const text = z.string().max(MOST_TEXT, "Use 20,000 characters or fewer.");
/** Which version of a draft someone saw, so that nobody overwrites what they haven't read. */
const mark = z.string().min(1).max(100);

/** "changed" is one of ours in an owner's words, and "own" is one they added. */
export const recipeView = z.object({ name: recipeName, origin: z.enum(["ours", "changed", "own"]), recipe: recipeSchema });
const link = z.object({ label: z.string(), link: z.string().startsWith("/").nullable() });
/** A sentence that states something. `why` is null when a source backs it. */
export const claimView = z.object({ text: z.string(), kind: z.enum(["number", "quote", "customer", "competitor", "comparison", "proof", "name", "story"]), why: z.string().nullable(), sources: z.array(link) });
export const draftRow = z.object({ id, title: z.string(), recipe: z.string(), status: z.enum(["draft", "approved"]), by: z.string().nullable(), savedAt: instant });
/** Topics where a wrong sentence can hurt a reader, so a person has to answer for it. */
export const AREAS = ["legal", "tax", "medical", "money"] as const;
/** The sentence, and why a person has to sign off. */
export const stopView = z.object({ area: z.enum(AREAS), text: z.string() });
export const GRADES = ["must", "should", "small"] as const;
export const commentView = z.object({ id, pass: z.enum(["filler", "machine", "buyer", "stop"]), grade: z.enum(GRADES), quote: z.string(), note: z.string(), status: z.enum(["open", "fixed", "dismissed"]) });
/** "no_buyer": no approved fact says who buys. */
export const aiPart = z.enum(["ran", "off", "limit", "failed", "no_buyer"]);
export const reviewView = z.object({
  /** false once the text isn't the one that was checked. */
  current: z.boolean(), at: instant, by: z.string().nullable(),
  /** How the AI's two parts went. The rules in code always run. */
  ai: z.object({ language: aiPart, buyer: aiPart }),
  /** More was found than is shown. */
  more: z.boolean(),
  /** Lines the AI didn't get: contact details, or a note for the team. */
  leftOut: z.boolean(),
  comments: z.array(commentView),
});
export const draftView = draftRow.extend({
  text: z.string(), mark, email: z.boolean(), check: z.array(z.string()),
  /** The rest is for people who can edit. A reader gets empty lists. */
  claims: z.array(claimView), notes: z.array(z.string()),
  material: z.object({ facts: z.array(link.extend({ text: z.string() })), quotes: z.array(z.object({ company: z.string(), text: z.string() })) }),
  versions: z.array(z.object({ title: z.string(), text: z.string(), savedAt: instant, by: z.string().nullable() })),
  stops: z.array(stopView),
  /** Who answers for exactly this text. An edit ends it. */
  signedOff: z.object({ by: z.string().nullable(), at: instant }).nullable(),
  review: reviewView.nullable(),
  /** Whose voice it is written in. `name` is null once they left, and `open` is false while their profile isn't approved. */
  voice: z.object({ name: z.string().nullable(), open: z.boolean() }).nullable(),
  topic: z.object({ id, title: z.string() }).nullable(),
});

export const LIBRARY_KINDS = ["skill", "prompt", "recipe"] as const;
/** A new file's random ID, or "ours:" and the name of a recipe that ships with the app. */
const file = z.string().regex(/^(?:[A-Za-z0-9_-]{8,64}|ours:[a-z0-9-]{1,59})$/);
const said = (max: number) => z.string().trim().min(1, "Fill this in.").max(max, `Use ${max} characters or fewer.`);
const about = { kind: z.enum(LIBRARY_KINDS), title: said(80), purpose: said(300), needs: said(300).nullable(), worksWith: z.array(said(40)).max(10, "Name 10 tools at most.") };
export const libraryRow = z.object({ ...about, id: file, status: z.enum(["waiting", "approved", "refused", "retired"]), author: z.string().nullable(), isMine: z.boolean(), savedAt: instant.nullable(), mark });
export const libraryFile = libraryRow.extend({ body: z.string() });

export const writeApi = {
  /** A file from the library: only ever text. Those that aren't approved exist for owners and their author alone. */
  libraryFile: { method: "GET", path: "/api/write/library/:id", access: ["owner", "editor", "reader"], returns: libraryFile },
  /** `id` is made on the page and `mark` is null for a new one. The file is looked through for keys and personal data first. */
  saveLibraryFile: { method: "POST", path: "/api/write/library/:id", access: ["owner", "editor"], maxBytes: 200_000, body: z.object({ ...about, body: z.string().max(40_000, "Use 40,000 characters or fewer.").refine((text) => text.trim() !== "", "Fill this in."), mark: mark.nullable() }), returns: libraryFile },
  decideLibraryFile: { method: "POST", path: "/api/write/library/:id/decide", access: ["owner"], body: z.object({ to: z.enum(["approved", "refused", "retired"]), mark }), returns: libraryFile },
  deleteLibraryFile: { method: "DELETE", path: "/api/write/library/:id", access: ["owner", "editor"], returns: ok },
  /** `id` is made on the page, so that asking twice makes one draft. "hand" lays out the outline and uses no AI. */
  createDraft: { method: "POST", path: "/api/write/drafts", access: ["owner", "editor"], body: z.object({
    id, recipe: recipeName, how: z.enum(["ai", "hand"]),
    answers: z.array(z.string().trim().max(600, "Use 600 characters or fewer.")).max(3),
    campaign: z.string().max(64).nullable(), company: z.string().trim().max(120, "Use 120 characters or fewer.").nullable(),
    /** One of the person's saved answers from Ask, or an answer in one of their chats, as material. */
    answer: z.string().max(64).nullable(),
    /** A person with an approved voice profile. */
    voice: z.string().max(64).nullable().default(null),
    /** A topic from the list, which the draft is then linked to. */
    topic: z.string().max(64).nullable().default(null),
  }), returns: draftView },
  /** Readers get only drafts that someone marked ready. */
  draft: { method: "GET", path: "/api/write/drafts/:id", access: ["owner", "editor", "reader"], returns: draftView },
  saveDraft: { method: "POST", path: "/api/write/drafts/:id", access: ["owner", "editor"], body: z.object({ title, text, mark }), returns: draftView },
  /** Looks for claims without a source. It uses no AI and saves nothing. */
  checkDraft: { method: "POST", path: "/api/write/drafts/:id/check", access: ["owner", "editor"], body: z.object({ text }), returns: z.object({ claims: z.array(claimView), stops: z.array(stopView) }) },
  /** Refused while a claim has no source, or while a legal, tax, medical or money topic has no sign-off. */
  readyDraft: { method: "POST", path: "/api/write/drafts/:id/ready", access: ["owner", "editor"], body: z.object({ ready: z.boolean(), mark }), returns: draftView },
  /** A person takes responsibility for this version of the text. */
  signOffDraft: { method: "POST", path: "/api/write/drafts/:id/sign-off", access: ["owner", "editor"], body: z.object({ mark }), returns: draftView },
  /** The quality check of the saved text. */
  reviewDraft: { method: "POST", path: "/api/write/drafts/:id/review", access: ["owner", "editor"], body: z.object({ mark }), returns: draftView },
  decideComment: { method: "POST", path: "/api/write/drafts/:id/comments/:comment", access: ["owner", "editor"], body: z.object({ status: commentView.shape.status }), returns: draftView },
  /** `as` is "md" or "txt". */
  exportDraft: { method: "GET", path: "/api/write/drafts/:id/export/:as", access: ["owner", "editor"], returns: "file" },
  /** The words for a mail that the person sends, or doesn't, in their own mail program. Only for a ready draft, looked through again. It names no address. */
  handOverDraft: { method: "POST", path: "/api/write/drafts/:id/hand-over", access: ["owner", "editor"], body: z.object({ mark, subject: z.number().int().min(0).nullable(), part: z.number().int().min(0).nullable() }), returns: z.object({ subject: z.string(), text: z.string() }) },
  deleteDraft: { method: "DELETE", path: "/api/write/drafts/:id", access: ["owner", "editor"], returns: ok },
  /** `add` is true for a new one, which must not replace another. */
  saveRecipe: { method: "POST", path: "/api/write/recipes/:name", access: ["owner"], body: z.object({ recipe: recipeSchema, add: z.boolean() }), returns: recipeView },
  /** Back to the original, or gone if an owner added it. */
  resetRecipe: { method: "DELETE", path: "/api/write/recipes/:name", access: ["owner"], returns: ok },
  ...studioApi,
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const writeActions: Record<string, [done: string, tried: string]> = {
  "draft.create": ["Started a draft in Write", "start a draft in Write"],
  "draft.save": ["Saved a draft in Write", "save a draft in Write"],
  "draft.ready": ["Marked a draft ready for readers", "mark a draft ready for readers"],
  "draft.unready": ["Hid a draft from readers", "hide a draft from readers"],
  "draft.sign_off": ["Signed off a draft in Write", "sign off a draft in Write"],
  "draft.review": ["Ran the quality check on a draft", "run the quality check on a draft"],
  "draft.comment": ["Answered a comment on a draft", "answer a comment on a draft"],
  "draft.export": ["Downloaded a draft", "download a draft"],
  "draft.hand_over": ["Handed a draft over to a mail program", "hand a draft over to a mail program"],
  "draft.delete": ["Deleted a draft in Write", "delete a draft in Write"],
  "library.add": ["Added a file to the library", "add a file to the library"],
  "library.edit": ["Changed a file in the library", "change a file in the library"],
  "library.approve": ["Approved a file in the library", "approve a file in the library"],
  "library.refuse": ["Refused a file for the library", "refuse a file for the library"],
  "library.retire": ["Took a file out of the library", "take a file out of the library"],
  "library.delete": ["Deleted a file from the library", "delete a file from the library"],
  "recipe.save": ["Changed a recipe", "change a recipe"],
  "recipe.reset": ["Put back or deleted a recipe", "put back or delete a recipe"],
  ...studioActions,
};
