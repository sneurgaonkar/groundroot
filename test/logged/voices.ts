// What each route in src/core/api/voices.ts leaves in the activity log: the actions, or why there are none.
export const voicesLogged: Record<string, string[] | string> = {
  readCalls: ["calls.read"],
  markQuote: ["quote.safe", "quote.not_safe"],
};
