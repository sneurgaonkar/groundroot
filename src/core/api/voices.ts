// Voices: calls, quotes and their search. Part of the agreement in ../contract.ts.
export const voicesApi = {} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const voicesActions: Record<string, [done: string, tried: string]> = {};
