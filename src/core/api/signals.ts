// Signals: watched pages and accounts that got active. Part of the agreement in ../contract.ts.
import { z } from "zod";

const EDIT = ["owner", "editor"] as const;
const id = z.string().min(1).max(64);
const ok = z.object({ ok: z.literal(true) });

export const PAGE_KINDS = ["competitor", "partner", "own", "other"] as const;
export const MOST_PAGES = 20;

export const signalsApi = {
  /** Reads the page once, so that the first check has something to compare with. */
  addPage: { method: "POST", path: "/api/signals/pages", access: EDIT, body: z.object({ address: z.string().trim().min(1, "Enter the page's address.").max(1500, "Use 1,500 characters or fewer."), kind: z.enum(PAGE_KINDS, "Pick one from the list.") }), returns: z.object({ id }) },
  checkPage: { method: "POST", path: "/api/signals/pages/:id/check", access: EDIT, returns: z.object({ state: z.enum(["ok", "refused", "failed"]), changed: z.boolean() }) },
  removePage: { method: "DELETE", path: "/api/signals/pages/:id", access: EDIT, returns: ok },
  /** "approved" shows it to readers too, "dismissed" puts it away and "draft" brings it back. */
  settleSignal: { method: "POST", path: "/api/signals/changes/:id", access: EDIT, body: z.object({ to: z.enum(["draft", "approved", "dismissed"]) }), returns: ok },
  /** A draft in Brain, with the page as its source. Someone still approves it there. */
  draftFromSignal: { method: "POST", path: "/api/signals/changes/:id/fact", access: EDIT, body: z.object({ statement: z.string().trim().min(1, "Write the fact.").max(500, "Use 500 characters or fewer.") }), returns: z.object({ added: z.boolean() }) },
  /** Hides a company from the list for 30 days, or shows it again. */
  hideAccount: { method: "POST", path: "/api/signals/accounts/:id/hidden", access: EDIT, body: z.object({ hidden: z.boolean() }), returns: ok },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const signalsActions: Record<string, [done: string, tried: string]> = {
  "signal.page_add": ["Added a page to watch", "add a page to watch"],
  "signal.page_check": ["Checked a watched page", "check a watched page"],
  "signal.page_remove": ["Stopped watching a page", "stop watching a page"],
  "signal.settle": ["Shared, dismissed or brought back a page change", "share, dismiss or bring back a page change"],
  "signal.fact": ["Drafted a fact from a page change", "draft a fact from a page change"],
  "signal.account": ["Hid an active account or showed it again", "hide an active account or show it again"],
};
