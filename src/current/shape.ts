// What the page shows. The browser loads this too, so it imports nothing that only a server has.
import { z } from "zod";
import { decisionView, factView, instant } from "../core/contract.ts";

export const SPEAKERS = ["product", "sales", "team", "customer", "record", "website"] as const;
const evidence = z.object({ label: z.string(), text: z.string(), link: z.string().nullable() });
export type Evidence = z.output<typeof evidence>;
export const suggestion = z.object({
  id: z.string(), kind: z.enum(["new", "edit", "retire"]), saidBy: z.enum(SPEAKERS).nullable(),
  /** The approved fact it is about. Null for a new one. */
  now: factView.nullable(),
  next: z.object({ key: z.string(), type: factView.shape.type, statement: z.string(), value: factView.shape.value }),
  /** True when the sentence changes and something next to it may still say the old thing: an amount, or the line to say. Then a person has to open the form. */
  details: z.boolean(), evidence: z.array(evidence),
});
const due = z.object({ id: z.string(), key: z.string(), statement: z.string(), since: z.iso.date().nullable() });
export const keepCurrent = z.object({
  page: z.literal("keep-current"), today: z.iso.date(),
  /** When it last looked through everything. Null before the first time. */
  lookedAt: instant.nullable(), failed: z.boolean(),
  suggestions: z.array(suggestion), questions: z.array(decisionView), unread: z.array(z.object({ what: z.string(), why: z.string() })),
  /** Features whose expected day has passed. */
  passed: z.array(due), old: z.array(due),
  people: z.array(z.object({ id: z.string(), name: z.string() })),
});
export type KeepCurrent = z.output<typeof keepCurrent>;
