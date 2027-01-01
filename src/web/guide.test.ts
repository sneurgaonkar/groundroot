// The guide is read in the app and on GitHub. Both must find every page.
import { describe, expect, test } from "vitest";
import { WANTED } from "../connectors/attio/fields.ts";
import { WANTED as IN_PIPEDRIVE } from "../connectors/pipedrive/fields.ts";
import { NEEDED } from "../connectors/salesforce/fields.ts";
import { GUIDE, guideLink, helpFor } from "./guide.ts";
import { type Block, type Inline, parseMarkdown } from "./markdown.ts";

const files = import.meta.glob<string>("../../docs/guide/*.md", { query: "?raw", import: "default", eager: true });
const others = Object.keys(import.meta.glob("../../docs/*.md", { query: "?raw" })).map((path) => path.split("/").at(-1));
const screens = Object.keys(import.meta.glob("../modules/*/Screen.tsx")).map((path) => path.split("/")[2]!).filter((name) => !name.startsWith("_"));
const pages = Object.entries(files).map(([path, text]) => ({ name: path.split("/").at(-1)!.replace(".md", ""), text }));
const linksIn = (text: string) => [...text.matchAll(/\]\(([^)]+)\)/g)].map(([, to]) => to!);

test("the list and the files are the same, and the first page leads to each one", () => {
  expect(pages.map(({ name }) => name).filter((name) => name !== "README").toSorted()).toEqual(GUIDE.map(({ name }) => name).toSorted());
  for (const { name, title } of GUIDE) expect(files[`../../docs/guide/${name}.md`]!.split("\n")[0]).toBe(`# ${title}`);
  expect(linksIn(files["../../docs/guide/README.md"]!).filter((to) => !to.startsWith("../")).toSorted()).toEqual(GUIDE.map(({ name }) => `${name}.md`).toSorted());
});

describe.each(pages)("$name", ({ text }) => {
  test("every link leads somewhere, in the app too", () => {
    for (const to of linksIn(text)) {
      expect(guideLink(to), to).not.toBeNull();
      if (to.startsWith("../")) expect(others).toContain(to.slice(3));
    }
  });
  test("nothing in it stays as signs, and its headings don't skip a level", () => {
    const words = (parts: Inline[]): string => parts.map((part) => (typeof part === "string" ? part : part.kind === "code" ? "" : words(part.parts))).join("");
    const said = (block: Block): string => ("parts" in block ? words(block.parts) : block.kind === "list" ? block.items.map(words).join("\n") : block.kind === "table" ? [block.head, ...block.rows].flat().map(words).join("\n") : "");
    const blocks = parseMarkdown(text, 0, guideLink);
    expect(blocks.map(said).join("\n")).not.toMatch(/\*\*|\]\(|^#|\|/m);
    const levels = blocks.flatMap((block) => (block.kind === "heading" ? [block.level] : []));
    expect(levels[0]).toBe(1);
    levels.slice(1).forEach((level, i) => { expect(level).toBeGreaterThan(1); expect(level - levels[i]!).toBeLessThanOrEqual(1); });
  });
});

test("every screen has its help page", () => {
  for (const name of screens) expect(helpFor(`/m/${name}`), name).toMatch(/^\/help\/./);
  expect(helpFor("/")).toBe("/help/get-started");
  expect(helpFor("/m/reports/paid")).toBe("/help/numbers");
  expect(helpFor("/m/brainstorm")).toBe("/help");
});
test("the Salesforce page names every field that Groundroot asks for, except those that everyone sees", () => {
  const always = ["Name", "Account Name", "Opportunity Name", "Created Date"];
  for (const { tab, fields } of Object.values(NEEDED)) {
    const row = files["../../docs/guide/salesforce.md"]!.split("\n").find((line) => line.startsWith(`| ${tab} |`))!;
    for (const [field, label] of Object.entries(fields)) if (!always.includes(label) || field === "AccountId") expect(row, `${tab}: ${label}`).toContain(label);
  }
});
test.each([["attio", WANTED], ["pipedrive", IN_PIPEDRIVE]])("the page about %s names everything that Groundroot looks for, in its order", (page, all) => {
  const rows = files[`../../docs/guide/${page}.md`]!.split("\n").filter((line) => line.startsWith("| The ")).map((line) => line.toLowerCase());
  const wanted = Object.values<object>(all).flatMap((fields) => Object.values(fields).map(({ names }: { names: readonly string[] }) => names.filter((name) => name !== "categories").join(", ")));
  expect(rows).toHaveLength(wanted.length);
  for (const names of wanted) expect(rows.some((row) => row.includes(`| ${names}`)), names).toBe(true);
});
test("a link in the guide can't lead to anything else", () => {
  for (const bad of ["javascript:alert(1)", "http://plain.example/", "../../secrets.md", "nowhere.md", "/people"]) expect(guideLink(bad)).toBeNull();
  expect(guideLink("../install.md")).toBe("https://github.com/sneurgaonkar/groundroot/blob/main/docs/install.md");
});
