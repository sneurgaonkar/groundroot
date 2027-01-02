// What each route in src/core/api/accounts.ts leaves in the activity log: the actions, or why there are none.
export const accountsLogged: Record<string, string[] | string> = {
  saveCalendars: ["connection.choose"], uploadCalendar: ["upload.import"], makeBrief: ["brief.make"], markPromise: ["promise.done", "promise.undo"], setDealRole: ["deal.role"],
};
