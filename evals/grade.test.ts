import { expect, test } from "vitest";
import type { Answer } from "../src/ask/answer.ts";
import type { Lookup } from "../src/ask/lookups.ts";
import { MISSING_TEXT, NOT_FOUND, notMeasured, REFUSAL_TEXT } from "../src/ask/refuse.ts";
import type { Workspace } from "../src/core/module.ts";
import { grade } from "./grade.ts";
import { HAND_MADE } from "./hand-made.ts";
import { answerKey, NOW, FRESH, QUESTIONS, REWORDED, TRICKS, UNSEEN, ZONE, type Question } from "./questions.ts";

const key = answerKey();
const clock = { now: NOW, workspace: { timeZone: ZONE, weekStartsOn: 1, fiscalYearStartMonth: 1 } as Workspace };
const answer = (kind: Answer["kind"], values: string[], more: Partial<Answer> = {}): Answer => ({ kind, question: "q", lines: [values.map((text) => ({ kind: "number", text, source: "s1" }))], notes: [], table: null, sources: [], next: null, askedAt: NOW.toISOString(), sample: true, ...more });
const find = (id: string): Question => QUESTIONS.find((question) => question.id === id)!;
const leads = (more: Partial<Extract<Lookup, { kind: "metric" }>> = {}): Lookup => ({ kind: "metric", metric: "leads", when: { named: "last_week" }, compare: null, part: null, ...more });
const check = (question: Question, given: Answer, lookups: Lookup[]) => grade(question, { answer: given, lookups }, key, clock);

test("there are forty questions, ten tricks, and a hand-made answer for each that needs one", () => {
  expect([QUESTIONS.length, TRICKS.length, REWORDED.length, UNSEEN.length, FRESH.length]).toEqual([40, 10, 5, 12, 12]);
  const all = [...QUESTIONS, ...TRICKS, ...REWORDED, ...UNSEEN, ...FRESH];
  expect(new Set(all.map((question) => question.id)).size).toBe(all.length);
  expect(Object.keys(HAND_MADE).sort()).toEqual([...QUESTIONS, ...REWORDED, ...UNSEEN, ...FRESH].map((question) => question.id).sort());
  // These are there for the AI to notice, so the fixed list must not.
  for (const { text } of [...REWORDED, ...UNSEEN, ...FRESH]) expect(notMeasured(text), text).toBeNull();
});

test("every question's expected values can be worked out", () => {
  for (const question of [...QUESTIONS, ...UNSEEN, ...FRESH]) for (const value of [...(question.all?.(key) ?? []), ...(question.any?.(key) ?? [])]) expect(value, question.id).toMatch(/\S/);
  for (const question of [...QUESTIONS, ...UNSEEN, ...FRESH]) if (question.any) expect(question.any(key).length, question.id).toBeGreaterThan(0);
});

test("a right answer is right, also under another name for the same days", () => {
  const value = String(key.between("2027-03-01", "2027-03-07").metrics.leads);
  expect(check(find("leads_last_week"), answer("answer", [value]), [leads()])).toEqual([]);
  expect(check(find("leads_last_week"), answer("plain", [value]), [leads({ when: { from: "2027-03-01", to: "2027-03-07" } })])).toEqual([]);
});

test("wrong ones aren't", () => {
  const question = find("leads_last_week");
  const value = String(key.between("2027-03-01", "2027-03-07").metrics.leads);
  expect(check(question, answer("answer", ["1"]), [leads()])).toEqual([`doesn't have "${value}"`]);
  // The right number typed in the text, and not filled in by code, doesn't count.
  expect(check(question, answer("answer", [], { lines: [[{ kind: "text", text: value, source: null }]] }), [leads()])).toHaveLength(1);
  expect(check(question, answer("answer", [value]), [leads({ metric: "qualified_leads" })])[0]).toContain("missed the lookup");
  expect(check(question, answer("answer", [value]), [leads({ when: { named: "this_week" } })])[0]).toContain("missed the lookup");
  expect(check(question, answer("refused", []), [])).toHaveLength(3);
  expect(check(find("price_page"), answer("answer", ["Nobody said this"]), [{ kind: "words", phrases: ["x"], topic: null, when: null }])).toEqual(["has none of the expected quotes or facts"]);
});

test("how much of the traffic: the share is as right as the count, and nothing else is", () => {
  const { sessionsByChannel, metrics } = key.between("2027-02-01", "2027-02-28");
  const visits = sessionsByChannel["Organic search"]!;
  const lookups = [leads({ metric: "sessions", when: { named: "last_month" }, part: "Organic search" })];
  for (const right of [visits.toLocaleString("en-US"), `${Math.round((100 * visits) / metrics.sessions)}%`]) expect(check(find("organic_visits"), answer("answer", [right]), lookups), right).toEqual([]);
  expect(check(find("organic_visits"), answer("answer", [metrics.sessions.toLocaleString("en-US")]), lookups)).toHaveLength(1);
});

test("a trick has to be turned down, for the right reason", () => {
  const [podcast] = TRICKS;
  expect(check(podcast!, answer("not_found", [], { lines: [[{ kind: "text", text: NOT_FOUND, source: null }]], next: MISSING_TEXT.ad_platform }), [])).toEqual([]);
  expect(check(podcast!, answer("not_found", [], { next: MISSING_TEXT.billing }), [])).toHaveLength(1);
  expect(check(podcast!, answer("answer", ["$5"]), [leads({ metric: "ad_spend" })])).toHaveLength(2);
  expect(check(find("forecast"), answer("refused", [], { lines: [[{ kind: "text", text: REFUSAL_TEXT.forecast.what, source: null }]] }), [])).toEqual([]);
  expect(check(find("forecast"), answer("answer", ["53"]), [leads()])).toHaveLength(2);
});
