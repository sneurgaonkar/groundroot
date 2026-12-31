// Page groups: similar pages that are launched and judged together. Part of the agreement in ../contract.ts.
import { z } from "zod";

const id = z.string().min(1).max(64);
const ok = z.object({ ok: z.literal(true) });
const day = z.iso.date("Pick a day.");
const known = z.number().nullable();

/** Whole weeks after the launch. Search numbers are kept for 26. */
export const RULE_WEEKS = [2, 4, 6, 8, 12] as const;
export const MOST_ADDRESSES = 1_000;
export const groupRule = z.object({
  weeks: z.number().refine((weeks) => (RULE_WEEKS as readonly number[]).includes(weeks), "Pick one from the list."),
  /** At least this share of the pages is in Google's index, in percent. */
  indexed: z.number("Enter a number from 1 to 100.").int("Use a whole number.").min(1, "Enter a number from 1 to 100.").max(100, "Enter a number from 1 to 100.").nullable(),
  /** At least this many clicks from Google, for all of them together. */
  clicks: z.number("Enter a number, such as 50.").int("Use a whole number.").min(1, "Enter 1 or more.").max(1_000_000, "Use 1,000,000 or fewer.").nullable(),
});
export const groupPlan = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(100, "Use 100 characters or fewer."),
  /** One of the two. */
  pattern: z.string().trim().max(300, "Use 300 characters or fewer.").nullable(),
  urls: z.array(z.string()).max(MOST_ADDRESSES, "Use 1,000 addresses or fewer.").nullable(),
  launchedOn: day,
  /** Only for a launch that is still to come. */
  rule: groupRule.nullable(),
});
export const DECISIONS = ["continue", "pause", "stop"] as const;

/** What Google says about a page: these words are ours, and google/search.ts matches Google's to them. */
export const INDEX_STATES = ["indexed", "seen", "waiting", "unknown", "blocked", "left_out", "unclear"] as const;
export type IndexState = (typeof INDEX_STATES)[number];

const checkState = z.enum(["met", "not_met", "unknown"]);
const perPage = z.object({ pages: z.number(), /** The share that Google showed at least once. */ seen: z.number(), clicks: z.number(), views: z.number() });
export const groupDetail = z.object({
  id, name: z.string(), sample: z.boolean(), launchedOn: day, covers: z.string(),
  main: z.string(),
  decision: z.object({ kind: z.enum(DECISIONS), by: z.string().nullable(), at: z.iso.datetime() }).nullable(),
  mayDecide: z.boolean(),
  rule: z.object({
    decideOn: day, state: z.enum(["ahead", "early", "met", "not_met", "unknown"]), /** The day whose numbers count, once they are fixed. */ fixedOn: day.nullable(),
    checks: z.array(z.object({ id: z.enum(["indexed", "clicks"]), title: z.string(), now: z.string(), state: checkState })),
  }).nullable(),
  numbers: z.object({ pages: z.number(), checked: z.number(), indexed: z.number(), clicks: known, views: known, visits: known }),
  states: z.array(z.object({ id: z.string(), title: z.string(), text: z.string(), count: z.number() })),
  waves: z.array(z.object({ week: day, pages: z.number(), indexed: z.number(), checked: z.number(), /** The first whole week, for each page. null while it isn't over. */ first: perPage.nullable(), clicks: known, views: known })),
  /** The website's other new pages in their first whole week. */
  usual: perPage.nullable(),
  pages: z.array(z.object({ url: z.string(), title: z.string(), on: day, state: z.string(), clicks: known, views: known })), more: z.number(),
  notes: z.array(z.string()),
});
export const groupsView = z.object({
  groups: z.array(z.object({ id, name: z.string(), sample: z.boolean(), launchedOn: day, main: z.string(), decision: z.enum(DECISIONS).nullable() })),
  /** How far the checks of Google's index got, for all groups together. */
  queue: z.string(),
  group: groupDetail.nullable(),
});
export const groupRow = groupPlan.extend({ id, /** Launched, so its pages and its rule stay as they are. */ launched: z.boolean(), sample: z.boolean(), seen: z.number() });

export const groupsApi = {
  pageGroups: { method: "GET", path: "/api/page-groups", access: ["owner"], returns: z.object({ groups: z.array(groupRow) }) },
  addPageGroup: { method: "POST", path: "/api/page-groups", access: ["owner"], body: groupPlan, returns: z.object({ id }) },
  /** `seen` is the version that was open. */
  editPageGroup: { method: "PATCH", path: "/api/page-groups/:id", access: ["owner"], body: groupPlan.extend({ seen: z.number() }), returns: ok },
  deletePageGroup: { method: "DELETE", path: "/api/page-groups/:id", access: ["owner"], returns: ok },
  /** Notes what a person decided. It changes nothing on the website. */
  decidePageGroup: { method: "POST", path: "/api/page-groups/:id/decision", access: ["owner", "editor"], body: z.object({ decision: z.enum(DECISIONS, "Pick one from the list.") }), returns: ok },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const groupsActions: Record<string, [done: string, tried: string]> = {
  "page_group.add": ["Added a page group", "add a page group"],
  "page_group.edit": ["Edited a page group", "edit a page group"],
  "page_group.delete": ["Deleted a page group", "delete a page group"],
  "page_group.decide": ["Decided about a page group", "decide about a page group"],
};
