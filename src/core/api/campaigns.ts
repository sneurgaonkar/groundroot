// Campaigns, tagged links and the launch list. Part of the agreement in ../contract.ts.
import { z } from "zod";
import { CHANNELS } from "../../connectors/channel-names.ts";

/** Where a tagged link can go. src/campaigns/links.ts has the words for each: they aren't here, because sign-in loads this file. */
export const PLACE_IDS = ["linkedin_ad", "google_ad", "bing_ad", "facebook_ad", "instagram_ad", "email", "linkedin_post", "facebook_post", "instagram_post", "event", "partner", "print"] as const;
export const LONGEST_TAG = 100;

const EDIT = ["owner", "editor"] as const;
const id = z.string().min(1).max(64);
const ok = z.object({ ok: z.literal(true) });
const day = z.iso.date("Pick a day.");
/** What someone typed, or null for nothing. */
const words = (most: number) => z.string().trim().max(most, `Use ${most} characters or fewer.`).transform((text) => text || null).nullable();

/** "Import" is how contacts got in, not somewhere to run a campaign. */
export const COLD_EMAIL = "Cold email";
/** Nobody can tell a cold email by where a lead came from, so it is a channel for plans only. */
export const CAMPAIGN_CHANNELS = [...CHANNELS.filter((channel) => channel !== "Import" && channel !== "Direct" && channel !== "AI assistants"), COLD_EMAIL] as const;
const channel = z.enum(CAMPAIGN_CHANNELS, "Pick a channel from the list.");
/** What people may note by hand. The weekly review reads these to say what else happened that week. */
export const CHANGE_KINDS = ["website", "price", "product", "sales", "email", "event", "campaign", "press", "other"] as const;

export const campaignPlan = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(100, "Use 100 characters or fewer."),
  goal: words(300), audience: words(300), channel,
  startsOn: day.nullable(), endsOn: day.nullable(),
  /** In whole cents. */
  budget: z.number("Enter an amount, such as 5000.").int().min(0, "Enter zero or more.").max(1_000_000_000_00, "That is more than we can save.").nullable(),
  /** Empty means: make one from the name. */
  linkTag: z.string().trim().max(LONGEST_TAG, `Use ${LONGEST_TAG} characters or fewer.`),
  ownerId: id.nullable(),
  /** The rest may be left out, by a page from before they were here. Then what is saved stays. */
  plannedLeads: z.number("Enter a whole number, such as 40.").int("Enter a whole number, such as 40.").min(0, "Enter zero or more.").max(1_000_000, "That is more than we can save.").nullable().optional(),
  /** Other names that the same campaign goes by in the tools. */
  matchRules: z.array(z.string().trim().min(1).max(200, "Use 200 characters or fewer for each name.")).max(20, "Use 20 names or fewer.").optional(),
  formIds: z.array(id).max(50, "Pick 50 forms or fewer.").optional(),
});

const known = { value: z.number().nullable(), say: z.string() }, share = z.number().nullable();
/** One campaign from the ad to the deal. `person` is null for readers, who see no contacts' names. */
const campaignReport = z.object({
  id, name: z.string(), currency: z.string(),
  plan: z.array(z.object({ id: z.enum(["spend", "leads", "cost", "time"]), title: z.string(), unit: z.enum(["money", "count", "rate", "days"]), planned: z.number().nullable(), share, ...known })),
  steps: z.array(z.object({ id: z.enum(["clicks", "visits", "form", "people", "talked", "demo", "deal", "won"]), title: z.string(), share, ...known })),
  waiting: z.object({ total: z.number(), rows: z.array(z.object({ id, company: z.string().nullable(), employees: z.number().nullable(), segment: z.string().nullable(), person: z.string().nullable(), since: z.iso.date(), days: z.number() })) }).nullable(),
  waitingSay: z.string(), sizes: z.array(z.object({ label: z.string(), people: z.number() })),
  deals: z.object({ total: z.number(), open: z.number(), won: z.number(), rows: z.array(z.object({ id, name: z.string(), company: z.string().nullable(), stage: z.string(), state: z.enum(["open", "won", "lost"]), amount: z.number().nullable(), currency: z.string(), on: z.iso.date() })) }).nullable(),
  /** Steps that only some campaigns have, counted from the files that someone loaded for them. */
  more: z.array(z.object({ id: z.enum(["emails", "event"]), title: z.string(), note: z.string(), rows: z.array(z.object({ id: z.string(), title: z.string(), unit: z.enum(["count", "money"]), ...known })) })),
  notes: z.array(z.string()), asOf: z.iso.datetime().nullable(), late: z.boolean(),
});

export const campaignsApi = {
  /** Counted fresh each time. */
  campaignReport: { method: "GET", path: "/api/campaigns/:id/report", access: ["owner", "editor", "reader"], returns: campaignReport },
  addCampaign: { method: "POST", path: "/api/campaigns", access: EDIT, body: campaignPlan, returns: z.object({ id }) },
  /** `seen` is the version that was open. */
  editCampaign: { method: "PATCH", path: "/api/campaigns/:id", access: EDIT, body: campaignPlan.extend({ seen: z.number() }), returns: ok },
  /** Starts, pauses or ends it, and notes that for the weekly review. */
  moveCampaign: { method: "POST", path: "/api/campaigns/:id/status", access: EDIT, body: z.object({ to: z.enum(["running", "paused", "ended"]), on: day }), returns: ok },
  deleteCampaign: { method: "DELETE", path: "/api/campaigns/:id", access: EDIT, returns: ok },
  /** Without text it adds our starting list. */
  addStep: { method: "POST", path: "/api/campaigns/:id/steps", access: EDIT, body: z.object({ text: z.string().trim().min(1, "Type what has to be done.").max(200, "Use 200 characters or fewer.").nullable() }), returns: ok },
  tickStep: { method: "PATCH", path: "/api/campaigns/:id/steps/:step", access: EDIT, body: z.object({ done: z.boolean() }), returns: ok },
  removeStep: { method: "DELETE", path: "/api/campaigns/:id/steps/:step", access: EDIT, returns: ok },
  addLink: { method: "POST", path: "/api/campaigns/:id/links", access: EDIT, body: z.object({ address: z.string().trim().min(1, "Enter the page's address.").max(1500, "Use 1,500 characters or fewer."), place: z.enum(PLACE_IDS, "Pick a place from the list.") }), returns: z.object({ url: z.string() }) },
  removeLink: { method: "DELETE", path: "/api/campaigns/:id/links/:link", access: EDIT, returns: ok },
  /** Plans a campaign that an ad tool already reports. */
  adoptCampaign: { method: "POST", path: "/api/campaigns/adopt", access: EDIT, body: z.object({ label: z.string().min(1).max(1000), platform: z.string().min(1).max(200) }), returns: z.object({ id }) },
  logChange: { method: "POST", path: "/api/changes", access: EDIT, body: z.object({ kind: z.enum(CHANGE_KINDS, "Pick one from the list."), title: z.string().trim().min(1, "Say what changed.").max(200, "Use 200 characters or fewer."), happenedOn: day, channel: channel.nullable() }), returns: z.object({ id }) },
  removeChange: { method: "DELETE", path: "/api/changes/:id", access: EDIT, returns: ok },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const campaignsActions: Record<string, [done: string, tried: string]> = {
  "campaign.add": ["Added a campaign", "add a campaign"],
  "campaign.edit": ["Edited a campaign", "edit a campaign"],
  "campaign.move": ["Started, paused or ended a campaign", "start, pause or end a campaign"],
  "campaign.delete": ["Deleted a campaign", "delete a campaign"],
  "campaign.checklist": ["Changed a campaign's launch list", "change a campaign's launch list"],
  "campaign.link": ["Added or removed a tagged link", "add or remove a tagged link"],
  "change.log": ["Noted a change", "note a change"],
  "change.remove": ["Removed a noted change", "remove a noted change"],
};
