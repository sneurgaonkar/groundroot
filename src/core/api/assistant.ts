// Personal keys, and the read-only address for someone's own AI assistant. Part of the agreement in ../contract.ts.
export const assistantApi = {} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const assistantActions: Record<string, [done: string, tried: string]> = {};
