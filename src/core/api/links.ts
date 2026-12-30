// Internal links: looking for places on the company's own pages, and what a
// person says about each. Part of the agreement in ../contract.ts.
import { z } from "zod";

const EDIT = ["owner", "editor"] as const;
const ok = z.object({ ok: z.literal(true) });

/** Links that are suggested or approved: on one page, and to one page. */
export const PER_PAGE = 3;
export const PER_TARGET = 5;
/** Pages that one round looks at. The rest is first in the next round. */
export const PER_ROUND = 200;
export const linkState = z.enum(["open", "approved", "rejected"]);

export const linksApi = {
  /**
   * Looks at the next few pages. `start` begins a new round if the last one is done. The page calls it
   * again until nothing is left, and what is left when somebody leaves is looked at in the mornings.
   */
  lookForLinks: { method: "POST", path: "/api/links/look", access: EDIT, body: z.object({ start: z.boolean() }), returns: z.object({ looked: z.number(), found: z.number(), left: z.number() }) },
  decideLink: { method: "POST", path: "/api/links/:id", access: EDIT, body: z.object({ to: linkState }), returns: ok },
  /** The approved ones. Answers with a CSV file. */
  exportLinks: { method: "GET", path: "/api/links/export", access: EDIT, returns: "file" },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const linksActions: Record<string, [done: string, tried: string]> = {
  "links.look": ["Looked for internal links on the website", "look for internal links on the website"],
  "links.decide": ["Decided about a suggested link", "decide about a suggested link"],
  "links.export": ["Downloaded the approved links", "download the approved links"],
};
