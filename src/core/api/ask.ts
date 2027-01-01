// Ask: questions, answers, chats and saved answers. Part of the agreement in ../contract.ts.
import { z } from "zod";

const id = z.string().min(1).max(64);
const instant = z.iso.datetime();
const ok = z.object({ ok: z.literal(true) });
const everyone = ["owner", "editor", "reader"] as const;
/** An address inside the app. "//elsewhere.example" would leave it. */
const inside = z.string().regex(/^\/(?![/\\])/);

/** A piece of an answer. Everything but "text" was filled in by code and points at its source. */
export const answerPart = z.object({ kind: z.enum(["text", "number", "quote", "fact", "change"]), text: z.string(), source: z.string().nullable() });
export const answerSource = z.object({
  id: z.string(), kind: z.enum(["number", "quote", "fact", "company", "campaign", "change", "page"]),
  label: z.string(), detail: z.string().nullable(),
  /** An address inside the app that opens the rows. Null when no page shows them yet. */
  link: inside.nullable(),
  /** Only for words from a CRM: the connection and the kind. When either is turned off or deleted, the answer goes. */
  crm: z.string().max(100).optional(),
});
export const answerView = z.object({
  /** "plain" is put together by code from the same rows, without the AI's words. */
  kind: z.enum(["answer", "plain", "not_found", "refused"]),
  question: z.string(),
  lines: z.array(z.array(answerPart)),
  /** What a reader needs to know, such as a late source. */
  notes: z.array(z.string()),
  table: z.object({ title: z.string(), rows: z.array(z.object({ label: z.string(), value: z.string() })) }).nullable(),
  sources: z.array(answerSource),
  /** For not_found and refused: what to do instead. */
  next: z.string().nullable(),
  /** Where to go from here: a page that may have it, or where a draft is written. Only one that whoever asked can open. */
  page: z.object({ title: z.string(), description: z.string(), link: inside, /** A draft to start. Left out: a page that may have the answer. */ draft: z.literal(true).optional() }).optional(),
  askedAt: instant, sample: z.boolean(),
});
/** A caller that accepts this can get what was looked up before the AI has written its answer: one line {"early"}, then one line {"done"} or {"error"}. */
export const readyQuestion = z.enum(["leads_week", "qualified_month", "pipeline_change", "won_quarter", "spend_channels", "customers_price", "campaigns_now", "facts_price"]);

/** One question in a chat, with its answer. */
export const turnView = z.object({
  /** `sealed` is the same answer, signed. Sending it back is the only way to save it, so nobody can save words that weren't checked. */
  id, answer: answerView, sealed: z.string(),
  /** How a follow-up was understood, as a whole question. Null when it was taken as typed. */
  reading: z.string().nullable(),
  /** Every page that was looked at, also when nothing was found there. Pages closed to this person aren't named. */
  looked: z.array(z.object({ what: z.string(), link: inside.nullable() })),
});
const chatName = z.object({ id, title: z.string() });
export const askedView = turnView.extend({ chat: chatName });
export const chatRow = chatName.extend({ lastAt: instant });

/** The shortest and longest time an owner may keep chats, in days. */
export const CHAT_DAYS = { min: 7, max: 730 } as const;
const days = z.number().int("Use a whole number.").min(CHAT_DAYS.min, `Use ${CHAT_DAYS.min} days or more.`).max(CHAT_DAYS.max, `Use ${CHAT_DAYS.max} days or fewer.`);
/**
 * `chat` is the one to go on with, and without it a new one starts. `turn` is made on the page, so that asking
 * again after a lost connection gives the same answer and not a second one. Earlier turns are never sent.
 */
const place = { chat: id.nullable().optional(), turn: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional() };

export const askApi = {
  ask: { method: "POST", path: "/api/ask", access: everyone, body: z.object({ question: z.string().trim().min(3, "Type a question.").max(500, "Use 500 characters or fewer."), ...place }), returns: askedView, early: answerView },
  /** A ready-made question. It uses no AI. */
  askReady: { method: "POST", path: "/api/ask/ready", access: everyone, body: z.object({ id: readyQuestion, ...place }), returns: askedView },

  /** A person's own chats. Nobody else can open them, an owner neither. */
  chats: { method: "GET", path: "/api/chats", access: everyone, query: z.object({ before: z.string().regex(/^\d{1,16}\.[A-Za-z0-9_-]{1,64}$/).optional() }), returns: z.object({ chats: z.array(chatRow), before: z.string().nullable(), /** Days without a new question until a chat is deleted. */ keepDays: z.number() }) },
  chat: { method: "GET", path: "/api/chats/:id", access: everyone, returns: chatName.extend({ turns: z.array(turnView) }) },
  renameChat: { method: "PATCH", path: "/api/chats/:id", access: everyone, body: z.object({ title: z.string().trim().min(1, "Give the chat a name.").max(80, "Use 80 characters or fewer.") }), returns: ok },
  deleteChat: { method: "DELETE", path: "/api/chats/:id", access: everyone, returns: ok },
  /** For Settings. `older` is how many chats would go tonight with that many days, and nothing about whose. */
  chatDays: { method: "GET", path: "/api/chat-days", access: ["owner"], query: z.object({ days: z.string().regex(/^\d{1,3}$/).optional() }), returns: z.object({ days: z.number(), older: z.number() }) },
  keepChats: { method: "POST", path: "/api/chat-days", access: ["owner"], body: z.object({ days }), returns: ok },

  answers: { method: "GET", path: "/api/answers", access: everyone, returns: z.object({ answers: z.array(z.object({ id, answer: answerView })) }) },
  saveAnswer: { method: "POST", path: "/api/answers", access: everyone, body: z.object({ sealed: z.string().min(1).max(100_000) }), returns: z.object({ id }) },
  deleteAnswer: { method: "DELETE", path: "/api/answers/:id", access: everyone, returns: ok },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const askActions: Record<string, [done: string, tried: string]> = {
  "answer.save": ["Saved an answer from Ask", "save an answer from Ask"],
  "answer.delete": ["Deleted a saved answer", "delete a saved answer"],
  "chat.delete": ["Deleted a chat of their own in Ask", "delete a chat in Ask"],
  "chat.keep": ["Changed how long chats are kept", "change how long chats are kept"],
};
