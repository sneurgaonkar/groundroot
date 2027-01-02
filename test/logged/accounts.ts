// What each route in src/core/api/accounts.ts account-lists.ts and news.ts leaves in the activity log: the actions, or why there are none.
export const accountsLogged: Record<string, string[] | string> = {
  saveCalendars: ["connection.choose"], uploadCalendar: ["upload.import"], makeBrief: ["brief.make"], markPromise: ["promise.done", "promise.undo"], setDealRole: ["deal.role"],
  saveAccountList: ["account_list.save"], removeAccountList: ["account_list.remove"], addToAccountList: ["account_list.add"], takeOffAccountList: ["account_list.take_off"], addFileToAccountList: ["account_list.add"],
  watchAccountList: ["account_list.watch"], dismissNews: ["company_news.dismiss"],
};
