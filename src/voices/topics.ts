// What a quote can be about. The screens read this file too, so it imports nothing.
export const TOPICS = ["reason to buy", "objection", "price", "competitor", "timing", "missing feature", "praise"] as const;
export type Topic = (typeof TOPICS)[number];
/** Something our own side said it would do. Never a customer's words, so it is counted and shown apart. */
export const PROMISE = "promise";

/** Finer than a topic, for whoever writes copy. A quote can have none. Nothing is counted by these. */
export const THEMES = ["how they do it today", "cost of the problem", "why now", "the result they want", "words for the solution", "tools they use"] as const;
/** The job of whoever spoke, only when they said it on the call or their name there has it. */
export const ROLE_GROUPS = ["leadership", "operations", "finance", "technology", "people and hiring", "sales and marketing"] as const;
export type RoleGroup = (typeof ROLE_GROUPS)[number];
/** Where the company stood on the day of the call, by its deals in the CRM. */
export const CALL_TYPES = ["sales", "customer"] as const;
/** Why no quotes are taken from a call. */
export const LEFT_OUT = ["internal", "no_show", "too_short", "one_speaker"] as const;
export type LeftOut = (typeof LEFT_OUT)[number];
