import { expect, test } from "vitest";
import { addUp, choose, isKept, pageAddress, type SearchPart } from "./searches.ts";

const row = (query: string, clicks: number, impressions: number, position = 5): SearchPart => ({ page: "", query, clicks, impressions, position });

test("a search with an email or a long number is never kept", () => {
  for (const one of ["maya@quillmere.example", "maya at quillmere%40x", "(202) 555-0142", "202 555 0142 who called", "invoice 8526275800", "", " ", "x".repeat(201)]) expect([one, isKept(one)]).toEqual([one, false]);
  for (const one of ["shift planner", "shift plan 2026 2027", "24/7 cover", "form 1099 2026", "top 10 rota apps"]) expect([one, isKept(one)]).toEqual([one, true]);
});

test("an address loses what stands behind it", () => {
  expect(pageAddress("https://quillmere.example/a/?q=maya#x")).toBe("https://quillmere.example/a/");
  for (const one of ["mailto:a@b.example", "not an address", "https://quillmere.example/u/a@b.example"]) expect(pageAddress(one)).toBeNull();
});

test("the same page twice adds up, and its place is weighted by views", () => {
  expect(addUp([row("a", 1, 100, 10), row("a", 2, 300, 2), row("b", 0, 0, 7)])).toEqual([row("a", 3, 400, 4), row("b", 0, 0, 7)]);
});

test("half is kept for clicks, and the rest for views", () => {
  const rows = [row("clicked", 9, 10), row("clicked too", 8, 10), row("seen", 0, 900), row("seen less", 0, 800), row("neither", 1, 11)];
  expect(choose(rows, 4).map((one) => one.query)).toEqual(["clicked", "clicked too", "seen", "seen less"]);
  expect(choose(rows, 5)).toEqual(rows);
});
