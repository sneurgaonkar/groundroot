// Campaigns, tagged links and the launch list. Part of the agreement in ../contract.ts.
export const campaignsApi = {} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const campaignsActions: Record<string, [done: string, tried: string]> = {};
