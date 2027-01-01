import { expect, test } from "vitest";
import { TOPICS } from "../ask/words.ts";
import { FACT_TYPES } from "../db/schema.ts";
import { FACT_KINDS, GROUPS, QUOTE_TOPICS, readRecipe, writeRecipe } from "./format.ts";
import { recipeFiles } from "./index.gen.ts";
import { RECIPES } from "./index.ts";

const FILE = recipeFiles.battlecard!;
const problems = (file: string) => { const read = readRecipe(file); return "problems" in read ? read.problems : []; };

test("23 recipes ship, each with its own name, and every group has one", () => {
  expect(RECIPES.size).toBe(23);
  const all = [...RECIPES.values()];
  for (const field of ["title", "about", "write"] as const) expect(new Set(all.map((recipe) => recipe[field])).size).toBe(23);
  expect(new Set(all.map((recipe) => recipe.group))).toEqual(new Set(GROUPS));
  for (const recipe of all) expect(new Set(recipe.sections.map((section) => section.name)).size, recipe.title).toBe(recipe.sections.length);
});

test("every email recipe has the reminder, and no other one", () => {
  expect([...RECIPES].filter(([, recipe]) => recipe.email).map(([name]) => name).sort()).toEqual([...RECIPES].filter(([, recipe]) => recipe.group === "Email").map(([name]) => name).sort());
});

test.each([
  ["event-invitation", ["Subject lines", "Invitation", "Reminder"], /time zone and the place/],
  ["partner-pitch", ["Subject lines", "Email", "Nudge"], /what the other side gets before it says what you want/],
  ["questions-page", ["Page title and opening", "Questions and answers", "Still not sure?"], /yes, no or how much in its first sentence/],
  ["trade-show-follow-up", ["Subject lines", "Email after a real talk", "Email after a quick hello"], /the one this person told you about/],
  ["renewal-brief", ["Where it stands", "What they got out of it", "What went wrong", "What to ask them", "What to propose", "If they want to leave"], /came from the customer or from your own records/],
  ["reopen-a-lost-deal", ["Subject lines", "Email"], /has to do with the reason they gave/],
  ["ask-for-a-referral", ["Subject lines", "Email", "Text to forward"], /isn't tied to a renewal/],
  ["contact-who-moved", ["Subject lines", "Email", "Second note"], /Don't guess their new work address/],
])("%s writes its parts from what is approved, leaves blanks for the rest and says what to check", (name, parts, check) => {
  const recipe = RECIPES.get(name)!;
  expect(recipe.sections.map((section) => section.name)).toEqual(parts);
  expect(recipe.sections.every((section) => section.hint !== "") && recipe.ask.every((question) => question.hint !== "")).toBe(true);
  expect(recipe.check.join(" ")).toMatch(check);
  expect(recipe.write).toMatch(/approved fact/);
  expect(recipe.write).toMatch(/leave a blank in square brackets/);
});

test("the recipes about one person take what was said from the answers, and make a no easy", () => {
  for (const [name, says] of [
    ["trade-show-follow-up", /comes only from the answers/], ["renewal-brief", /comes only from the answers/], ["reopen-a-lost-deal", /comes only from the answers/], ["ask-for-a-referral", /comes only from the answers/], ["contact-who-moved", /come only from the answers/],
    ["reopen-a-lost-deal", /Make no easy/], ["ask-for-a-referral", /Say in plain words that no is fine/], ["contact-who-moved", /The first sentence congratulates them/],
  ] as const) expect(RECIPES.get(name)!.write, name).toMatch(says);
});

test("the lists are the ones the database and the search use", () => {
  expect([...FACT_KINDS]).toEqual([...FACT_TYPES]);
  expect([...QUOTE_TOPICS]).toEqual([...TOPICS]);
});

test("a recipe that is read and written again is the same", () => {
  for (const [name, recipe] of RECIPES) expect(readRecipe(writeRecipe(recipe)), name).toEqual({ recipe });
  expect(readRecipe(FILE.replaceAll("\n", "\r\n"))).toEqual({ recipe: RECIPES.get("battlecard") });
});

test("each mistake is explained", () => {
  const cases: [from: string | RegExp, to: string, says: RegExp][] = [
    [/^---\n/, "", /Start with a line/], ["title: Battlecard\n", "", /title: Fill this in/], ["group: Selling", "group: Misc", /group: Use one of: Selling/],
    ["facts: company", "facts: secrets", /these kinds of facts: company/], ["quotes: competitor", "quotes: gossip", /these quote topics/], ["words: 250 to 420", "words: long", /150 to 250/],
    ["words: 250 to 420", "words: 420 to 250", /must be the smaller/], ["email: no", "email: maybe", /"yes" or "no"/], ["email: no", "email: no\nsend: yes", /isn't a setting we know: "send: yes"/],
    ["email: no", "email: no\nnumbers: profit last_week", /these numbers/], ["email: no", "email: no\nalso: contacts", /may only list/], [/ask:\n/, "ask:\n- A?\n- B?\n", /3 questions at most/],
  ];
  for (const [from, to, says] of cases) expect(problems(FILE.replace(from, to)).join(" "), String(from)).toMatch(says);
  expect(problems(FILE)).toEqual([]);
});
