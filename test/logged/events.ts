// What each route in src/core/api/events.ts leaves in the activity log: the actions, or why there are none.
export const eventsLogged: Record<string, string[] | string> = {
  loadEventList: ["event.load"], clearEvent: ["event.clear"], keepEventLists: ["event.keep"], draftForGroup: ["draft.create"],
};
