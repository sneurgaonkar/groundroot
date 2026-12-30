import { env } from "cloudflare:workers";
import { describe, expect, test } from "vitest";
import { loadSample } from "../../../sample/load.ts";
import type { Returns } from "../../core/contract.ts";
import { approved, db, seedPeople } from "../../brain/test-helpers.ts";
import { openDecision, proposeFact } from "../../brain/index.ts";
import { cleanText } from "../../brain/values.ts";
import { documents, factSources } from "../../db/schema.ts";
import { inline, parseMarkdown, safeLink } from "./markdown.ts";
import { job } from "./job.ts";
import { output } from "./output.ts";
import { detailsOf, fromRows, keyFrom, toRows } from "./words.ts";

const NOW = new Date("2027-03-01T15:00:00Z");
const read = async (role: "owner" | "editor" | "reader", readersSeeTranscripts = false) =>
  output.parse(await job.read({ db, now: NOW, role, workspace: { timeZone: "America/New_York", readersSeeTranscripts } as NonNullable<Returns<"session">["workspace"]> } as Parameters<typeof job.read>[0]));

describe("what the page gets", () => {
  test("an empty brain gives an empty page", async () => expect(await read("owner")).toMatchObject({ today: "2027-03-01", facts: [], drafts: [], questions: [], documents: [], more: false }));

  test("a reader gets approved facts and documents, and no draft, question, name list or quote from a call", async () => {
    await seedPeople();
    await approved("price.standard", "Nine dollars.");
    await db.insert(factSources).values({ id: "s", factId: "id-price.standard", kind: "call", ref: "c1", quote: "it was nine dollars", seenAt: NOW });
    await proposeFact(db, { key: "tone.secret", type: "tone", statement: "Draft words.", sources: [] });
    await openDecision(db, { kind: "data", about: "price.standard:x", question: "Secret question?", optionA: "a", optionB: "b", evidence: [] });
    await db.insert(documents).values({ id: "d", slug: "guide", title: "Guide", markdown: "x", version: 1 });
    const reader = await read("reader");
    expect(reader).toMatchObject({ canEdit: false, drafts: [], questions: [], people: [], documents: [{ slug: "guide" }], facts: [{ key: "price.standard", questioned: true }] });
    expect(JSON.stringify(reader)).not.toMatch(/Draft words|Secret question|it was nine|Kowalczyk/);
    expect(JSON.stringify(await read("reader", true))).toContain("it was nine");
    const editor = await read("editor");
    expect(editor).toMatchObject({ canEdit: true, drafts: [{ key: "tone.secret" }], questions: [{ question: "Secret question?" }] });
    expect(editor.people).toHaveLength(3);
  });

  test("the sample brain passes the page's own checks", async () => {
    await loadSample(env, { timeZone: "America/New_York" }, NOW);
    const body = await read("owner");
    expect([body.facts.length, body.drafts.length, body.documents.length]).toEqual([27, 3, 6]);
  });
});

describe("Markdown", () => {
  test("draws the usual parts", () => {
    expect(parseMarkdown("# Title #\nOne **two** _three_ `a*b*`\nmore\n\n- a\n  b\n- c\n1. x\n\n> q\n\n---\n```\n<b>\n```")).toEqual([
      { kind: "heading", level: 1, parts: ["Title"] },
      { kind: "paragraph", parts: ["One ", { kind: "strong", parts: ["two"] }, " ", { kind: "em", parts: ["three"] }, " ", { kind: "code", text: "a*b*" }, " more"] },
      { kind: "list", ordered: false, items: [["a b"], ["c"]] }, { kind: "list", ordered: true, items: [["x"]] },
      { kind: "quote", blocks: [{ kind: "paragraph", parts: ["q"] }] }, { kind: "rule" }, { kind: "code", text: "<b>" },
    ]);
    expect(inline("crm_field_name and 2 * 3 * 4 \\*as is\\*")).toEqual(["crm_field_name and 2 * 3 * 4 *as is*"]);
  });
  test.each(["https://quillmere.example/a?b=1", "http://quillmere.example", "mailto:hello@quillmere.example", " HTTPS://quillmere.example "])("%s may be a link", (address) => expect(safeLink(address)).toMatch(/^(https?|mailto):/));
  test.each(["javascript:alert(1)", "JaVaScRiPt:alert(1)", "java\nscript:alert(1)", "data:text/html,x", "vbscript:x", "file:///etc/passwd", "//evil.example", "/settings", "#x", "https://user:pw@evil.example", "https:evil.example", ""])("%j never is", (address) => {
    expect(safeLink(address)).toBeNull();
    expect(inline(`[x](${address})`).every((part) => typeof part === "string")).toBe(true);
  });
  test("a tag stays text, and hard input is quick", () => {
    expect(parseMarkdown("<img src=x onerror=alert(1)>")).toEqual([{ kind: "paragraph", parts: ["<img src=x onerror=alert(1)>"] }]);
    const start = performance.now();
    for (const hard of ["*", "[", "**a ", "`", ">", "[a](", "_a ", "- "]) parseMarkdown(cleanText(hard.repeat(200_000 / hard.length)));
    expect(performance.now() - start).toBeLessThan(5000);
  });
});

describe("details in words", () => {
  test("money, lists and yes or no read like words, and what only code needs stays out", () => {
    expect(detailsOf("price.x", { cents: 900, cents_setup_fee: 5000, per: "person", yearly: true, states: ["Ohio", "Iowa"] }).map((item) => `${item.label}: ${item.text}`)).toEqual(["Amount: $9.00", "Setup fee: $50.00", "Per: person", "Yearly: Yes", "States: Ohio, Iowa"]);
    expect(detailsOf("definition.won", { crm_field: "deal_stage", equals: "Closed won" })).toEqual([{ label: "Stage in the CRM", text: "Closed won" }]);
    expect(detailsOf("definition.lead", { leave_out: "imports" })).toEqual([{ label: "Imported contacts", text: "Left out" }]);
  });
  test("editing without changing anything changes nothing", () => {
    const value = { cents: 1999, users: -3, ratio: 0.25, name: "Brindlecrew", yearly: false, states: ["Ohio", "Iowa"] };
    expect(fromRows(toRows(value))).toEqual({ value });
  });
  test("new details become numbers, cents or text, and mistakes name their row", () => {
    const made = (name: string, text: string) => fromRows([{ name, text, was: "new" }]);
    expect(made("Setup days", "14")).toEqual({ value: { setup_days: 14 } });
    expect(made("Setup fee", "$1,200.50")).toEqual({ value: { cents_setup_fee: 120050 } });
    expect(made("Billing", "each year")).toEqual({ value: { billing: "each year" } });
    expect(made("", "")).toEqual({ value: null });
    expect(made("", "x")).toMatchObject({ row: 0, field: "name" });
    expect(made("Days", "")).toMatchObject({ row: 0, field: "text" });
    expect(fromRows([{ name: "cents", text: "nine", was: "cents" }])).toMatchObject({ row: 0, field: "text", problem: expect.stringContaining("number") });
    expect(keyFrom("price", " Café Plan (2027)! ")).toBe("price.cafe_plan_2027");
  });
});
