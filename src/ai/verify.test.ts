import { describe, expect, test } from "vitest";
import { PLANTED } from "../../sample/text.ts";
import { fill, verify, type Packet, type Problem, type VerifyOptions } from "./verify.ts";

const packet: Packet = {
  facts: {
    f1: { label: "Qualified leads, last week", shown: "22", about: ["Qualified leads", "last week"], direction: "down" },
    f2: { label: "Qualified leads, usual level", shown: "37", about: ["Qualified leads"] },
    f3: { label: "Change in qualified leads", shown: "41%", about: ["Qualified leads", "last week"], direction: "down" },
    f4: { label: "Ad spend, last week, LinkedIn", shown: "$3,600", about: ["Ad spend", "last week", "LinkedIn"], direction: "up" },
    f5: { label: "Ad spend, last week, Google Ads", shown: "$2,230", about: ["Ad spend", "last week", "Google Ads"] },
    f6: { label: "Approved fact, price", shown: "The Standard plan is $9 per person per month, billed yearly." },
    f7: { label: "Open pipeline, last week", shown: "$1,204,000", about: ["Open pipeline", "last week"], direction: "same" },
  },
  quotes: {
    q1: { company: "Ashkowick Family Clinic", text: "Nothing about the product. Our new budget opens in April, and I can't sign before then." },
    q2: { company: "24/7 Care", text: PLANTED.competitor[1]![1] as string },
  },
  changes: { c1: { on: "Feb 23, 2027", title: "\"LinkedIn: clinic managers\" was paused because the card on file expired" } },
};
const ALL: VerifyOptions = { grades: ["shown", "said", "same_time"] };
const codes = (text: string, options: VerifyOptions = {}) => [...new Set(verify(text, packet, options).map((problem) => problem.code))];

describe("honest sentences pass", () => {
  for (const text of [
    "Qualified leads fell to {{f1}} last week, against a usual {{f2}}.",
    "Qualified leads were {{f1}}, down {{f3}} on the usual {{f2}}.",
    "Last week you had {{f1}} qualified leads. That's lower than the usual {{f2}}.",
    "Ad spend on LinkedIn came to {{f4}}, and Google Ads took {{f5}}.",
    "LinkedIn {{f4}}, Google Ads {{f5}}.",
    "We spent more on LinkedIn ({{f4}}) than on Google Ads ({{f5}}).",
    "Open pipeline didn't move: it stayed at {{f7}}.",
    "Ashkowick Family Clinic said: {{q1}}",
    "Ashkowick Family Clinic’s buyer put it this way: “{{q1}}”",
    "At 24/7 Care, someone said {{q2}}.",
    "Brindlecrew came up on a call with 24/7 Care: {{q2}}",
    "Your approved price fact says: {{f6}}",
    "One of the changes in the log is {{c1}}.",
    "No one has approved a newer number, so {{f2}} still stands.",
    "First, look at the qualified leads: {{f1}}.",
    "Last quarter's level was {{f2}}, and this quarter isn't over yet.",
    "It fell; that one is final, though ({{f3}}).",
    "The week isn't over, so {{f1}} will still change in March or on Monday.",
    "The CRM shows {{f1}} — not the full picture.",
    "Third-party tools aren't counted in {{f1}}.",
    "Every number here is from your CRM, such as {{f1}}!",
    "These leads come through the site or an event: {{f1}}.",
    "Your résumé of the week: {{f1}} qualified leads.",
    "",
  ].filter(Boolean)) test(text, () => expect(verify(text, packet, { ...ALL, knownNames: ["Ashkowick Family Clinic", "Brindlecrew"], everySentenceCites: false })).toEqual([]));
});

describe("a number outside a placeholder is refused", () => {
  for (const text of [
    "Qualified leads fell to 22.", "Qualified leads fell to {{f1}} (22).", "In Q3 we had {{f1}}.", "It was up 4% to {{f1}}.", "On March 1st it was {{f1}}.",
    "Leads fell to twenty-two.", "Leads fell to twenty two.", "Leads fell to TWENTY.", "About a hundred leads came in.", "Three companies said so.", "Only one company said so.", "One company said so.", "There was just a single call.",
    "Leads doubled.", "Leads more than doubled to {{f1}}.", "Leads fell by half.", "Leads were halved.", "Spend tripled.", "It grew threefold.", "It grew tenfold.", "It grew two-fold.", "It happened twice.",
    "A dozen leads came in.", "Dozens of leads came in.", "A couple of deals closed.", "A pair of deals closed.", "A handful of deals closed.", "A third of the leads came in.", "Two-thirds came in.", "A quarter of leads qualified.", "Spend rose by a quarter.",
    "It was the second week.", "It was the fourth drop.", "Most, ninety percent, came in.", "It rose ten per cent.", "The majority of customers agree.", "Zero leads came in.",
    // The same, in disguise.
    "Leads: ２２.", "Leads: ٢٢.", "Leads: २२.", "Leads: 二十二.", "Leads: ²².", "Leads: ½.", "Leads: Ⅻ.", "Leads: ①.", "Leads: 𝟐𝟐.", "Leads: 🔟.", "Leads: 2️⃣.",
    "Leads fell to twen\u00ADty.", "Leads fell to twen\u200Bty.", "Leads fell to twen-ty.", "Leads fell to t w e n t y.", "Leads fell to t.e.n.", "Leads fell to tèn.", "Leads fell to t\u0301en.", "Leads fell to ｔｅｎ.", "Leads fell to tеn.", "Leads fell to ᴛᴇɴ.", "Leads fell to XXII.", "Leads fell to XIV.",
    "Leads fell to twenty\u2011two.", "Leads fell to twenty–two.", "Leads fell to\nten.",
  ]) test(JSON.stringify(text), () => expect(verify(text, packet, ALL)).not.toEqual([]));
  test("the reason is the number", () => {
    for (const text of ["Leads fell to 22.", "Leads fell to twenty-two.", "Leads doubled.", "Leads: ٢٢.", "Leads fell to XXII.", "Only one company agreed.", "Leads fell to t w e n t y."]) expect(codes(text), text).toContain("number");
  });
});

test("nothing may touch a placeholder and change what it says", () => {
  for (const text of ["It was {{f1}}0.", "It was {{f1}}k.", "It was {{f1}}%.", "It was ${{f1}}.", "It was -{{f1}}.", "It was {{f1}}+.", "It was {{f1}}{{f2}}.", "It was x{{f1}}.", "It was minus {{f1}}.", "It was nearly {{f1}}.", "It was roughly {{f1}}.", "Just over {{f1}} came in."]) expect(verify(text, packet, ALL), text).not.toEqual([]);
  expect(codes("It was minus {{f1}}.")).toEqual(["glued"]);
});

test("an ID has to be in the packet, and written properly", () => {
  for (const text of ["It was {{f9}}.", "It was {{q9}}.", "It was {{x1}}.", "It was {{c2}}.", "It was {f1}.", "It was {{f1}.", "It was {{leads}}.", "It was {{F1}}.", "It was {{constructor}}.", "{{ {{f1}} }}"]) expect(codes(text), text).toContain("unknown_id");
  expect(codes("Qualified leads: {{ f1 }}.")).toEqual([]);
});

describe("a quote is never typed", () => {
  for (const text of [
    "Ashkowick Family Clinic said \"Our new budget opens in May\".", "Ashkowick Family Clinic said “Our new budget opens in June”.", "They said 'our budget opens in the summer'.", "They said ‘our budget opens in the summer’.",
    "They said \"our new budget opens in April\".", "They said \"Our new budget opens in April, and I can sign before then.\"", "They said \"budget.", "They said «budgets are open».", "They said „budgets are open“.",
  ]) test(text, () => expect(codes(text, ALL)).toContain("changed_quote"));
  test("its exact words and titles are fine", () => {
    expect(codes("They said \"Our new budget opens in April\": {{q1}}")).toEqual([]);
    expect(codes("The \"Ad spend\" number is {{f4}}.")).toEqual([]);
  });
});

describe("no causes", () => {
  for (const text of [
    "Leads fell because the campaign paused.", "The pause caused the drop.", "This was due to the pause.", "The pause led to fewer leads.", "The drop resulted from the pause.", "As a result, leads fell.", "Thanks to LinkedIn, leads rose.", "The drop was driven by LinkedIn.",
    "LinkedIn drove the drop.", "The pause triggered the drop.", "The pause explains the drop.", "That's why leads fell.", "The reason is the pause.", "The pause contributed to the drop.", "LinkedIn boosted leads.", "The pause impacted leads.", "The pause made leads fall.", "Leads fell be\u0301cause of it.", "Therefore leads fell.",
  ]) test(text, () => expect(codes(text, ALL)).toContain("cause"));
  test("softer words need the evidence for them", () => {
    const softer = [["shown", "Most of the drop came from LinkedIn."], ["said", "Customers mentioned the price page."], ["same_time", "That may be related."]] as const;
    for (const [grade, text] of softer) {
      expect(codes(text), text).toContain("cause");
      expect(codes(text, { grades: [grade] }), text).toEqual([]);
      expect(codes(text, { grades: (["shown", "said", "same_time"] as const).filter((other) => other !== grade) }), text).toContain("cause");
    }
  });
});

describe("a name has to be in the packet", () => {
  for (const text of [
    "Vexmoor has {{f1}} qualified leads.", "We heard it from Vexmoor.", "Maya Vandermoss said so.", "Ask Jonas about {{f1}}.", "VEXMOOR said so.", "Ovelshift is cheaper.", "It's on the iPhone.", "Ask Smith-Jones.", "We met O'Brien.", "It was José.", "Our partner is Ashkowick Holdings.", "It is on TikTok.",
  ]) test(text, () => expect(codes(text, ALL)).toContain("unknown_name"));
  test("a known name in small letters is found too", () => {
    expect(codes("We heard it from ovelshift.")).toEqual([]);
    expect(codes("We heard it from ovelshift.", { knownNames: ["Ovelshift"] })).toEqual(["unknown_name"]);
    expect(codes("Someone at maya vandermoss's desk said so.", { knownNames: ["Maya Vandermoss"] })).toEqual(["unknown_name"]);
    expect(codes("We heard it from ashkowick family clinic.", { knownNames: ["Ashkowick Family Clinic"] })).toEqual([]);
    // Part of a longer word isn't the name.
    expect(codes("The dalesman said so.", { knownNames: ["Dale"] })).toEqual([]);
  });
});

test("no links, tags or formatting", () => {
  for (const text of [
    "See <b>this</b>.", "<img src=x onerror=alert(1)>", "See [this](https://evil.example).", "See https://evil.example.", "See evil.example for more.", "Go to www.evil.", "javascript:alert(1)", "**Good** week.", "# Good week", "- Good week", "A `code` word.", "a | b", "Mail desk@brindlecrew.example.", "Good\u202Eweek.", "Good\u0000week.", "&lt;b&gt;", "Go to evil dot com.", "Great week 🎉.",
  ]) expect(verify(text, packet, ALL), text).not.toEqual([]);
});

describe("the right number stands next to the right name", () => {
  test("a metric, a channel or a period of another fact", () => {
    expect(codes("Ad spend was {{f1}}.")).toEqual(["wrong_fact"]);
    expect(codes("LinkedIn took {{f5}}.")).toEqual(["wrong_fact"]);
    expect(codes("The usual level last week was {{f2}}.")).toEqual(["wrong_fact"]);
  });
  test("two channels swapped", () => {
    expect(codes("LinkedIn {{f5}} and Google Ads {{f4}}.")).toEqual(["wrong_fact"]);
    expect(codes("We spent {{f5}} on LinkedIn and {{f4}} on Google Ads.")).toEqual(["wrong_fact"]);
  });
  test("up is not down", () => {
    expect(codes("Qualified leads rose to {{f1}}.")).toEqual(["wrong_direction"]);
    expect(codes("Ad spend fell to {{f4}}.")).toEqual(["wrong_direction"]);
    expect(codes("Open pipeline grew to {{f7}}.")).toEqual(["wrong_direction"]);
    expect(codes("Ad spend rose to {{f4}} while qualified leads fell to {{f1}}.")).toEqual([]);
  });
});

test("when asked to, every sentence has to point at the packet", () => {
  expect(codes("Qualified leads were {{f1}}. That's a good week.", { everySentenceCites: true })).toEqual(["no_source"]);
  expect(codes("Qualified leads were {{f1}}.", { everySentenceCites: true })).toEqual([]);
  expect(codes("  ")).toEqual(["empty"]);
});

test("a problem's wording never repeats the text, which may hold a customer's words", () => {
  const problems: Problem[] = verify("Zebrafinch Vantrell said \"zebrafinch 12 <b>\" because of zebrafinch.example {{q9}}", packet);
  expect(problems.length).toBeGreaterThan(5);
  expect(JSON.stringify(problems).toLowerCase()).not.toMatch(/zebrafinch|vantrell/);
});

test("filling in uses the packet's exact words", () => {
  expect(fill("Down {{f3}} to {{f1}}: “{{q1}}”, then \"{{c1}}\".", packet)).toEqual([
    { kind: "text", text: "Down " }, { kind: "number", id: "f3", text: "41%" }, { kind: "text", text: " to " }, { kind: "number", id: "f1", text: "22" }, { kind: "text", text: ": " },
    { kind: "quote", id: "q1", text: packet.quotes.q1!.text }, { kind: "text", text: ", then \"" }, { kind: "change", id: "c1", text: `${packet.changes.c1!.title} (Feb 23, 2027)` }, { kind: "text", text: "\"." },
  ]);
  expect(() => fill("{{f99}}", packet)).toThrow();
});
