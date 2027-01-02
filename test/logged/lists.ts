// What each route in src/core/api/lists.ts leaves in the activity log: the actions, or why there are none.
export const listsLogged: Record<string, string[] | string> = {
  checkList: ["list.check"], deleteList: ["list.delete"], cleanList: ["list.download"], takenOutList: ["list.download"],
};
