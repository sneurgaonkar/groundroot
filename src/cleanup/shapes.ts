// What the page gets about clean-up. Checked before it reaches the screen.
import { z } from "zod";
import { PROPOSAL_KINDS } from "./kinds.ts";

const kind = z.enum(PROPOSAL_KINDS);
export const shown = z.object({
  id: z.string(), kind, why: z.string(), tool: z.string(), sample: z.boolean(),
  /** One record, or the two that look the same: first the newer one. */
  records: z.array(z.object({ name: z.string(), detail: z.string().nullable(), link: z.url({ protocol: /^https$/, hostname: /^app(-[a-z]{2}\d{1,2})?\.hubspot\.com$/ }).nullable() })),
  old: z.iso.date().nullable(), next: z.string().nullable(),
  /** Groundroot may make this change itself, once someone approves it. */
  canChange: z.boolean(),
  /** `unknown`: HubSpot stopped answering, so the change may be there or not. */
  state: z.enum(["open", "waiting", "changed", "not_changed", "unknown", "undoing", "undone", "left_out", "done"]),
  problem: z.object({ what: z.string(), next: z.string() }).nullable(),
  canUndo: z.boolean(), by: z.string().nullable(), at: z.iso.datetime().nullable(),
});
export const batch = z.object({ id: z.string(), at: z.iso.datetime(), by: z.string().nullable(), running: z.boolean(), rows: z.array(shown) });
export const cleanupBody = z.object({
  today: z.iso.date(),
  /** HubSpot, if it is connected with a key. `writes`: an owner has allowed changes. */
  tool: z.object({ id: z.string(), writes: z.boolean() }).nullable(),
  open: z.array(shown), counts: z.array(z.object({ kind, n: z.number() })), sorted: z.array(shown), batches: z.array(batch),
});
export type Shown = z.output<typeof shown>;
export type Batch = z.output<typeof batch>;
export type CleanupBody = z.output<typeof cleanupBody>;
