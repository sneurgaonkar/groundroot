import { describe, expect, test } from "vitest";
import type { Role } from "./http.ts";
import { findPages } from "./find-pages.ts";
import { actionsFor, fixedFor, isOpen, pagesFor } from "./page-list.ts";

const view = (name: string, title: string, description: string, more: object = {}) => ({
  name, title, description, menu: { group: "main" as const, note: null }, release: 1, roles: ["owner", "editor", "reader"] as Role[], enabled: true, dataReady: true, needs: [] as string[], reads: [] as string[], pages: [], actions: [], ...more,
});
const page = (name: string, title: string, section: string, description: string, reads: string[] = []) => ({ name, title, section, description, needs: [], reads, dataReady: true });
const MODULES = [
  view("numbers", "Numbers", "Leads, pipeline, visits and spend, each with the rows behind it."),
  view("reports", "Reports", "Longer views of the same numbers.", { pages: [
    page("wins", "Wins and losses", "Sales", "Which deals were won or lost, and to whom.", ["deals"]),
    page("companies", "Company sizes", "Sales", "How large the companies are that you sell to."),
    page("money", "Spending", "Marketing", "What each channel cost.", ["daily_metrics"]),
  ] }),
  view("hidden", "Hidden wins", "Switched off.", { enabled: false }),
  view("tools", "Connections", "The tools your numbers come from.", { roles: ["owner", "editor"], menu: { group: "setup" as const, note: null } }),
];
const titles = (role: Role, text: string, how = {}) => findPages(pagesFor(role, MODULES), text, how).map((one) => one.title);

test("one list has every page someone can open: each module's own, its others by section, and the fixed ones", () => {
  expect(pagesFor("reader", MODULES).map(({ to, section }) => [to, section])).toEqual([
    ["/m/numbers", "Pages"], ["/m/reports", "Pages"], ["/m/reports/wins", "Sales"], ["/m/reports/companies", "Sales"], ["/m/reports/money", "Marketing"], ["/settings", "Set up"], ["/assistant", "Set up"],
  ]);
  expect(pagesFor("owner", MODULES).map((one) => one.to)).toEqual(expect.arrayContaining(["/m/tools", "/people", "/your-data", "/activity", "/health"]));
  expect(pagesFor("editor", MODULES).map((one) => one.to)).not.toContain("/people");
  expect(fixedFor("reader").map((one) => one.to)).toEqual(["/settings", "/assistant"]);
});

describe("finding a page", () => {
  test.each([
    ["num", ["Numbers", "Reports", "Spending"]], ["NUMBERS", ["Numbers", "Reports", "Spending"]], ["sales", ["Wins and losses", "Company sizes"]], ["won deal", ["Wins and losses"]],
    ["company", ["Company sizes"]], ["companies", ["Company sizes"]], ["who did we lose deals to", []], ["spend", ["Spending", "Numbers"]], ["ad numbers", ["Spending"]], ["", []], ["  ?!", []], ["zebra", []],
  ])("%s", (text, expected) => expect(titles("reader", text)).toEqual(expected));

  test("a page that is off or closed to the role isn't found, whatever is typed", () => {
    for (const text of ["hidden", "connections", "tools", "people", "health"]) expect(titles("reader", text)).not.toEqual(expect.arrayContaining([expect.stringMatching(/Hidden|Connections|People|Health/)]));
    expect(titles("editor", "connections")).toEqual(["Connections"]);
  });

  test("a question needs only part of its words to match, and the page with most of them comes first", () => {
    expect(titles("reader", "Which page shows what our podcast cost per channel?")).toEqual([]);
    expect(titles("reader", "Which page shows what our podcast cost per channel?", { part: 0.5, most: 1 })).toEqual(["Spending"]);
  });
});

test("a link is open when its page is in the list, whatever follows the address", () => {
  const pages = pagesFor("reader", MODULES);
  for (const link of ["/m/numbers", "/m/numbers?metric=leads#bridge", "/m/reports/wins?deal=1"]) expect(isOpen(pages, link), link).toBe(true);
  for (const link of ["/m/tools", "/m/reports/other", "/m/numbersx", "/people", "/"]) expect(isOpen(pages, link), link).toBe(false);
});

test("what someone can start from anywhere follows their role, and names the button that does it", () => {
  const add = view("plans", "Plans", "What is next.", { actions: [{ title: "Add a plan" }, { title: "Add one for a page", button: "Add", page: "later" }, { title: "Look around", button: null }, { title: "Add a note", section: "notes" }] });
  const found = (role: Role, modules = [add]) => actionsFor(role, modules).map(({ to, title, press }) => [to, title, press]);
  expect(found("reader")).toEqual([
    ["/m/plans", "Add a plan", "Add a plan"], ["/m/plans/later", "Add one for a page", "Add"], ["/m/plans", "Look around", null], ["/m/plans?section=notes", "Add a note", "Add a note"],
    ["/settings#password", "Change your password", null], ["/settings", "Sign out everywhere", "Sign out everywhere"],
  ]);
  expect(found("owner")).toContainEqual(["/people", "Invite someone", "Invite someone"]);
  expect(found("editor", [{ ...add, enabled: false }, { ...add, roles: ["owner"] }]).map(([to]) => to)).not.toContain("/m/plans");
});
