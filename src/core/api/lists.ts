// Checking a file of contacts before a campaign uses it. Part of the agreement in ../contract.ts.
import { z } from "zod";

const EDIT = ["owner", "editor"] as const;
const ok = z.object({ ok: z.literal(true) });

/** Why a row may not be used, the most important first: a row gets one reason. */
export const WHY_OUT = ["forgotten", "opted_out", "own_staff", "customer", "open_deal", "competitor", "duplicate", "unreadable"] as const;
/** What a person should look at. The row stays on the list. */
export const MARKS = ["no_email", "broken_email", "no_fit"] as const;
export const VERDICTS = ["go", "fix", "stop"] as const;

const counted = <T extends readonly [string, ...string[]]>(ids: T) => z.array(z.object({ id: z.enum(ids), title: z.string(), count: z.number() }));
/** `n` is the row's number in the file. Nobody is named in a row of someone who was forgotten. */
const row = z.object({ n: z.number(), who: z.string().nullable(), email: z.string().nullable(), company: z.string().nullable(), say: z.string() });
export const checkedList = z.object({
  id: z.string(), checkedAt: z.iso.datetime(), expiresAt: z.iso.datetime(),
  verdict: z.enum(VERDICTS), title: z.string(), why: z.array(z.string()),
  /** Rows in the file, rows left after the check, and rows among those that have an email that works as one. */
  rows: z.number(), left: z.number(), usable: z.number(),
  out: counted(WHY_OUT), marked: counted(MARKS), notes: z.array(z.string()),
  /** null once the file is deleted. Then only the counts are left. */
  file: z.object({ out: z.array(row), marked: z.array(row), /** How many rows each holds in all. */ outTotal: z.number(), markedTotal: z.number() }).nullable(),
});

export const listsApi = {
  /** The list a campaign has now. It names people, so readers don't get it. */
  campaignList: { method: "GET", path: "/api/campaigns/:id/list", access: EDIT, returns: z.object({ list: checkedList.nullable() }) },
  /** The body is the file itself. It takes the place of the list before it. */
  checkList: { method: "POST", path: "/api/campaigns/:id/list", access: EDIT, returns: checkedList },
  deleteList: { method: "DELETE", path: "/api/campaigns/:id/list", access: EDIT, returns: ok },
  cleanList: { method: "GET", path: "/api/campaigns/:id/list/clean", access: EDIT, returns: "file" },
  takenOutList: { method: "GET", path: "/api/campaigns/:id/list/taken-out", access: EDIT, returns: "file" },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const listsActions: Record<string, [done: string, tried: string]> = {
  "list.check": ["Checked a list of contacts", "check a list of contacts"],
  "list.delete": ["Deleted a checked list", "delete a checked list"],
  "list.download": ["Downloaded a checked list", "download a checked list"],
};
