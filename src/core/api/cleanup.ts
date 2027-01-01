// Clean-up: proposals, and the only changes to another tool. Part of the agreement in ../contract.ts.
import { z } from "zod";

const ids = z.array(z.string().regex(/^[\w-]{1,64}$/)).min(1, "Pick at least one.").max(100, "Pick 100 or fewer at a time.");
const ok = z.object({ ok: z.literal(true) });
const EDITORS = ["owner", "editor"] as const;

/** Records in one reviewed batch, at most. */
export const MOST_AT_ONCE = 100;

export const cleanupApi = {
  /** Goes through the saved records again. It changes nothing in any tool. `added` counts the new proposals. */
  lookAgain: { method: "POST", path: "/api/clean-up/look", access: EDITORS, returns: z.object({ added: z.number() }) },
  /** A person's approval of up to 100 changes. `was` is the old date they saw, and `to` the new one. All of them, or none. */
  approveChanges: {
    method: "POST", path: "/api/clean-up/changes", access: EDITORS,
    body: z.object({ changes: z.array(z.object({ id: z.string().regex(/^[\w-]{1,64}$/), was: z.iso.date().nullable(), to: z.iso.date("Enter a day.") })).min(1, "Pick at least one.").max(MOST_AT_ONCE, "Pick 100 or fewer at a time.") }),
    returns: z.object({ batch: z.string() }),
  },
  /** Changes that were approved and haven't left yet stay as they are. */
  stopChanges: { method: "POST", path: "/api/clean-up/stop", access: EDITORS, returns: ok },
  /** Puts the saved old values back. */
  undoChanges: { method: "POST", path: "/api/clean-up/undo", access: EDITORS, body: z.object({ ids }), returns: ok },
  /** `done`: someone fixed it in the tool. `left_out`: it is fine as it is. `open`: back on the list. */
  sortProposals: { method: "POST", path: "/api/clean-up/proposals", access: EDITORS, body: z.object({ ids, as: z.enum(["done", "left_out", "open"]) }), returns: ok },
  /** Gives Clean-up a key of its own that may change deals. Only an owner, with their password. */
  allowChanges: { method: "POST", path: "/api/clean-up/writes/:id", access: ["owner"], body: z.object({ key: z.string().trim().min(1, "Paste the key.").max(500, "That is too long to be a key."), password: z.string().min(1, "Enter your password.").max(128) }), returns: ok },
  /** Forgets that key at once. */
  endChanges: { method: "DELETE", path: "/api/clean-up/writes/:id", access: ["owner"], returns: ok },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const cleanupActions: Record<string, [done: string, tried: string]> = {
  "cleanup.look": ["Looked for records to clean up", "look for records to clean up"],
  "cleanup.approve": ["Approved changes in a connected tool", "approve changes in a connected tool"],
  "cleanup.change": ["Changed a deal in HubSpot", "change a deal in HubSpot"],
  "cleanup.stop": ["Stopped changes that hadn't left yet", "stop changes"],
  "cleanup.undo": ["Asked to undo changes in a connected tool", "undo changes in a connected tool"],
  "cleanup.restore": ["Put an old value back in HubSpot", "put an old value back in HubSpot"],
  "cleanup.sort": ["Sorted clean-up proposals", "sort clean-up proposals"],
  "cleanup.writes_on": ["Allowed Clean-up to change deals", "allow Clean-up to change deals"],
  "cleanup.writes_off": ["Ended Clean-up's permission to change deals", "end Clean-up's permission to change deals"],
};
