import { z } from "zod";
import { PAGE_KINDS } from "../../core/api/signals.ts";
import { periodView } from "../../core/contract.ts";
import { ACTIVITY_KINDS } from "../../metrics/types.ts";

const instant = z.iso.datetime();
export const pageKind = z.enum(PAGE_KINDS).catch("other");

export const output = z.object({
  canEdit: z.boolean(),
  /** Whether the AI can add its one line to a change. Only people who can edit are told. */
  ai: z.enum(["on", "off", "limit"]).nullable(),
  /** A reader sees only what someone shared. */
  changes: z.array(z.object({
    id: z.string(), pageId: z.string(), url: z.string(), title: z.string().nullable(), kind: pageKind, at: instant, status: z.enum(["draft", "approved", "dismissed"]), sharedBy: z.string().nullable(),
    sample: z.boolean(), added: z.array(z.string()), removed: z.array(z.string()), more: z.number(), summary: z.string().nullable(),
  })),
  accounts: z.object({
    period: periodView.nullable(), notes: z.array(z.string()),
    active: z.array(z.object({ id: z.string(), name: z.string(), why: z.string(), count: z.number(), rows: z.array(z.object({ kind: z.enum(ACTIVITY_KINDS), on: z.iso.date(), title: z.string() })) })),
    hidden: z.array(z.object({ id: z.string(), name: z.string(), until: instant })),
  }),
  pages: z.array(z.object({ id: z.string(), url: z.string(), title: z.string().nullable(), kind: pageKind, state: z.enum(["ok", "refused", "failed"]).nullable(), misses: z.number(), flagged: z.boolean(), lastSeenAt: instant.nullable(), sample: z.boolean() })),
});
export type Body = z.output<typeof output>;
