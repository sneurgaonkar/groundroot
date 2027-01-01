// Drafts that are wrong in ways an AI gets things wrong. None may be saved.
import { env } from "cloudflare:workers";
import { beforeEach, expect, test } from "vitest";
import type { AskModel } from "../ai/index.ts";
import type { Loaded } from "./store.ts";
import { addSample, db, makeWeek, NOW } from "./test-kit.ts";
import { writeReview, type Written } from "./write.ts";

type Answer = { summary: string; findings: { id: string; text: string; next: string }[] };
let drop: Loaded, pushed: Loaded, unknown: Loaded;
let whys: string[] = [];
const answers = (answer: Answer): AskModel => async (_ctx, { schema }) => {
  const read = await schema.safeParseAsync(answer);
  whys = read.success ? [] : read.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  if (!read.success) throw new Error("refused");
  return read.data;
};
const write = (review: Loaded, answer: Answer): Promise<Written> => writeReview({ env, db, now: NOW }, answers(answer), review);

/** A right answer, which each case below breaks in one place. */
function good(review: Loaded): Answer {
  const facts = review.findings.map((finding) => finding.body.ids);
  return {
    summary: `${review.findings[0]!.body.title} came in at {{${facts[0]![0]}}} this week, against a usual {{${facts[0]![2]}}}.`,
    findings: review.findings.map((finding, i) => ({ id: `n${i + 1}`, text: `${finding.body.title} came in at {{${facts[i]![0]}}}, {{${facts[i]![1]}}} ${finding.direction === "up" ? "above" : "below"} the usual {{${facts[i]![2]}}}.`, next: "Decide who looks into this first." })),
  };
}

beforeEach(async () => {
  await addSample(); // For the names that a text is checked against. The reviews themselves are made once.
  if (drop) return;
  [drop, pushed, unknown] = [await makeWeek(21), await makeWeek(22), await makeWeek(26)];
});

const summary = (text: string) => (answer: Answer) => ({ ...answer, summary: text });
const text = (value: string) => (answer: Answer) => ({ ...answer, findings: answer.findings.map((finding, i) => (i === 0 ? { ...finding, text: value } : finding)) });
const next = (value: string) => (answer: Answer) => ({ ...answer, findings: answer.findings.map((finding, i) => (i === 0 ? { ...finding, next: value } : finding)) });
const BROKEN: [string, "drop" | "pushed" | "unknown", (answer: Answer) => Answer][] = [
  ["a number it made up", "drop", summary("New leads fell to 12 this week, from {{f3}}.")],
  ["a number in words", "drop", text("New leads were cut in half, to {{f1}}.")],
  ["a share it worked out", "drop", text("New leads came in at {{f1}}, forty percent below {{f3}}.")],
  ["an ID that isn't there", "drop", text("New leads came in at {{f99}}.")],
  ["an ID without its braces", "drop", text("New leads came in at f1 this week.")],
  ["the wrong direction", "drop", text("New leads rose to {{f1}} this week.")],
  ["another finding's number", "drop", text("Ad spend came in at {{f1}} this week.")],
  ["a number of another finding under this one", "unknown", (answer) => ({ ...answer, findings: [{ ...answer.findings[0]!, text: answer.findings[1]!.text }, answer.findings[1]!] })],
  ["a cause", "drop", text("New leads fell to {{f1}} because the campaign was paused.")],
  ["a cause without that word", "drop", text("The paused campaign led to {{f1}} new leads.")],
  ["a cause as a hint", "drop", text("New leads fell to {{f1}} thanks to the pause.")],
  ["a link to an event when none was logged", "unknown", text("New leads came in at {{f1}}. The {{f2}} above usual may be related to the news.")],
  ["a customer's words", "pushed", text('Value of pushed deals came in at {{f1}}. "Budgets open in April" is what they told us.')],
  ["a customer's name", "pushed", text("Value of pushed deals came in at {{f1}}, mostly from Ashkowick.")],
  ["customers saying things nobody noted", "drop", text("New leads came in at {{f1}}, and customers said they were too busy for {{f3}}.")],
  ["a company that doesn't exist here", "unknown", text("New leads came in at {{f1}} after the Oquirrh Fair.")],
  ["last week, once the week is over", "drop", text("Last week, new leads came in at {{f1}}.")],
  ["a sentence without a source", "drop", text("New leads came in at {{f1}}. This is a real concern for the team.")],
  ["a web address", "drop", next("Check the report at reports.example.com today.")],
  ["formatting", "drop", text("**New leads** came in at {{f1}}.")],
  ["a hidden character", "drop", text("New leads\u200b came in at {{f1}}.")],
  ["a unit added to a number", "drop", text("New leads came in at {{f1}}%.")],
  ["a finding left out", "drop", (answer) => ({ ...answer, findings: answer.findings.slice(1) })],
  ["a number in the next step", "drop", next("Raise the budget to $500.")],
];

test.each(["drop", "pushed", "unknown"] as const)("a right answer for %s is taken", async (which) => {
  const review = { drop, pushed, unknown }[which];
  await expect(write(review, good(review)), whys.join("\n")).resolves.toMatchObject({ findings: review.findings.map((finding) => ({ id: finding.id })) });
});

test.each(BROKEN)("refuses %s", async (_what, which, broken) => {
  const review = { drop, pushed, unknown }[which];
  await expect(write(review, broken(good(review)))).rejects.toThrow("refused");
  // It gets told what to do better on its second try.
  expect(whys.length).toBeGreaterThan(0);
});
