// What each route in src/core/api/calls.ts leaves in the activity log: the actions, or why there are none.
export const callsLogged: Record<string, string[] | string> = {
  confirmConsent: ["calls.consent"], withdrawConsent: ["calls.consent_withdraw"], keepCalls: ["calls.keep"],
  previewCall: "only reads the file, and saves nothing",
  findCompanies: "only reads, and has a company's name in its body",
  saveCall: ["call.upload"], matchCall: ["call.match"], setCustomers: ["call.customers"], deleteCall: ["call.delete"], writeUpCall: ["call.write_up"],
};
