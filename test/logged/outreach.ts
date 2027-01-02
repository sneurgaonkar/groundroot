// What each route in src/core/api/outreach.ts leaves in the activity log: the actions, or why there are none.
export const outreachLogged: Record<string, string[] | string> = {
  saveSeries: ["outreach.save"], signOffSeries: ["outreach.sign_off"], outreachPeople: ["outreach.download"], outreachEmails: ["outreach.download"], loadResults: ["outreach.results"],
  writeEmail: "It changes nothing. The AI run has its own record under Runs.",
};
