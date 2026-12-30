// What a quote can be about. The screens read this file too, so it imports nothing.
export const TOPICS = ["reason to buy", "objection", "price", "competitor", "timing", "missing feature", "praise"] as const;
export type Topic = (typeof TOPICS)[number];
/** Something our own side said it would do. Never a customer's words, so it is counted and shown apart. */
export const PROMISE = "promise";
