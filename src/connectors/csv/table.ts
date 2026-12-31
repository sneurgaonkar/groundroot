// Finds the table inside the text: which mark splits the columns, which row
// holds the headings, and then the rows. Exports often start with a few lines
// about the report, so the headings aren't always on the first line.
import Papa from "papaparse";
import { AppError } from "../../core/errors.ts";
import type { Upload } from "../tools.ts";
import { MAX_ROW } from "./text.ts";
import { dateReader } from "./values.ts";

export const MAX_ROWS = 100_000;
export const MAX_COLUMNS = 1_000;
const LOOK_AT = 256 * 1024; // enough text to find the headings in
const HEADING_ROWS = 20;

/** `n` is the row's number as a spreadsheet shows it. `fault` says why the row can't be trusted. `total` marks a line that adds up the others. */
export type Row = { n: number; cells: string[]; fault?: "quotes" | "extra" | "second_table" | "forgotten"; total?: true };
/** `period`: the days a report says it covers, in the lines above the column names. */
export type TablePart = { columns: string[]; period?: Period } | { rows: Row[] };
export type Period = { from: string; to: string };

export const normal = (text: string): string => text.replaceAll(/[\s\u00a0]+/g, " ").trim().toLowerCase();
/** Meta writes the currency behind the name of an amount, as in "Amount spent (USD)". import.ts reads it from there. */
const withoutCurrency = (text: string): string => normal(text.trim().replace(/ \([A-Z]{3}\)$/, ""));
const isBlank = (cells: string[]) => cells.every((cell) => cell.trim() === "");
const isTotal = (cells: string[]) => /^(grand )?totals?\b/i.test(cells.find((cell) => cell.trim())!.trim()) || cells.some((cell) => /^\s*grand total\s*$/i.test(cell));
const isNote = (cells: string[]) => cells[0]!.trimStart().startsWith("#");

/** Every heading we would recognize for this kind of file. */
export const knownHeadings = (upload: Upload): Set<string> => new Set(upload.columns.flatMap(({ name, label, also }) => [normal(name), normal(label), ...also]));

function parse(text: string, delimiter: string, isLast: boolean): { rows: string[][]; faults: Set<number>; open: boolean; used: number } {
  const result = new Papa.Parser({ delimiter, newline: "\n" }).parse(text, 0, !isLast) as Papa.ParseResult<string[]>;
  return {
    rows: result.data,
    faults: new Set(result.errors.map(({ row }) => row ?? -1)),
    open: result.errors.some(({ code }) => code === "MissingQuotes"),
    used: isLast ? text.length : result.meta.cursor,
  };
}

/** The row with the column names, and how sure we are. */
function findHeadings(rows: string[][], known: Set<string>): { index: number; matches: number; width: number } | null {
  const candidates = rows.flatMap((cells, index) => (isBlank(cells) || isNote(cells) ? [] : [{ cells, index }])).slice(0, HEADING_ROWS)
    .map(({ cells, index }) => ({ index, width: cells.filter((cell) => cell.trim()).length, matches: cells.filter((cell) => known.has(normal(cell)) || known.has(withoutCurrency(cell))).length }));
  const best = candidates.reduce((a, b) => (b.matches > a.matches ? b : a), { index: -1, matches: 0, width: 0 });
  if (best.matches >= 2) return best;
  return candidates.find(({ width }) => width >= 2) ?? null;
}

const EDGE = /^report (start|end)(?: \([^)]*\))? ?:? ?(.*)$/;
/** LinkedIn writes "Report Start" and "Report End" above its table, with the date behind it or in the next cell. The days are the ones written, in the zone the report uses. */
function periodOf(above: readonly string[][]): Period | undefined {
  const { day } = dateReader("UTC");
  const edges: Record<string, string> = {};
  for (const cells of above) {
    const found = EDGE.exec(normal(cells.filter((cell) => cell.trim()).join(", ").slice(0, 200)));
    const date = found && day(found[2]!.replace(/^[,: ]+/, ""));
    if (date && "value" in date) edges[found[1]!] = date.value;
  }
  return edges.start && edges.end ? { from: edges.start, to: edges.end } : undefined;
}

const LOOKS_LIKE_DATA = /^[$€£-]?[\d.,/:-]*\d[\d.,/:-]*%?$|^\S+@\S+\.\S+$/;

function lookAt(text: string, known: Set<string>, isAll: boolean, delimiters: string[]): { delimiter: string; headings: number } {
  const options = delimiters.flatMap((delimiter) => {
    const { rows } = parse(text, delimiter, isAll);
    const found = findHeadings(rows, known);
    if (!found) return [];
    const sameWidth = rows.filter((cells) => cells.length === rows[found.index]!.length).length;
    return [{ delimiter, ...found, sameWidth, cells: rows[found.index]! }];
  });
  const best = options.sort((a, b) => b.matches - a.matches || b.sameWidth - a.sameWidth || b.width - a.width)[0];
  if (!best || (best.matches < 2 && best.cells.some((cell) => LOOKS_LIKE_DATA.test(cell.trim().slice(0, 100))))) throw new AppError("upload_no_headings");
  return { delimiter: best.delimiter, headings: best.index };
}

/** Names every column once, so that a match can point to exactly one of them. */
function nameColumns(cells: string[]): string[] {
  let count = cells.length;
  while (count > 0 && !cells[count - 1]!.trim()) count--; // a trailing separator makes empty columns
  if (count > MAX_COLUMNS) throw new AppError("upload_too_many_columns");
  const taken = new Set<string>();
  return cells.slice(0, count).map((cell, i) => {
    const name = cell.replaceAll(/\s+/g, " ").trim().slice(0, 280) || `Column ${i + 1}`;
    let unique = name;
    for (let n = 2; taken.has(unique); n++) unique = `${name} (${n})`;
    taken.add(unique);
    return unique;
  });
}

/** Gives the column names first, then the rows in groups. */
export async function* readTable(text: AsyncIterable<string>, known: Set<string>): AsyncGenerator<TablePart> {
  let waiting = "";
  let delimiter: string | undefined;
  let headings = 0;
  let columns: string[] | undefined;
  let row = 0; // rows read so far, counted as a spreadsheet does
  let dataRows = 0;
  let hadNotes = false;
  const above: string[][] = [];
  let ended = false;

  const read = (isLast: boolean): TablePart[] => {
    if (!delimiter) {
      // Excel's own hint about the separator. A spreadsheet doesn't show that line, so it isn't counted.
      const hint = /^"?sep=([,;\t])"?[^\n]*\n/i.exec(waiting);
      if (hint) waiting = waiting.slice(hint[0].length);
      const found = lookAt(waiting, known, isLast, hint ? [hint[1]!] : [",", "\t", ";"]);
      headings = found.headings;
      delimiter = found.delimiter;
    }
    const { rows, faults, open, used } = parse(waiting, delimiter, isLast);
    if (open && isLast) throw new AppError("upload_broken_quotes");
    waiting = waiting.slice(used);
    if (waiting.length > MAX_ROW) throw new AppError("upload_broken_quotes");
    const parts: TablePart[] = [];
    const good: Row[] = [];
    rows.forEach((cells, i) => {
      const index = row++;
      if (ended || isBlank(cells)) return;
      if (!columns) {
        hadNotes ||= isNote(cells);
        if (index === headings) {
          const period = periodOf(above);
          parts.push({ columns: (columns = nameColumns(cells)), ...(period && { period }) });
        } else above.push(cells);
        return;
      }
      if (++dataRows > MAX_ROWS) throw new AppError("upload_too_many_rows");
      const n = index + 1;
      if (hadNotes && isNote(cells) && isBlank(cells.slice(1))) {
        ended = true; // Google Analytics puts several tables in one file, each under its own "#" lines
        good.push({ n, cells: [], fault: "second_table" });
      } else if (faults.has(i)) good.push({ n, cells: [], fault: "quotes" });
      else if (!isBlank(cells.slice(columns.length).concat(""))) good.push({ n, cells: [], fault: "extra" });
      else good.push({ n, cells: columns.map((_, c) => (cells[c] ?? "").trim()), ...(isTotal(cells) && { total: true as const }) });
    });
    if (good.length > 0) parts.push({ rows: good });
    return parts;
  };

  for await (const piece of text) {
    waiting += piece;
    if (!delimiter && waiting.length < LOOK_AT) continue;
    yield* read(false);
  }
  yield* read(true);
  if (dataRows === 0) throw new AppError("upload_no_rows");
}

/** Our column name to theirs: the match used last time, then the headings we know, best first. */
export function guessMatch(upload: Upload, columns: readonly string[], remembered: Record<string, string> = {}): Record<string, string> {
  const free = new Map<string, string>();
  for (const column of columns) if (!free.has(normal(column))) free.set(normal(column), column);
  for (const column of columns) if (!free.has(withoutCurrency(column))) free.set(withoutCurrency(column), column);
  const match: Record<string, string> = {};
  const take = (name: string, heading: string | undefined) => {
    const column = heading === undefined ? undefined : free.get(normal(heading));
    if (!column || match[name] || Object.values(match).includes(column)) return;
    match[name] = column;
    free.delete(normal(column));
  };
  for (const { name } of upload.columns) if (Object.hasOwn(remembered, name)) take(name, remembered[name]);
  for (const { name, label, also } of upload.columns) for (const heading of [...also, label, name]) take(name, heading);
  return match;
}
