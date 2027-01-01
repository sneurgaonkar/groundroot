// A draft on its way to another program: as plain text, or with its headings,
// lists and bold words. Nothing in a draft can become a tag.
import { type Block, type Inline, parseMarkdown } from "../../web/markdown.ts";

const escape = (text: string) => text.replace(/[&<>"]/g, (sign) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]!);
const inHtml = (parts: Inline[]): string => parts.map((part) =>
  typeof part === "string" ? escape(part)
  : part.kind === "code" ? `<code>${escape(part.text)}</code>`
  : part.kind === "link" ? `<a href="${escape(part.href)}">${inHtml(part.parts)}</a>` : `<${part.kind}>${inHtml(part.parts)}</${part.kind}>`).join("");
const inText = (parts: Inline[]): string => parts.map((part) => (typeof part === "string" ? part : part.kind === "code" ? part.text : part.kind === "link" ? `${inText(part.parts)} (${part.href})` : inText(part.parts))).join("");

const html = (block: Block): string => {
  switch (block.kind) {
    case "heading": return `<h${block.level}>${inHtml(block.parts)}</h${block.level}>`;
    case "paragraph": return `<p>${inHtml(block.parts)}</p>`;
    case "code": return `<pre>${escape(block.text)}</pre>`;
    case "quote": return `<blockquote>${block.blocks.map(html).join("")}</blockquote>`;
    case "table": {
      const row = (cells: Inline[][], tag: "th" | "td") => `<tr>${cells.map((cell) => `<${tag}>${inHtml(cell)}</${tag}>`).join("")}</tr>`;
      return `<table><thead>${row(block.head, "th")}</thead><tbody>${block.rows.map((cells) => row(cells, "td")).join("")}</tbody></table>`;
    }
    case "rule": return "<hr>";
    case "list": { const tag = block.ordered ? "ol" : "ul"; return `<${tag}>${block.items.map((item) => `<li>${inHtml(item)}</li>`).join("")}</${tag}>`; }
  }
};
const plain = (block: Block): string => {
  switch (block.kind) {
    case "heading": case "paragraph": return inText(block.parts);
    case "code": return block.text;
    case "quote": return block.blocks.map(plain).join("\n\n");
    case "table": return [block.head, ...block.rows].map((cells) => cells.map(inText).join("\t")).join("\n");
    case "rule": return "---";
    case "list": return block.items.map((item, i) => `${block.ordered ? `${i + 1}.` : "-"} ${inText(item)}`).join("\n");
  }
};
export const toHtml = (text: string): string => parseMarkdown(text).map(html).join("\n");
export const toPlain = (text: string): string => parseMarkdown(text).map(plain).join("\n\n");

/** Invisible signs could carry a mark that nobody sees. A joiner inside an emoji or a script that needs it stays. */
const HIDDEN = /[\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]|[\u{E0000}-\u{E007F}]/gu;
export const cleaned = (text: string) => text.replace(HIDDEN, "").trim();

export type Placed<T> = { claim: T; start: number; end: number };
/** Where each claim stands in the text now. One whose sentence was edited since the last check has no place. */
export function place<T extends { text: string }>(text: string, claims: readonly T[]): Placed<T>[] {
  let from = 0;
  return claims.flatMap((claim) => {
    const start = text.indexOf(claim.text, from);
    if (start < 0) return [];
    from = start + claim.text.length;
    return [{ claim, start, end: from }];
  });
}
/** Takes a sentence out, with the space it leaves. An empty bullet goes with it. */
export function without(text: string, start: number, end: number): string {
  const before = text.slice(0, start), after = text.slice(end);
  const line = /(?:^|\n)[ \t]*(?:[-*+]|\d{1,2}[.)])[ \t]+$/.exec(before);
  if (line && /^[ \t]*(?:\n|$)/.test(after)) return before.slice(0, line.index) + after.replace(/^[ \t]*/, "");
  if (/(?:^|\n)$/.test(before) && /^[ \t]*\n/.test(after)) { const kept = before.replace(/\n+$/, ""); return kept + after.replace(kept === "" ? /^\s+/ : /^[ \t]*/, ""); }
  return /\s$|^$/.test(before) ? before + after.replace(/^[ \t]+/, "") : before + after;
}
