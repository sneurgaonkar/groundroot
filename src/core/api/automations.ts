// Automations: one trigger joined to one action. Part of the agreement in ../contract.ts.
export const automationsApi = {} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const automationsActions: Record<string, [done: string, tried: string]> = {};
