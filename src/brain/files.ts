// One fact or document as a Markdown file, and back. The part between the two
// "---" lines is a small, fixed piece of YAML: names, plain values, one level
// under "value" and lists. This reads exactly that and refuses everything else,
// so a file can't make it build, fetch or run anything.
import { z } from "zod";
import { audience as audiences, documentFile, factKey, factType } from "../core/contract.ts";
import type { FactType } from "./facts.ts";
import { alwaysPublic } from "./playbook.ts";
import { checkValue, cleanText, type FactValue } from "./values.ts";

export type FactText = {
  key: string; type: FactType; status: "draft" | "approved"; owner: string | null; reviewBy: string | null; value: FactValue | null; statement: string;
  /** Null when the file doesn't say. Files from before these were added don't. */
  audience: "public" | "internal" | null; sayLine: string | null; /** For whoever reads the file. A file can't confirm anything. */ confirmedOn: string | null;
};
export type DocumentText = { slug: string; title: string; markdown: string };
export type ReadFile = { kind: "fact"; fact: FactText } | { kind: "document"; document: DocumentText } | { kind: "refused"; why: string };

type Scalar = string | number | boolean;
class Refused extends Error {}
const refuse = (why: string): never => { throw new Refused(why); };

const WORDS = /^(true|false|null|yes|no|on|off|y|n)$/i;
const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Quoted unless it is plainly a word. JSON's quoting is also YAML's. */
const writeScalar = (value: Scalar): string =>
  typeof value !== "string" ? JSON.stringify(value) : /^\p{L}[\p{L}\p{N} _.-]*$/u.test(value) && !value.endsWith(" ") && !WORDS.test(value) ? value : JSON.stringify(value);

function readScalar(text: string): Scalar {
  if (text.startsWith('"')) {
    try {
      const value: unknown = JSON.parse(text);
      if (typeof value === "string") return value;
    } catch { /* The refusal below says it. */ }
    return refuse("Something in quotes isn't closed, or uses \\ in a way we can't read.");
  }
  if (text.startsWith("'")) return /^'([^']|'')*'$/.test(text) ? text.slice(1, -1).replaceAll("''", "'") : refuse("Something in quotes isn't closed.");
  if (text === "true" || text === "false") return text === "true";
  if (NUMBER.test(text)) return Number.isFinite(Number(text)) ? Number(text) : refuse("A number is too large.");
  if (/^[-?:,[\]{}#&*!|>%@`]/.test(text) || /: | #|:$/.test(text) || /^(null|~)$/i.test(text)) return refuse(`Put quotes around the text on the line that has "${text.slice(0, 40)}".`);
  return text;
}

type Head = Map<string, Scalar | FactValue>;
function readHead(lines: readonly string[]): Head {
  const head: Head = new Map();
  let nested: FactValue | null = null;
  let list: Scalar[] | null = null;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line === "") continue;
    const item = /^ {4}- (.+)$/s.exec(line), inner = /^ {2}([a-z][a-z0-9_]*):(?: (.+))?$/s.exec(line), outer = /^([a-z][a-z_]*):(?: (.+))?$/s.exec(line);
    if (item && list) list.push(readScalar(item[1]!.trim()));
    else if (inner && nested) {
      const [, name, text] = inner;
      if (Object.hasOwn(nested, name!)) refuse(`"${name}" is there twice.`);
      list = text === undefined ? [] : null;
      nested[name!] = list ?? (text!.trim() === "[]" ? [] : readScalar(text!.trim()));
    } else if (outer) {
      const [, name, text] = outer;
      if (head.has(name!)) refuse(`"${name}" is there twice.`);
      list = null;
      nested = name === "value" ? {} : null;
      if (nested ? text !== undefined && text.trim() !== "{}" : text === undefined) refuse(nested ? "Put each detail of \"value\" on its own line under it." : `"${name}" is empty. Fill it in, or leave the line out.`);
      head.set(name!, nested ?? readScalar(text!.trim()));
    } else refuse(`We can't read the line "${line.trim().slice(0, 40)}".`);
  }
  return head;
}

const text = (head: Head, name: string): string | null => {
  const value = head.get(name);
  return value === undefined ? null : typeof value === "string" ? value : refuse(`"${name}" must be text. Put quotes around it.`);
};

/** Never throws for what a file holds: it says why the file can't be used. */
export function readFile(raw: string): ReadFile {
  try {
    const lines = raw.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n").split("\n");
    const end = lines.indexOf("---", 1);
    if (lines[0] !== "---" || end === -1) return refuse("It has to start with a line \"---\", then the details, then another line \"---\".");
    const head = readHead(lines.slice(1, end));
    const body = cleanText(lines.slice(end + 1).join("\n"));
    const known = head.has("key") ? ["key", "type", "status", "owner", "review_by", "audience", "last_confirmed", "say_line", "value"] : ["title", "slug"];
    for (const name of head.keys()) if (!known.includes(name)) refuse(`We don't know the detail "${name.slice(0, 40)}".`);
    if (!head.has("key")) {
      const document = documentFile.safeParse({ title: cleanText(text(head, "title") ?? ""), slug: text(head, "slug"), markdown: body });
      return document.success ? { kind: "document", document: document.data } : refuse(problemIn(document.error));
    }
    const key = factKey.safeParse(text(head, "key")), type = factType.safeParse(text(head, "type")), status = text(head, "status"), reviewBy = text(head, "review_by");
    if (!key.success) return refuse(problemIn(key.error));
    if (!type.success || !key.data.startsWith(`${type.data}.`)) return refuse("The type has to be the first part of the key.");
    if (status === "retired") return refuse("It was retired, so it stays out.");
    if (status !== "draft" && status !== "approved") return refuse("The status has to be draft or approved.");
    if (reviewBy !== null && !(DATE.test(reviewBy) && z.iso.date().safeParse(reviewBy).success)) return refuse("The review date has to look like 2027-04-11.");
    const confirmedOn = text(head, "last_confirmed"), audience = text(head, "audience"), sayLine = cleanText(text(head, "say_line") ?? "") || null;
    if (confirmedOn !== null && !z.iso.date().safeParse(confirmedOn).success) return refuse("The day it was last confirmed has to look like 2027-04-11.");
    if (audience !== null && !audiences.safeParse(audience).success) return refuse("The audience has to be public or internal.");
    if (audience === "internal" && alwaysPublic(type.data)) return refuse("Numbers show this fact to everyone, so it can't be internal.");
    if (sayLine !== null && sayLine.length > 600) return refuse("The line to say can have 600 characters at most.");
    if (body === "" || body.length > 2000) return refuse("The fact itself has to be 1 to 2,000 characters.");
    const value = checkValue(key.data, head.get("value") ?? null);
    if ("problem" in value) return refuse(value.problem);
    const owner = text(head, "owner");
    return { kind: "fact", fact: { key: key.data, type: type.data, status, owner, reviewBy, value: value.value, statement: body, audience: audience as FactText["audience"], sayLine, confirmedOn } };
  } catch (error) {
    if (error instanceof Refused) return { kind: "refused", why: error.message };
    throw error;
  }
}
const problemIn = (error: z.ZodError): string => error.issues[0]!.message.startsWith("Invalid") ? "It needs a key, a type and a status, or a title and a slug." : error.issues[0]!.message;

export function writeFact({ key, type, status, owner, reviewBy, value, statement, audience, sayLine, confirmedOn }: FactText): string {
  const lines = [`key: ${key}`, `type: ${type}`, `status: ${status}`];
  if (owner !== null) lines.push(`owner: ${writeScalar(owner)}`);
  if (reviewBy !== null) lines.push(`review_by: ${reviewBy}`);
  // Only what isn't the usual, so that a version from before these were added can still read most files.
  if (audience === "internal") lines.push("audience: internal");
  if (confirmedOn !== null) lines.push(`last_confirmed: ${confirmedOn}`);
  if (sayLine !== null) lines.push(`say_line: ${writeScalar(sayLine)}`);
  if (value !== null) {
    lines.push("value:");
    for (const [name, item] of Object.entries(value)) {
      if (!Array.isArray(item)) lines.push(`  ${name}: ${writeScalar(item)}`);
      else if (item.length === 0) lines.push(`  ${name}: []`);
      else lines.push(`  ${name}:`, ...item.map((one) => `    - ${writeScalar(one)}`));
    }
  }
  return `---\n${lines.join("\n")}\n---\n${cleanText(statement)}\n`;
}
export const writeDocument = ({ slug, title, markdown }: DocumentText): string => `---\ntitle: ${writeScalar(title)}\nslug: ${slug}\n---\n${cleanText(markdown)}\n`;
