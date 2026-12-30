// Accounts, calendars and meeting briefs. Part of the agreement in ../contract.ts.
export const accountsApi = {} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const accountsActions: Record<string, [done: string, tried: string]> = {};
