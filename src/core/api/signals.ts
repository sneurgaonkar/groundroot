// Signals: watched pages and accounts that got active. Part of the agreement in ../contract.ts.
export const signalsApi = {} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const signalsActions: Record<string, [done: string, tried: string]> = {};
