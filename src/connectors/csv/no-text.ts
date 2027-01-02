// A file of support tickets often has what customers wrote in it. That is taken
// out while the file is read, before any of it is stored or shown.
import { topicWord } from "../tickets.ts";
import type { Upload } from "../tools.ts";
import { normal } from "./table.ts";
import { dateReader } from "./values.ts";

const { instant } = dateReader("UTC");
const MOST_LETTERS = 120;
/** One word, such as an ID, a status or an address. Or a date. */
const isNoText = (cell: string): boolean => cell.length <= MOST_LETTERS && (!/\s/.test(cell) || "value" in instant(cell));

/** What to keep of a cell, by its column. A column that we don't know by its name keeps only single words and dates. */
export function withoutText(upload: Upload, columns: readonly string[]): (cells: readonly string[]) => string[] {
  const nameOf = new Map(upload.columns.flatMap(({ name, label, also }) => [normal(name), normal(label), ...also].map((heading) => [heading, name] as const)));
  const ours = columns.map((heading) => nameOf.get(normal(heading)));
  const keeps = (cell: string, name: string | undefined): boolean => (name === undefined ? isNoText(cell) : name === "topic" ? topicWord(cell) !== null : cell.length <= MOST_LETTERS);
  return (cells) => cells.map((cell, i) => (keeps(cell, ours[i]) ? cell : ""));
}
