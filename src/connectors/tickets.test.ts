import { expect, test } from "vitest";
import { isKnownTopic, isUrgentWord, stateFrom, topicWord } from "./tickets.ts";

test("the words for how a ticket stands", () => {
  expect(["Open", "new", "In-Progress", "on hold", "Waiting on us"].map(stateFrom)).toEqual(Array(5).fill("open"));
  expect(["Pending", "waiting_on_customer", "Snoozed"].map(stateFrom)).toEqual(Array(3).fill("waiting"));
  expect(["Solved", "closed", "Resolved"].map(stateFrom)).toEqual(Array(3).fill("closed"));
  expect(stateFrom("Zebra")).toBeNull();
});
test("only the top of a list is urgent", () => {
  expect(["Urgent", "CRITICAL", "p1"].every(isUrgentWord)).toBe(true);
  expect(["High", "", "Normal", "not urgent"].some(isUrgentWord)).toBe(false);
});
test("a topic is a short category and never something that could be a sentence or a contact", () => {
  for (const word of ["Billing", "Login & access", "Product::Calendar", "Único", "Tier 2"]) expect(topicWord(word)).toBe(word);
  expect(topicWord("  Shift \n swaps ")).toBe("Shift swaps");
  for (const word of ["", "I can't log in", "It broke again on Monday morning", "dana@harborlane.example", "harborlane.example", "Order 48213", "555 0100", "Why?", "x", "a".repeat(41)]) expect(topicWord(word), word).toBeNull();
  expect([isKnownTopic("billing"), isKnownTopic("Feature_Request"), isKnownTopic("Dana Reyes")]).toEqual([true, true, false]);
});
