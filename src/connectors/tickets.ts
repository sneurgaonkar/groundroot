// What may be kept of a support ticket: its dates, how it stands, whether it is
// urgent and one word for what it is about. What a customer wrote never gets
// past this file, whichever tool or file it comes from.

/** How a ticket stands. "waiting": it is open, and the next word is the customer's. */
export type TicketState = "open" | "waiting" | "closed";

const plain = (text: string): string => text.normalize().toLowerCase().replaceAll(/[\s_-]+/g, " ").trim();
const OPEN = new Set(["open", "opened", "reopened", "re opened", "new", "in progress", "submitted", "unresolved", "assigned", "unassigned", "active", "escalated", "waiting on us", "waiting on agent", "waiting on support", "on hold", "hold"]);
const WAITING = new Set(["pending", "snoozed", "waiting", "waiting on contact", "waiting on customer", "waiting for customer", "awaiting customer", "awaiting reply", "waiting on you"]);
const CLOSED = new Set(["closed", "solved", "resolved", "done", "complete", "completed", "canceled", "cancelled", "archived"]);
/** null for a word we don't know. Nothing is guessed from it. */
export function stateFrom(text: string): TicketState | null {
  const word = plain(text);
  return OPEN.has(word) ? "open" : WAITING.has(word) ? "waiting" : CLOSED.has(word) ? "closed" : null;
}

const URGENT = new Set(["urgent", "critical", "highest", "blocker", "emergency", "p0", "p1", "sev 0", "sev 1", "sev0", "sev1", "severity 1"]);
/** Only the top of a tool's list. "High" is the step below it in most tools, so it isn't one. */
export const isUrgentWord = (text: string): boolean => URGENT.has(plain(text));

const MOST_LETTERS = 40;
const MOST_WORDS = 3;
/**
 * A category such as "Billing" or "Login & access", or null for anything that could be a sentence, a name with an
 * address or a number of someone's. Its form alone doesn't prove that it is a category. So each way in also looks where it comes from.
 */
export function topicWord(text: string): string | null {
  const word = text.normalize().replaceAll(/\s+/g, " ").trim();
  return word.length <= MOST_LETTERS && word.split(" ").filter((part) => /\p{L}|\p{N}/u.test(part)).length <= MOST_WORDS && /^[\p{L}\p{N}][\p{L}\p{M}\p{N} &/+:_-]*$/u.test(word) && !/\p{N}{4}/u.test(word) && /\p{L}{2}/u.test(word) ? word : null;
}

/** Words for a kind of ticket that say nothing about a customer, so they count even if they come only once. */
const KNOWN_TOPICS = new Set([
  "access", "account", "api", "billing", "bug", "cancellation", "complaint", "contract", "data", "delivery", "documentation", "error", "export", "feature request", "feedback", "general", "general inquiry", "how to", "import",
  "incident", "integration", "integrations", "invoice", "login", "onboarding", "order", "other", "outage", "payment", "performance", "permissions", "pricing", "privacy", "problem", "product issue", "question", "refund", "reporting", "request", "sales",
  "security", "setup", "shipping", "sign in", "subscription", "support", "task", "technical", "technical issue", "training", "upgrade",
]);
export const isKnownTopic = (word: string): boolean => KNOWN_TOPICS.has(plain(word));
/** In a file nobody can tell a column of categories from one of subjects. A category comes again, and what one customer wrote doesn't. */
export const TOPIC_TIMES = 3;
