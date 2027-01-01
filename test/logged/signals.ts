// What each route in src/core/api/signals.ts leaves in the activity log: the actions, or why there are none.
export const signalsLogged: Record<string, string[] | string> = {
  addPage: ["signal.page_add"], checkPage: ["signal.page_check"], removePage: ["signal.page_remove"],
  settleSignal: ["signal.settle"], draftFromSignal: ["signal.fact"], hideAccount: ["signal.account"],
};
