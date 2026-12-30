// Write: recipes and drafts. Part of the agreement in ../contract.ts.
export const writeApi = {} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const writeActions: Record<string, [done: string, tried: string]> = {};
