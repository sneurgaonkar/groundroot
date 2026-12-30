// Made-up answers for the Ask page.
import type { Returns } from "../../src/core/contract.ts";
import type { Body } from "../../src/modules/ask/output.ts";

type Answer = Returns<"ask">["answer"];
export const ASK: Body = {
  ai: "on",
  examples: ["How did new leads change last week, and from which channel?", "What do customers say when they mention a competitor?"],
  ready: [{ id: "leads_week", label: "How many new leads did we get last week?" }, { id: "customers_price", label: "What do customers say about price?" }],
};
export const ANSWER: Answer = {
  kind: "answer", question: "how many leads last week?",
  lines: [
    [{ kind: "text", text: "You got ", source: null }, { kind: "number", text: "31", source: "s1" }, { kind: "text", text: " new leads last week.", source: null }],
    [{ kind: "text", text: "Marlow Clinics said: ", source: null }, { kind: "quote", text: "We found you through a colleague.", source: "s2" }],
  ],
  notes: ["Late: New leads may be missing the newest days."], table: null,
  sources: [
    { id: "s1", kind: "number", label: "New leads, last week (Feb 22 to Feb 28, 2027)", detail: "Contacts created in your CRM.", link: "/m/numbers?metric=leads&from=2027-02-22&to=2027-02-28" },
    { id: "s2", kind: "quote", label: "First call with Marlow Clinics", detail: "Feb 24, 2027, 3:10 into the call", link: null },
  ],
  next: null, askedAt: "2027-03-01T15:00:00.000Z", sample: true,
};
export const PLAIN: Answer = {
  ...ANSWER, kind: "plain", question: "How many new leads did we get last week?", notes: [],
  lines: ["31", "52"].map((value, i) => [{ kind: "text", text: `New leads, ${i ? "the week before" : "last week"}: `, source: null }, { kind: "number", text: value, source: "s1" }]),
  table: { title: "New leads, week by week", rows: [{ label: "Feb 22 to Feb 28, 2027", value: "31" }] }, sources: [ANSWER.sources[0]!],
};
export const stop = (kind: "refused" | "not_found", what: string, next: string): Answer => ({ ...ANSWER, kind, question: "How many leads will we get next month?", lines: [[{ kind: "text", text: what, source: null }]], notes: [], sources: [], next });
type Turn = Returns<"chat">["turns"][number];
export const turn = (answer: Answer, more: Partial<Turn> = {}): Turn => ({ id: "turn-1", answer, sealed: "signed.answer", reading: null, looked: [{ what: "Numbers: New leads", link: "/m/numbers?metric=leads&from=2027-02-22&to=2027-02-28" }], ...more });
export const given = (answer: Answer, more: Partial<Turn> = {}): Returns<"ask"> => ({ ...turn(answer, more), chat: { id: "chat-1", title: answer.question } });
export const CHATS: Returns<"chats"> = { chats: [{ id: "chat-1", title: "How many leads last week?", lastAt: "2027-03-01T15:00:00.000Z" }, { id: "chat-2", title: "Prices for the board meeting", lastAt: "2027-02-20T15:00:00.000Z" }], before: null, keepDays: 90 };
