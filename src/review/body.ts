// What a review is made of, as it is saved. Sentences hold placeholders such as
// {{f1}}, and the packet beside them says what each one stands for. Customers'
// words, deals and companies are saved as IDs only and read when someone looks,
// so what is deleted elsewhere is gone from every review too.
import { z } from "zod";
import type { Packet, Problem } from "../ai/verify.ts";
import { fill, verify } from "../ai/verify.ts";
import { dates } from "../ask/periods.ts";
import { targetView } from "../core/api/targets.ts";
import { SAMPLE_PREFIX } from "../db/schema.ts";

export const MODULE = "weekly-review";
export const KIND = "review";
/** How long a private link works. */
export const LINK_DAYS = 14;
export const subjectOf = (weekStart: string): string => `week:${weekStart}`;

const when = z.object({ from: z.string(), to: z.string(), names: z.array(z.string()), against: z.array(z.string()).optional(), event: z.literal(true).optional() });
const packet = z.object({
  facts: z.record(z.string(), z.object({ label: z.string(), shown: z.string(), about: z.array(z.string()).optional(), direction: z.enum(["up", "down", "same"]).optional(), when: when.optional() })),
  changes: z.record(z.string(), z.object({ on: z.string(), title: z.string(), when: when.optional() })),
});
export const slackState = z.object({ state: z.enum(["waiting", "sending", "sent", "failed", "unsure"]), code: z.string().nullable(), at: z.string() });

export const reviewBody = z.object({
  v: z.literal(1),
  week: z.object({ from: z.string(), to: z.string() }),
  /** 1, and one more for each correction after an approval. */
  version: z.number().int(),
  /** Goes up with each change by a person, so that two people can't overwrite each other unseen. */
  rev: z.number().int(),
  summary: z.string(),
  packet,
  /** What a reader has to know before the first number: late data, or too little history. */
  notes: z.array(z.string()),
  /** As they stood at the end of the week. Reviews from before there were any have none. */
  targets: z.array(targetView).default([]),
  written: z.enum(["ai", "template"]),
  /** Why the AI didn't write it. */
  writtenCode: z.string().nullable(),
  sample: z.boolean(),
  slack: slackState.nullable(),
});
export type ReviewBody = z.output<typeof reviewBody>;

const part = z.object({ label: z.string(), /** A deal, whose name is read when someone looks. */ deal: z.string().nullable(), value: z.string(), usual: z.string().nullable(), difference: z.string().nullable() });
export const splitBody = z.object({ by: z.enum(["channel", "campaign", "segment", "deal"]), parts: z.array(part), total: part });
export const findingBody = z.object({
  kind: z.enum(["move", "problem", "heard"]),
  order: z.number().int(),
  title: z.string(),
  /** Our own first sentence, which the plain summary is built from. */
  lead: z.string(),
  text: z.string(),
  next: z.string(),
  number: z.string().nullable(), usual: z.string().nullable(), before: z.string().nullable(),
  /** "14.5 (41%) below" */
  change: z.string().nullable(),
  /** Where it sits when no part stands out, or null. */
  where: z.string().nullable(),
  splits: z.array(splitBody),
  /** The packet's IDs that belong to this finding. */
  ids: z.array(z.string()),
});
export type FindingBody = z.output<typeof findingBody>;

export const statement = z.object({ text: z.string(), /** The packet's ID of a logged change, whose title and day come first. */ change: z.string().nullable(),
  /** The packet's IDs that say the same as this reason. Once it is marked as wrong, no sentence may use them. */
  ids: z.array(z.string()) });
export type Reason = { id: string; grade: "shown" | "said" | "same_time"; statement: z.output<typeof statement>; evidence: string[] };
export type Finding = { id: string; metric: string; direction: "up" | "down" | "flat"; size: number; noiseCheck: string; body: FindingBody; reasons: Reason[] };
export type Draft = { id: string; body: ReviewBody; findings: Finding[] };

export const UNKNOWN = "We don't know why yet.";
/** A row made from the sample leaves together with it. */
export const reviewId = (run: string, sample: boolean): string => `${sample ? SAMPLE_PREFIX : ""}${run}`;
export const weekLabel = (week: { from: string; to: string }): string => dates(week.from, week.to);

export const packetOf = (body: Pick<ReviewBody, "packet">): Packet => ({ ...body.packet, quotes: {} });
export const read = (text: string, body: Pick<ReviewBody, "packet">): string => fill(text, packetOf(body)).map((piece) => piece.text).join("");

/**
 * What a person's own wording is held to. Names, times and capitals are up to
 * them, but a number or a customer's words still can't be typed, and "caused"
 * stays out whoever writes it.
 */
const FOR_PEOPLE: readonly Problem["code"][] = ["empty", "hidden_text", "number", "unknown_id", "glued", "changed_quote", "cause", "link", "wrong_fact", "wrong_direction"];
export const problemsIn = (text: string, body: Pick<ReviewBody, "packet">): Problem[] =>
  verify(text, packetOf(body), { grades: ["shown", "said", "same_time"] }).filter((problem) => FOR_PEOPLE.includes(problem.code));
