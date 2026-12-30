// The kinds of proposals, and which of them Groundroot can carry out itself.
export const PROPOSAL_KINDS = ["stale_deal", "late_close_date", "no_close_date", "stage_back", "duplicate_contact", "duplicate_company", "no_domain"] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];
/** Only these, because a close date can be put back exactly as it was. A merge can't, and a stage or a website sets off more in HubSpot than we can undo. */
export const WRITABLE: readonly ProposalKind[] = ["stale_deal", "late_close_date", "no_close_date"];
