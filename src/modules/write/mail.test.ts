import { expect, test } from "vitest";
import { choicesIn, firstPick, mailFrom, mailLink, MOST_LINK } from "./mail.ts";

const EMAIL = "## Subject lines\n\n- Three sites, one *schedule*\n- The gap on Monday\n\n## Email\n\nHello **Ann**,\n\n- One thing\n\nBye\n\n## Nudge\n\nOne more thought.";
const fields = (href: string) => [...new URLSearchParams(href.slice(href.indexOf("?") + 1).replaceAll("+", "%2B"))];

test("an email opens with its first subject and its first part, and a person can pick others", () => {
  const choices = choicesIn(EMAIL);
  expect(choices).toEqual({ subjects: ["Three sites, one schedule", "The gap on Monday"], parts: [{ name: "Email", text: "Hello Ann,\n\n- One thing\n\nBye" }, { name: "Nudge", text: "One more thought." }] });
  expect(mailFrom(EMAIL, firstPick(choices))).toEqual({ subject: "Three sites, one schedule", text: "Hello Ann,\n\n- One thing\n\nBye" });
  expect(mailFrom(EMAIL, { subject: 1, part: 1 })).toEqual({ subject: "The gap on Monday", text: "One more thought." });
  expect(mailFrom(EMAIL, { subject: 0, part: null })!.text).toBe("Email\n\nHello Ann,\n\n- One thing\n\nBye\n\nNudge\n\nOne more thought.");
  for (const pick of [{ subject: 2, part: 0 }, { subject: 0, part: 2 }]) expect(mailFrom(EMAIL, pick)).toBeNull();
});

test("a draft without a subject line opens whole and without a subject", () => {
  const post = "## Post\n\nA line.\n\n## Other first lines\n\n1. Another.";
  expect(firstPick(choicesIn(post))).toEqual({ subject: null, part: null });
  expect(mailFrom(post, { subject: null, part: null })).toEqual({ subject: "", text: "Post\n\nA line.\n\nOther first lines\n\n1. Another." });
  expect(mailFrom("Only a line.", { subject: null, part: null })).toEqual({ subject: "", text: "Only a line." });
  // Nothing but subject lines: they are the text then.
  expect(mailFrom("## Subject lines\n\n- One", { subject: null, part: null })!.text).toBe("Subject lines\n\n- One");
  expect(mailFrom("", { subject: null, part: null })).toBeNull();
  // Signs that nobody sees don't make a part.
  expect(choicesIn("## Empty\n\n\u200B\n\n## Post\n\nA\u200B line.").parts).toEqual([{ name: "Post", text: "A line." }]);
});

test("the link names no address, whatever stands in the draft", () => {
  for (const words of ["x&to=eve@vantrell.example", "x?bcc=eve@vantrell.example", "x\r\nBcc: eve@vantrell.example", "eve@vantrell.example", "#&cc=eve@vantrell.example", "100% + more"]) {
    const { href } = mailLink({ subject: words, text: words });
    expect(href).toMatch(/^mailto:\?subject=[^&?#@\s]*&body=[^&?#@\s]*$/);
    expect(fields(href).map(([name]) => name)).toEqual(["subject", "body"]);
    expect(fields(href).map(([, value]) => value)).toEqual([words, words]);
  }
  expect(mailLink({ subject: "", text: "One\n\nTwo \ud800" }).href).toBe("mailto:?subject=&body=One%0D%0A%0D%0ATwo%20%EF%BF%BD");
});

test("a text that is too long is left out whole, and never cut", () => {
  const room = MOST_LINK - "mailto:?subject=Hi&body=".length;
  expect(mailLink({ subject: "Hi", text: "x".repeat(room) })).toMatchObject({ whole: true });
  expect(mailLink({ subject: "Hi", text: "x".repeat(room + 1) })).toEqual({ whole: false, href: "mailto:?subject=Hi" });
  // The longest subject there is still fits, in any script.
  const [subject] = choicesIn(`## Subject line\n\n${"語".repeat(200)}\n\n## Email\n\nText.`).subjects;
  const long = mailLink({ subject: subject!, text: "x".repeat(2_000) });
  expect(long.whole).toBe(false);
  expect(long.href.length).toBeLessThanOrEqual(MOST_LINK);
  expect(choicesIn(`## Subject line\n\n${"x".repeat(201)}\n\n## Email\n\nText.`).subjects).toEqual([]);
});
