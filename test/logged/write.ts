// What each route in src/core/api/write.ts leaves in the activity log: the actions, or why there are none.
export const writeLogged: Record<string, string[] | string> = {
  createDraft: ["draft.create"], saveDraft: ["draft.save"], readyDraft: ["draft.ready", "draft.unready"], deleteDraft: ["draft.delete"],
  checkDraft: "it only compares a text with the facts, and saves nothing",
  saveLibraryFile: ["library.add", "library.edit"], decideLibraryFile: ["library.approve", "library.refuse", "library.retire"], deleteLibraryFile: ["library.delete"],
  saveRecipe: ["recipe.save"], resetRecipe: ["recipe.reset"],
};
