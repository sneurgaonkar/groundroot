// News about companies on a list. Part of the agreement in ../contract.ts.
import { z } from "zod";

export const NEWS_KINDS = ["funding", "product", "place", "hiring", "tool", "merger"] as const;
export type NewsKind = (typeof NEWS_KINDS)[number];
/** In one night, for all companies together, and for one company. */
export const PAGES_A_NIGHT = 100, PAGES_A_COMPANY = 8;

const id = z.string().min(1).max(64);
const ok = z.object({ ok: z.literal(true) });

/** What a company published about itself. Without an address, a day and a sentence there is no news. */
export const newsView = z.object({
  id, kind: z.enum(NEWS_KINDS), title: z.string(), /** Word for word from the page. */ sentence: z.string(), url: z.string(),
  day: z.iso.date(), /** "page": the day stands on the page. "seen": when we first saw it, as with an open job. */ dayFrom: z.enum(["page", "seen"]),
  dismissed: z.boolean(), sample: z.boolean(),
});
export type NewsView = z.output<typeof newsView>;
/** How the look at one company went. null: none yet. */
export const newsVisit = z.object({ on: z.iso.date(), state: z.enum(["ok", "refused", "failed", "unclear"]), /** Pages that ask programs not to visit. */ left: z.array(z.enum(["news", "careers"])) });

/** On a list's page. */
export const newsWatch = z.object({
  on: z.boolean(), canSwitch: z.boolean(), /** Readers aren't told. */ ai: z.enum(["on", "off", "limit"]).nullable(),
  looked: z.string(), waiting: z.string(), found: z.string(),
  /** The first few names of each. */
  refused: z.array(z.string()), failed: z.array(z.string()), noWebsite: z.array(z.string()),
  /** What is missing and where to set it. */
  notes: z.array(z.string()),
});

export const newsApi = {
  /** Only an owner decides that Groundroot visits these companies' websites. */
  watchAccountList: { method: "POST", path: "/api/account-lists/:id/news", access: ["owner"] as const, body: z.object({ on: z.boolean() }), returns: ok },
  dismissNews: { method: "POST", path: "/api/company-news/:id", access: ["owner", "editor"] as const, body: z.object({ dismissed: z.boolean() }), returns: ok },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const newsActions: Record<string, [done: string, tried: string]> = {
  "account_list.watch": ["Turned news about a list's companies on or off", "turn news about a list's companies on or off"],
  "company_news.dismiss": ["Dismissed news about a company or brought it back", "dismiss news about a company or bring it back"],
};
