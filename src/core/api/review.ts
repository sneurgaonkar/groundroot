// The weekly review, its reasons and its private links. Part of the agreement in ../contract.ts.
export const reviewApi = {} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const reviewActions: Record<string, [done: string, tried: string]> = {};
