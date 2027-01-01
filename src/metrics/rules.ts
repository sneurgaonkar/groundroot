// The settings in an approved fact that numbers can follow. The Brain refuses
// anything else when a fact is saved, and definitions.ts falls back with a
// note. Both use these shapes, in the browser too, so only Zod belongs here.
import { z } from "zod";

export const RULES = {
  "definition.lead": z.strictObject({ crm_field: z.literal("createdate").optional(), leave_out: z.enum(["imports", "nothing"]) }),
  "definition.qualified_lead": z.strictObject({ crm_field: z.literal("lifecycle_stage"), equals: z.literal("sales_qualified") }),
  "definition.won": z.strictObject({ crm_field: z.literal("deal_stage"), equals: z.string().regex(/^closed won$/i) }),
  "definition.lost": z.strictObject({ crm_field: z.literal("deal_stage"), equals: z.string().regex(/^closed lost$/i) }),
  "definition.brand_search_terms": z.strictObject({ contains: z.array(z.string().trim().min(1).max(100)).min(1).max(20) }),
  /** When something counts as a follow-up. See followups.ts. */
  "definition.follow_up": z.strictObject({ reply_business_days: z.number().int().min(1).max(20), meeting_business_days: z.number().int().min(1).max(20), quiet_days: z.number().int().min(2).max(90),
    /** Working hours until a new lead has waited too long. Facts from before this was asked don't have it. */
    lead_hours: z.number().int().min(1).max(80).optional() }),
} as const;
