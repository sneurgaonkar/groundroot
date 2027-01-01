import { z } from "zod";
import { campaigns } from "../../db/schema.ts";

const day = z.iso.date();
export const output = z.object({
  /** Today in the workspace's time zone. */
  today: day,
  weekStartsOn: z.number(),
  currency: z.string(),
  canEdit: z.boolean(),
  campaigns: z.array(z.object({
    id: z.string(), name: z.string(), goal: z.string().nullable(), audience: z.string().nullable(), channel: z.string(),
    startsOn: day.nullable(), endsOn: day.nullable(), budget: z.number().nullable(), currency: z.string(), linkTag: z.string().nullable(), plannedLeads: z.number().nullable(), matchRules: z.array(z.string()), formIds: z.array(z.string()),
    status: z.enum(campaigns.status.enumValues), ownerId: z.string().nullable(), owner: z.string().nullable(),
    /** null for a campaign that never had a launch list. */
    steps: z.array(z.object({ id: z.string(), text: z.string(), done: z.boolean() })).nullable(),
    links: z.array(z.object({ id: z.string(), label: z.string(), url: z.string() })),
    version: z.number(),
    result: z.object({ leads: z.number().nullable(), qualified: z.number().nullable(), spend: z.number().nullable(), costPerQualified: z.number().nullable(), notes: z.array(z.string()) }),
  })),
  /** How many older campaigns this page leaves out. */
  leftOut: z.number(),
  /** Ad campaigns that spend money and have no plan here. */
  unplanned: z.array(z.object({ label: z.string(), platform: z.string(), channel: z.string(), spend: z.number(), currency: z.string(), firstDay: day })),
  changes: z.array(z.object({ id: z.string(), kind: z.string(), title: z.string(), channel: z.string().nullable(), happenedOn: day, byHand: z.boolean() })),
  /** Who can own a campaign. Empty for readers, who can't pick one. */
  people: z.array(z.object({ id: z.string(), name: z.string() })),
  /** The CRM's forms, for whoever may edit. */
  forms: z.array(z.object({ id: z.string(), name: z.string() })),
});
export type Body = z.output<typeof output>;
