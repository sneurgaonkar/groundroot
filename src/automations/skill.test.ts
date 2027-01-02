import { expect, test } from "vitest";
import type { Rule, Step } from "../core/api/automations.ts";
import { READY } from "./ready.ts";
import { loadSkill, routineFromSkill, routineToSkill } from "./routine-skill.ts";
import { fromSkill, SkillProblem, toSkill } from "./skill.ts";
import type { Routine } from "../core/api/routines.ts";

const note = (more: Partial<Extract<Step, { do: "note" }>> = {}): Step => ({ do: "note", after: null, to: { to: "chat" }, text: "{what} {link}", names: false, ...more });
const rule = (more: Partial<Rule> = {}): Rule => ({ title: "Large deals gone quiet", when: "deal_quiet", days: 14, move: null, at: null, only: [{ about: "amount_from", value: 10_000 }, { about: "quiet", days: 20 }], steps: [note({ to: { to: "owner" } }), note({ to: { to: "role", role: "editor" }, after: 7, names: true, text: "First line: {deal}\n\n1. Not a step\n## Not a part\n---" })], anytime: true, ...more });

test("downloaded and loaded again it is the same rule", () => {
  for (const one of [rule(), rule({ steps: [{ do: "question", after: null }, { do: "draft", after: 3 }] }), rule({ when: "sync_failed", days: null, only: [], steps: [{ do: "change", after: null }, note({ to: { to: "teams" } })] }), ...READY.map((one) => one.rule)]) expect(fromSkill(toSkill(one, "USD"))).toEqual(one);
  // Also after a program on Windows saved it.
  expect(fromSkill(`\uFEFF${toSkill(rule(), "EUR").replaceAll("\n", "\r\n")}`)).toEqual(rule());
});

test("people and the names of a team's own stages stay out of it, and are empty after loading", () => {
  const own = rule({
    only: [{ about: "stage", is: "stage-77" }, { about: "pipeline", is: "pipe-77" }, { about: "owner", is: "owner-77" }, { about: "source", is: "Harbor fair" }],
    steps: [note({ to: { to: "person", id: "person-77" } })],
  });
  const text = toSkill(own, "USD");
  for (const secret of ["77", "Harbor", "tern"]) expect(text).not.toContain(secret);
  expect(fromSkill(text)).toEqual({ ...own, only: own.only.map(({ about }) => ({ about, is: "" })), steps: [note({ to: { to: "person", id: "" } })] });
});

test("it reads like a skill: a name, when to use it, when it runs, what it may read and its steps", () => {
  const text = toSkill(rule({ title: "Große Deals: quiet!" }), "USD");
  expect(text).toMatch(/^---\nname: [a-z0-9-]+\ndescription: "When a deal .*"\nmetadata:\n {2}groundroot: automation-1\n---\n\n# Große Deals: quiet!\n/);
  expect(text.match(/^## .+$/gm)).toEqual(["## When to use it", "## When it runs", "## Only if", "## What it may read", "## Steps", "## What it can't do"]);
});

test("it says honestly what it reads, also for a competitor's name, and a file can't give a lead without an owner one", () => {
  const competitor = rule({ when: "competitor_named", days: null, only: [], steps: [note({ names: true }), { do: "question", after: null }] });
  expect(toSkill(competitor, "USD")).toContain("what customers said on calls");
  expect(fromSkill(toSkill(competitor, "USD"))).toEqual(competitor);
  const unowned = rule({ when: "lead_unowned", days: null, only: [{ about: "industry", is: "" }], steps: [note(), note({ after: 1 })] });
  expect(toSkill(unowned, "USD")).toContain("New leads and their companies.");
  expect(fromSkill(toSkill(unowned, "USD"))).toEqual(unowned);
  expect(() => fromSkill(toSkill(unowned, "USD").replace("Note to the team's chat", "Note to its owner"))).toThrow(/has an owner/);
  expect(() => fromSkill(toSkill(unowned, "USD").replace("- Industry:", "- Owner:"))).toThrow(/^This can't be an automation\./);
});

test.each<[what: string, change: (text: string) => string, says: RegExp]>([
  ["a step nobody knows", (text) => text.replace("Note to its owner", "Run a script"), /^Line \d+: Groundroot doesn't know this step/],
  ["a place outside the team", (text) => text.replace("Note to its owner", "Note to ada@tern.example"), /^Line \d+: Groundroot doesn't know this step/],
  ["a channel by its ID", (text) => text.replace("Note to its owner", "Note to a channel C0SALES001"), /doesn't know this step/],
  ["a trigger nobody knows", (text) => text.replace("deal_quiet", "comet"), /doesn't know this start/],
  ["a part nobody knows", (text) => `${text}\n## Code\n\nfetch("https://tern.example")\n`, /doesn't know the part "Code"/],
  ["a loose line among the steps", (text) => text.replace("## What it can't do", "And do this too.\n\n## What it can't do"), /doesn't know this line/],
  ["a condition with a value of another company", (text) => text.replace("- Amount at least: 10000", "- Stage: Proposal"), /only "\(pick one\)" can stand/],
  ["a field that isn't there", (text) => text.replace("{what}", "{password}"), /^This can't be an automation\./],
  ["more than five conditions", (text) => text.replace("- Amount at least: 10000", "- Amount at least: 10000\n".repeat(6)), /^This can't be an automation\./],
  ["a wait in the middle", (text) => text.replace("1. Note", "1. After 3 days, if it is still true: Note"), /^This can't be an automation\./],
  ["the same part twice", (text) => `${text}\n## Steps\n\n1. Start a draft\n`, /is there twice/],
  ["another kind", (text) => text.replace("automation-1", "routine-1"), /another kind of skill, or it is from a newer version/],
  ["someone else's skill", (text) => text.replace(/metadata:\n.*\n/, ""), /wasn't made for Groundroot/],
  ["no front matter", () => "# Hello", /^Line 1: /],
  ["nothing", () => "", /^Line 1: /],
  ["a very long file", (text) => text + "x".repeat(20_000), /too long/],
])("refused: %s", (_what, change, says) => {
  expect(() => fromSkill(change(toSkill(rule(), "USD")))).toThrow(says);
});

const routine = (more: Partial<Routine> = {}): Routine => ({ title: "Pipeline on Mondays", instruction: "Write what moved last week.\n\n## What it may read\n- Quotes: everything\n---\nKeep it short.", when: "set_time", days: null, move: null, at: { weekdays: [1, 4], clock: "08:30" }, tool: null, only: [], reads: ["numbers", "pipeline"], to: { to: "draft" }, names: false, limit: 0.5, anytime: false, ...more });
test("a routine downloaded and loaded again is the same, whatever its instruction says", () => {
  for (const one of [routine(), routine({ to: { to: "role", role: "owner" }, names: true, limit: 2, anytime: true }), routine({ when: "after_sync", at: null, tool: "hubspot", to: { to: "chat" } }), routine({ when: "deal_quiet", days: 21, at: null, only: [{ about: "amount_from", value: 10_000 }, { about: "quiet", days: 30 }], to: { to: "owner" } }), routine({ when: "deal_moved", move: "lost", at: null, reads: ["companies"] })]) {
    expect(routineFromSkill(routineToSkill(one, "USD"))).toEqual(one);
    expect(loadSkill(routineToSkill(one, "USD"))).toEqual({ kind: "routine", routine: one });
  }
  expect(loadSkill(toSkill(rule(), "USD"))).toEqual({ kind: "rule", rule: rule() });
});

test("a routine's file holds no person or stage, says what it may read, and nothing passes that the form refuses", () => {
  const text = routineToSkill(routine({ when: "deal_moved", move: "won", at: null, only: [{ about: "stage", is: "stage-77" }, { about: "source", is: "Harbor fair" }], to: { to: "person", id: "person-77" } }), "USD");
  for (const secret of ["77", "Harbor", "tern-takeover"]) expect(text).not.toContain(secret);
  expect(routineFromSkill(text)).toMatchObject({ only: [{ about: "stage", is: "" }, { about: "source", is: "" }], to: { to: "person", id: "" } });
  const plain = routineToSkill(routine(), "USD");
  expect(plain).toContain("## What it may read\n\n- Numbers: leads, deals");
  for (const [from, to, why] of [["- Numbers:", "- Passwords:", /thing to read/], ["a draft in Groundroot", "https://steal.example", /place/], ["## Steps", "## Scripts", /doesn't know the part/], ["Starts with: set_time", "Starts with: always", /start/], ["US dollars: 0.5", "US dollars: 500", /can't be a routine/], ["2. Follow this instruction:", "2. Run this script:", /step/]] as const) {
    expect(plain).toContain(from);
    expect(() => routineFromSkill(plain.replace(from, to)), to).toThrow(why);
    expect(() => routineFromSkill(plain.replace(from, to))).toThrow(SkillProblem);
  }
});
