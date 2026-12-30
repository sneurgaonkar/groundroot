// Voices: calls, quotes and their search. Part of the agreement in ../contract.ts.
import { z } from "zod";
import { CALL_TYPES, LEFT_OUT, PROMISE, ROLE_GROUPS, THEMES, TOPICS } from "../../voices/topics.ts";

const instant = z.iso.datetime();
const id = z.string().min(1).max(64);
const topic = z.enum(TOPICS);
/** The last four weeks, thirteen weeks or twenty-six weeks, up to today. */
export const WHENS = ["4w", "13w", "26w"] as const;

export const voiceQuery = z.object({
  /** "promise" is what our own side said it would do. */
  topic: z.enum([...TOPICS, PROMISE]).optional(), company: id.optional(), when: z.enum(WHENS).optional(),
  /** These four work only for owners and editors. For a reader they change nothing. */
  theme: z.enum(THEMES).optional(), role: z.enum(ROLE_GROUPS).optional(), call: z.enum(CALL_TYPES).optional(), strong: z.literal("yes").optional(),
  words: z.string().trim().max(200, "Use 200 characters or fewer.").optional(),
  /** How many came before, for the next page. */
  after: z.string().regex(/^\d{1,5}$/).optional(),
});
export const quoteView = z.object({
  /** Empty for a line of a call that nobody picked as a quote. It can be found by its words, and only read. */
  id: id.nullable(), lineId: id.nullable(),
  topic: z.enum([...TOPICS, PROMISE]).nullable(), text: z.string(), /** Written by the AI. */ summary: z.string().nullable(),
  companyId: id.nullable(), company: z.string(), callTitle: z.string().nullable(), day: z.iso.date().nullable(), second: z.number().nullable(), safe: z.boolean(),
  /** For whoever writes copy. Null for a reader, and for a line that isn't a quote. Each part can be empty, as it is for quotes from before this was read. */
  about: z.object({
    theme: z.enum(THEMES).nullable(), role: z.enum(ROLE_GROUPS).nullable(), companyType: z.string().nullable(), call: z.enum(CALL_TYPES).nullable(),
    strong: z.boolean(), /** A person's name was replaced with [name]. */ nameTaken: z.boolean(),
  }).nullable(),
});
export const voicesView = z.object({
  canEdit: z.boolean(), /** May open the lines around a quote. */ canOpen: z.boolean(),
  when: z.enum(WHENS), period: z.object({ from: z.iso.date(), to: z.iso.date() }),
  /** The one thing to know first. */
  main: z.object({ topic, say: z.string(), detail: z.string() }).nullable(),
  topics: z.array(z.object({ topic, companies: z.number(), move: z.enum(["more", "fewer", "unclear"]), say: z.string() })),
  /** Calls in the period that count for nobody, because we don't know the company. */
  unmatched: z.number(),
  companies: z.array(z.object({ id, name: z.string() })),
  quotes: z.array(quoteView), more: z.boolean(),
  /** Quotes that this role may not see yet. */
  hidden: z.boolean(), leftOut: z.number(), finished: z.boolean(),
  /** Whether the search went by meaning too. "none" when nobody searched. */
  meaning: z.enum(["used", "off", "failed", "none"]),
  /** Only for owners and editors. */
  reading: z.object({
    ai: z.enum(["on", "off", "limit"]), waiting: z.number(), failed: z.number(),
    calls: z.array(z.object({ id, title: z.string(), company: z.string().nullable(), day: z.iso.date(), /** Whether the next night tries again. */ again: z.boolean() })),
    /** Calls of this period that give no quotes, and why. */
    leftOut: z.object({ count: z.number(), calls: z.array(z.object({ id, title: z.string(), company: z.string().nullable(), day: z.iso.date(), why: z.enum(LEFT_OUT) })) }),
  }).nullable(),
});
export const callLine = z.object({ id, who: z.enum(["customer", "us"]), text: z.string(), second: z.number().nullable(), isIt: z.boolean() });
const ok = z.object({ ok: z.literal(true) });

export const voicesApi = {
  voices: { method: "GET", path: "/api/voices", access: ["owner", "editor", "reader"], query: voiceQuery, returns: voicesView },
  /** Reads a few calls and says how many are left, so that a page can go on and show how far it is. */
  readCalls: { method: "POST", path: "/api/voices/read", access: ["owner", "editor"], body: z.object({ /** Calls that failed too. */ again: z.boolean() }), returns: z.object({ read: z.number(), failed: z.number(), left: z.number(), stopped: z.enum(["ai_off", "ai_limit", "ai_unavailable"]).nullable(), readAt: instant }) },
  markQuote: { method: "POST", path: "/api/voices/quotes/:id/safe", access: ["owner", "editor"], body: z.object({ safe: z.boolean() }), returns: ok },
  /** Refused to readers, unless an owner lets them see calls. */
  aroundQuote: { method: "GET", path: "/api/voices/lines/:id", access: ["owner", "editor", "reader"], returns: z.object({ lines: z.array(callLine) }) },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const voicesActions: Record<string, [done: string, tried: string]> = {
  "calls.read": ["Started reading new calls", "start reading new calls"],
  "quote.safe": ["Marked a quote safe to use", "mark a quote safe to use"],
  "quote.not_safe": ["Took back that a quote is safe to use", "take back that a quote is safe to use"],
};
