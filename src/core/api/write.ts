// Write: recipes and drafts. Part of the agreement in ../contract.ts.
import { z } from "zod";
import { recipeSchema } from "../../recipes/format.ts";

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
export const claimView = z.object({ text: z.string(), kind: z.enum(["number", "quote", "customer", "competitor", "comparison", "proof", "name"]), why: z.string().nullable(), sources: z.array(link) });
export const draftRow = z.object({ id, title: z.string(), recipe: z.string(), status: z.enum(["draft", "approved"]), by: z.string().nullable(), savedAt: instant });
export const draftView = draftRow.extend({
  text: z.string(), mark, email: z.boolean(), check: z.array(z.string()),
  /** The rest is for people who can edit. A reader gets empty lists. */
  claims: z.array(claimView), notes: z.array(z.string()),
  material: z.object({ facts: z.array(link.extend({ text: z.string() })), quotes: z.array(z.object({ company: z.string(), text: z.string() })) }),
  versions: z.array(z.object({ title: z.string(), text: z.string(), savedAt: instant, by: z.string().nullable() })),
});

export const writeApi = {
  /** `id` is made on the page, so that asking twice makes one draft. "hand" lays out the outline and uses no AI. */
  createDraft: { method: "POST", path: "/api/write/drafts", access: ["owner", "editor"], body: z.object({
    id, recipe: recipeName, how: z.enum(["ai", "hand"]),
    answers: z.array(z.string().trim().max(600, "Use 600 characters or fewer.")).max(3),
    campaign: z.string().max(64).nullable(), company: z.string().trim().max(120, "Use 120 characters or fewer.").nullable(),
    /** One of the person's saved answers from Ask, or an answer in one of their chats, as material. */
    answer: z.string().max(64).nullable(),
  }), returns: draftView },
  /** Readers get only drafts that someone marked ready. */
  draft: { method: "GET", path: "/api/write/drafts/:id", access: ["owner", "editor", "reader"], returns: draftView },
  saveDraft: { method: "POST", path: "/api/write/drafts/:id", access: ["owner", "editor"], body: z.object({ title, text, mark }), returns: draftView },
  /** Looks for claims without a source. It uses no AI and saves nothing. */
  checkDraft: { method: "POST", path: "/api/write/drafts/:id/check", access: ["owner", "editor"], body: z.object({ text }), returns: z.object({ claims: z.array(claimView) }) },
  /** `open` is how many claims without a source the person was shown. */
  readyDraft: { method: "POST", path: "/api/write/drafts/:id/ready", access: ["owner", "editor"], body: z.object({ ready: z.boolean(), mark, open: z.number().int().min(0) }), returns: draftView },
  deleteDraft: { method: "DELETE", path: "/api/write/drafts/:id", access: ["owner", "editor"], returns: ok },
  /** `add` is true for a new one, which must not replace another. */
  saveRecipe: { method: "POST", path: "/api/write/recipes/:name", access: ["owner"], body: z.object({ recipe: recipeSchema, add: z.boolean() }), returns: recipeView },
  /** Back to the original, or gone if an owner added it. */
  resetRecipe: { method: "DELETE", path: "/api/write/recipes/:name", access: ["owner"], returns: ok },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const writeActions: Record<string, [done: string, tried: string]> = {
  "draft.create": ["Started a draft in Write", "start a draft in Write"],
  "draft.save": ["Saved a draft in Write", "save a draft in Write"],
  "draft.ready": ["Marked a draft ready for readers", "mark a draft ready for readers"],
  "draft.unready": ["Hid a draft from readers", "hide a draft from readers"],
  "draft.delete": ["Deleted a draft in Write", "delete a draft in Write"],
  "recipe.save": ["Changed a recipe", "change a recipe"],
  "recipe.reset": ["Put back or deleted a recipe", "put back or delete a recipe"],
};
