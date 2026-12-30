// Clean-up: proposals, and the only changes to another tool. Part of the agreement in ../contract.ts.
export const cleanupApi = {} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const cleanupActions: Record<string, [done: string, tried: string]> = {};
