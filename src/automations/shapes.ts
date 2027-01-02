// What the page gets about automations. Checked before it reaches the screen.
import { z } from "zod";
import { rule } from "../core/api/automations.ts";

const named = z.object({ id: z.string(), name: z.string() });
export const automation = z.object({
  id: z.string(), on: z.boolean(), by: z.string().nullable(), title: z.string(), sentence: z.string(),
  /** null for one that this version doesn't know. It never runs. */
  rule: rule.nullable(),
  /** From before there were rules. It works as it did, until someone edits it. */
  old: z.boolean(),
  runs: z.array(z.object({
    id: z.string(), at: z.iso.datetime(),
    /** "morning": it goes out with the next morning message. "waiting": its note goes out in working hours. "dropped": nobody was left who wanted it. */
    state: z.enum(["working", "done", "morning", "waiting", "dropped", "failed"]), problem: z.object({ what: z.string(), next: z.string() }).nullable(),
  })),
  /** Every time it acted, or tried to, in the last 90 days. */
  total: z.number(),
  /** Second steps that wait for their day. */
  later: z.number(),
});
export type AutomationRow = z.output<typeof automation>;

export const automationsBody = z.object({
  /** Empty for a reader, who only sees what comes to them. */
  automations: z.array(automation),
  /** What sends notes to whoever looks at this. */
  yours: z.array(z.object({ id: z.string(), title: z.string(), sentence: z.string(), muted: z.boolean() })),
  /** Slack or Teams is connected, so a note has somewhere to go. */
  slack: z.boolean(),
  /** The CRM says who was in contact with whom. Without that, many triggers never find anything. */
  contact: z.boolean(),
  currency: z.string(),
  lists: z.object({ stages: z.array(named.extend({ pipeline: z.string() })), pipelines: z.array(named), owners: z.array(named), people: z.array(named) }),
});
export type AutomationsBody = z.output<typeof automationsBody>;
