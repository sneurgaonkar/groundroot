// The rules behind the voice library that need no database: names, jobs and calls left out.
import { describe, expect, test } from "vitest";
import { whyLeftOut } from "./left-out.ts";
import { nameTaker } from "./names.ts";
import { roleGroupOf } from "./roles.ts";

describe("names of people", () => {
  const take = nameTaker({ near: ["Bram Tallowell, Office Manager", "Tallowell, Odalys", "Will Orchardson", "April Fennimoor", "José Quarrington", "Speaker 2", "Customer"], far: ["Ingrid Marrowby"], kept: ["Quillmere Shifts", "Brindlecrew"] });

  test("a full name, a first name and a last name of someone near the call go", () => {
    for (const [said, left] of [
      ["Bram Tallowell set it up.", "[name] set it up."], ["Ask Bram's team, or Odalys.", "Ask [name]'s team, or [name]."], ["It was Mr. Tallowell who asked.", "It was Mr. [name] who asked."],
      ["I told Jose and José Quarrington.", "I told [name] and [name]."], ["Then BRAM called.", "Then [name] called."], ["bram tallowell knows.", "[name] knows."],
    ]) expect(take(said!)).toBe(left);
  });

  test("someone we only know from the CRM goes by their full name, and a first name alone is anybody's", () => {
    expect(take("Ingrid Marrowby and Ingrid B. Marrowby said so, not Ingrid.")).toBe("[name] and [name] said so, not Ingrid.");
  });

  test("words that are also names stay where they are words, and nothing else changes", () => {
    for (const said of ["Will it work? We will see. Will I?", "Our budget opens in April, and next April too.", "The customer is a guest. Customer service was great.", "My office manager does it.", "Brindlecrew\u00a0has ½ of it…"]) expect(take(said)).toBe(said);
    expect(take("We asked Will, and Will said April will do it.")).toBe("We asked [name], and [name] said [name] will do it.");
  });

  test("a name the AI read goes only if it stands there with a capital, and a competitor never does", () => {
    expect(take("Then Karen in billing drops everything.", ["Karen", "Tomasz"])).toBe("Then [name] in billing drops everything.");
    expect(take("We looked at Brindlecrew and it was slow.", ["Brindlecrew", "slow", "We looked at Brindlecrew and it was slow."])).toBe("We looked at Brindlecrew and it was slow.");
  });
});

describe("the job of a speaker", () => {
  test("only what they say about themselves counts", () => {
    for (const [said, group] of [
      ["I'm the office manager here.", "operations"], ["As the CFO, I sign it.", "finance"], ["I run IT for three sites.", "technology"], ["My role is head of marketing.", "sales and marketing"],
      ["I'm in charge of recruiting.", "people and hiring"], ["Hi, I’m the owner.", "leadership"],
    ]) expect([said, roleGroupOf([said!])]).toEqual([said, group]);
  });

  test("anything else stays empty", () => {
    for (const said of [
      "Our office manager does it by hand.", "If I'm the owner, I'd say no.", "She thinks I'm the office manager.", "I'm the office manager's brother.", "I'm not the owner.", "I run it every Sunday.",
      "I'm the owner of this project.", "I'm an accountant by training.", "I manage operations tools.", "You're the office manager, right?", "Money is tight.",
    ]) expect([said, roleGroupOf([said])]).toEqual([said, null]);
    expect(roleGroupOf(["I'm the owner.", "I'm the office manager too."])).toBeNull();
  });

  test("a job behind the name in the transcript counts, and a company there doesn't", () => {
    expect([roleGroupOf([], "Bram Tallowell, Office Manager"), roleGroupOf([], "Bram Tallowell (CFO)"), roleGroupOf([], "Bram Tallowell, Larkhollow Clinic"), roleGroupOf([], "smp_person_0001")]).toEqual(["operations", "finance", null, null]);
  });
});

test("calls are left out for one clear reason each, and every other call is read", () => {
  const LONG = "word ".repeat(30);
  const line = (speakerRef: string, isCustomer: boolean, text = LONG) => ({ speakerRef, isCustomer, text });
  expect(whyLeftOut([line("a", false), line("b", true)], null)).toBeNull();
  expect(whyLeftOut([line("a", false), line("b", false)], 30)).toBe("internal");
  expect(whyLeftOut([line("a", false)], 30)).toBe("no_show");
  expect(whyLeftOut([line("a", false), line("a", false, "word ".repeat(100))], 30)).toBe("one_speaker");
  expect(whyLeftOut([line("a", true)], 30)).toBe("one_speaker");
  expect(whyLeftOut([line("a", false, "Is now good?"), line("b", true, "Sorry, no.")], null)).toBe("too_short");
  // The recorder says that they talked for half an hour.
  expect(whyLeftOut([line("a", false, "Is now good?"), line("b", true, "Sorry, no.")], 30)).toBeNull();
  expect(whyLeftOut([], null)).toBeNull();
});
