import { z } from "zod";
import { PAGE_KINDS } from "../../core/api/signals.ts";
import { ASSISTANTS, claimState } from "../../core/api/answers.ts";
import { newsView } from "../../core/api/news.ts";
import { periodView } from "../../core/contract.ts";
import { ACTIVITY_KINDS } from "../../metrics/types.ts";

const instant = z.iso.datetime();
export const pageKind = z.enum(PAGE_KINDS).catch("other");

export const changes = z.object({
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
  /** What companies on your lists published about themselves. `watching`: an owner turned that on for a list. */
  news: z.object({ watching: z.boolean(), items: z.array(newsView.extend({ company: z.object({ id: z.string(), name: z.string() }) })) }),
  pages: z.array(z.object({ id: z.string(), url: z.string(), title: z.string().nullable(), kind: pageKind, state: z.enum(["ok", "refused", "failed"]).nullable(), misses: z.number(), flagged: z.boolean(), lastSeenAt: instant.nullable(), sample: z.boolean() })),
});
export type ChangesBody = z.output<typeof changes>;

/** The page "AI answers". */
export const answers = z.object({
  page: z.literal("answers"), canEdit: z.boolean(), isOwner: z.boolean(),
  /** Only the sample's questions, because there is none of your own yet. */
  sample: z.boolean(),
  /** The month that is shown, as in "2027-02", and every one that has answers. */
  month: z.string().nullable(), months: z.array(z.string()), thisMonth: z.string(),
  us: z.string(),
  counts: z.array(z.object({ provider: z.string(), title: z.string(), answers: z.number(), namesUs: z.number(), firstUs: z.number(), citesUs: z.number(), before: z.object({ answers: z.number(), namesUs: z.number() }).nullable() })),
  names: z.array(z.object({ name: z.string(), own: z.boolean(), answers: z.number() })),
  claims: z.array(z.object({ id: z.string(), answerId: z.string(), sentence: z.string(), fact: z.string(), factKey: z.string(), state: claimState, by: z.string().nullable(), at: instant.nullable(), title: z.string(), question: z.string() })),
  /** Answers that weren't compared with your facts yet, and sentences that never will be. */
  unchecked: z.number(), skipped: z.number(),
  questions: z.array(z.object({
    id: z.string(), question: z.string(), on: z.boolean(), /** It holds your own name by now, so it isn't asked. */ namesUs: z.boolean(),
    answers: z.array(z.object({ id: z.string(), title: z.string(), model: z.string().nullable(), askedAt: instant, text: z.string(), named: z.array(z.string()), cited: z.array(z.object({ url: z.string(), title: z.string().nullable(), own: z.boolean() })) })),
  })),
  companies: z.array(z.object({
    kind: z.enum(ASSISTANTS), title: z.string(), state: z.enum(["none", "off", "on", "stopped"]),
    why: z.object({ what: z.string(), next: z.string() }).nullable(),
    /** This month: how often it was asked, and how many of today's questions have an answer. */
    calls: z.number(), answers: z.number(),
  })),
  /** What the next round asks each of them. */
  willAsk: z.number(), mostCalls: z.number(), cost: z.object({ lowUsd: z.number(), highUsd: z.number(), pricesFrom: z.iso.date() }),
});
export type AnswersBody = z.output<typeof answers>;

export const output = z.union([answers, changes]);
export type Body = z.output<typeof output>;
