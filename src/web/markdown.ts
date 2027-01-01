// Markdown to a small tree, which text.tsx draws with React. Nothing in a
// document can become HTML: a tag stays the letters it is written with, and a
// link opens only if it is http, https or mailto. Help brings its own rule for
// links, because its pages lead to each other.
export type Inline = string | { kind: "strong" | "em"; parts: Inline[] } | { kind: "code"; text: string } | { kind: "link"; href: string; parts: Inline[] };
export type Block =
  | { kind: "heading"; level: number; parts: Inline[] } | { kind: "paragraph"; parts: Inline[] } | { kind: "code"; text: string }
  | { kind: "list"; ordered: boolean; items: Inline[][] } | { kind: "quote"; blocks: Block[] } | { kind: "rule" }
  | { kind: "table"; head: Inline[][]; rows: Inline[][][] };
/** The address a link may open, or null to leave it as text. */
export type LinkRule = (address: string) => string | null;

/** Null for anything that isn't a plain link to a page or an email address. */
export function safeLink(address: string): string | null {
  const text = address.trim();
  if (!/^(https?:\/\/|mailto:)/i.test(text) || !URL.canParse(text)) return null;
  const url = new URL(text);
  return ["http:", "https:", "mailto:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
}

const MARKS = [["**", "strong"], ["__", "strong"], ["*", "em"], ["_", "em"]] as const;
export function inline(text: string, depth = 0, link: LinkRule = safeLink): Inline[] {
  const out: Inline[] = [];
  let plain = "";
  const push = (part: Inline) => { if (plain) out.push(plain); plain = ""; out.push(part); };
  for (let i = 0; i < text.length;) {
    const char = text[i]!;
    if (char === "\\" && /[\\`*_[\]()#+\-.!>~|]/.test(text[i + 1] ?? "")) { plain += text[i + 1]; i += 2; continue; }
    if (char === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) { push({ kind: "code", text: text.slice(i + 1, end) }); i = end + 1; continue; }
    }
    if (depth < 4) {
      // A picture is shown as a link to it, because pages here load nothing from elsewhere.
      const from = char === "!" && text[i + 1] === "[" ? i + 1 : i;
      if (text[from] === "[") {
        const middle = text.indexOf("](", from), end = middle < 0 ? -1 : text.indexOf(")", middle);
        const href = end < 0 ? null : link(text.slice(middle + 2, end));
        if (href) { push({ kind: "link", href, parts: inline(text.slice(from + 1, middle) || href, 4, link) }); i = end + 1; continue; }
      }
      const mark = MARKS.find(([sign]) => text.startsWith(sign, i));
      // A sign inside a word, as in crm_field, is a letter like any other.
      if (mark && !(mark[0][0] === "_" && /\w/.test(text[i - 1] ?? "")) && /\S/.test(text[i + mark[0].length] ?? "")) {
        const [sign, kind] = mark, end = text.indexOf(sign, i + sign.length);
        if (end > i + sign.length && /\S/.test(text[end - 1]!) && !(sign[0] === "_" && /\w/.test(text[end + sign.length] ?? ""))) {
          push({ kind, parts: inline(text.slice(i + sign.length, end), depth + 1, link) });
          i = end + sign.length;
          continue;
        }
      }
    }
    plain += char;
    i++;
  }
  if (plain) out.push(plain);
  return out;
}

const HEADING = /^(#{1,6}) +(.*?)(?: +#+)?$/, ITEM = /^\s*(?:([-*+])|\d{1,9}[.)]) +(.*)$/, RULE = /^ {0,3}([-*_])(?: *\1){2,} *$/;
/** A table: a line of names, a line of dashes, and the rows. */
const DASHES = /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*(?::?-+:?\s*)?$/;
const cellsOf = (line: string) => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((cell) => cell.trim());
const isTable = (lines: readonly string[], i: number) => lines[i]!.includes("|") && DASHES.test(lines[i + 1] ?? "") && cellsOf(lines[i]!).length === cellsOf(lines[i + 1]!).length;
export function parseMarkdown(text: string, depth = 0, link: LinkRule = safeLink): Block[] {
  const words = (one: string) => inline(one, 0, link);
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i]!;
    if (line.trim() === "") { i++; continue; }
    if (line.startsWith("```")) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i]!.startsWith("```"); i++) code.push(lines[i]!);
      i++;
      out.push({ kind: "code", text: code.join("\n") });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) { out.push({ kind: "heading", level: heading[1]!.length, parts: words(heading[2]!) }); i++; continue; }
    if (RULE.test(line)) { out.push({ kind: "rule" }); i++; continue; }
    if (line.startsWith(">") && depth < 4) {
      const quoted: string[] = [];
      for (; i < lines.length && lines[i]!.startsWith(">"); i++) quoted.push(lines[i]!.replace(/^> ?/, ""));
      out.push({ kind: "quote", blocks: parseMarkdown(quoted.join("\n"), depth + 1, link) });
      continue;
    }
    if (isTable(lines, i)) {
      const head = cellsOf(line), rows: Inline[][][] = [];
      for (i += 2; i < lines.length && lines[i]!.includes("|"); i++) {
        const cells = cellsOf(lines[i]!);
        // A short row gets empty cells, and nothing stands outside the table.
        rows.push(head.map((_, n) => words(cells[n] ?? "")));
      }
      out.push({ kind: "table", head: head.map(words), rows });
      continue;
    }
    const item = ITEM.exec(line);
    if (item) {
      const ordered = item[1] === undefined;
      const items: string[] = [];
      for (; i < lines.length && lines[i]!.trim() !== ""; i++) {
        const next = ITEM.exec(lines[i]!);
        if (next && (next[1] === undefined) !== ordered) break;
        if (next) items.push(next[2]!);
        else items[items.length - 1] += ` ${lines[i]!.trim()}`;
      }
      out.push({ kind: "list", ordered, items: items.map(words) });
      continue;
    }
    const said = [line.trim()];
    for (i++; i < lines.length && lines[i]!.trim() !== "" && !/^(```|>|#{1,6} )/.test(lines[i]!) && !ITEM.test(lines[i]!) && !RULE.test(lines[i]!) && !isTable(lines, i); i++) said.push(lines[i]!.trim());
    out.push({ kind: "paragraph", parts: words(said.join(" ")) });
  }
  return out;
}
