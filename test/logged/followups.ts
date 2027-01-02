// What each route in src/core/api/followups.ts leaves in the activity log: the actions, or why there are none.
export const followupsLogged: Record<string, string[] | string> = {
  markFollowup: ["followup.done", "followup.snooze"], unmarkFollowup: ["followup.undo"], linkOwner: ["followup.link"],
  saveRoutingRule: ["routing.save"], removeRoutingRule: ["routing.remove"], orderRoutingRules: ["routing.order"], draftReopen: ["followup.draft"],
};
