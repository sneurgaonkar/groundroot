// What each route in src/core/api/leadership.ts leaves in the activity log: the actions, or why there are none.
export const leadershipLogged: Record<string, string[] | string> = {
  makeSummary: ["summary.make"], editSummary: ["summary.edit"], approveSummary: ["summary.approve"], correctSummary: ["summary.correct"],
  shareSummary: ["summary.share"], endSummaryLink: ["summary.unshare"],
  sharedSummary: "only reads, and has a token in its body",
};
