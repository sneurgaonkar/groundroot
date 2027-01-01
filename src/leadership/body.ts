// What a leadership summary is made of, as it is saved. As in the weekly
// review, sentences hold placeholders such as {{f1}}, and the packet beside
// them has the number as it was on the day it was frozen. No number is ever
// read again, so an old summary stays as it was.
import { z } from "zod";
import type { summarySection } from "../core/api/leadership.ts";
import { targetView } from "../core/api/targets.ts";
import type { Packet } from "../ai/verify.ts";

export const MODULE = "leadership-summary";
export const KIND = "summary";
export type SectionId = z.output<typeof summarySection>;
export const SECTIONS: readonly [SectionId, string][] = [["stands", "Where things stand"], ["moved", "What moved"], ["working", "What's working"], ["next", "What's next"], ["needed", "What's needed"]];
export const subjectOf = (month: string): string => `month:${month}`;
const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
export const monthLabel = (month: string): string => MONTH.format(new Date(`${month}-01T00:00:00Z`));

const fact = z.object({ label: z.string(), shown: z.string(), direction: z.enum(["up", "down", "same"]).optional(), /** The page it came from. */ to: z.string() });
export const summaryBody = z.object({
  v: z.literal(1),
  /** The month it was made in, such as "2027-03". */
  month: z.string(),
  /** The days that the reports covered. */
  period: z.object({ from: z.string(), to: z.string() }),
  frozenAt: z.string(),
  /** 1, and one more for each correction after an approval. */
  version: z.number().int(),
  /** Goes up with each change by a person, so that two people can't overwrite each other unseen. */
  rev: z.number().int(),
  sections: z.object({ stands: z.string(), moved: z.string(), working: z.string(), next: z.string(), needed: z.string() }),
  /** The table: each number and the one before it, by their IDs in the packet. */
  numbers: z.array(z.object({ report: z.string(), title: z.string(), value: z.string(), before: z.string().nullable(), say: z.string() })),
  /** As they stood at the end of the period. Summaries from before there were any have none. */
  targets: z.array(targetView).default([]),
  packet: z.object({ facts: z.record(z.string(), fact) }),
  notes: z.array(z.string()),
  written: z.enum(["ai", "template"]), writtenCode: z.string().nullable(),
  sample: z.boolean(),
});
export type SummaryBody = z.output<typeof summaryBody>;
export const packetOf = ({ packet }: Pick<SummaryBody, "packet">): Packet => ({ facts: packet.facts, quotes: {}, changes: {} });
