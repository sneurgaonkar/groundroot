// A tab goes the same way as an uploaded file, so that every check is the same:
// it is written out as one, cut into parts, checked and turned into pages.
import { AppError } from "../../core/errors.ts";
import type { Workspace } from "../../core/module.ts";
import { importUpload, type Match } from "../csv/import.ts";
import { clearWaiting, discard, load } from "../csv/store.ts";
import { guessMatch } from "../csv/table.ts";
import { takeUpload, type Taken } from "../csv/upload.ts";
import { TOOLS, type Upload } from "../tools.ts";
import { TryAgain, type ConnectionSettings, type ObjectName, type ToolKind } from "../types.ts";
import type { Cells, SheetsApi, Tab } from "./api.ts";

export type Sheet = NonNullable<ConnectionSettings["sheet"]>;
export type SheetObject = Sheet["object"];
type Source = { id: string; kind: ToolKind };

export function uploadOf(kind: ToolKind, object: ObjectName): Upload {
  const upload = TOOLS[kind].sheet && TOOLS[kind].uploads.find((one) => one.object === object);
  if (!upload) throw new AppError("upload_wrong_kind");
  return upload;
}

/** As a file with one line for each row, also for the empty ones, so that row numbers are those of the sheet. */
export function asFile(rows: Cells): ReadableStream<Uint8Array> {
  const text = new TextEncoder();
  let at = 0;
  return new ReadableStream({
    start: (to) => to.enqueue(text.encode("sep=,\n")),
    pull(to) {
      if (at >= rows.length) return to.close();
      const some = rows.slice(at, (at += 500));
      to.enqueue(text.encode(some.map((cells) => `${cells.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(",")}\n`).join("")));
    },
  });
}

/** What goes wrong with a file, in the words for a sheet. */
const AS_SHEET: Record<string, string> = {
  upload_empty: "sheet_empty", upload_no_rows: "sheet_empty", upload_no_headings: "sheet_no_headings",
  upload_too_many_rows: "sheet_too_large", upload_too_many_columns: "sheet_too_large", upload_too_large: "sheet_too_large", upload_broken_quotes: "sheet_too_large",
  upload_match: "sheet_match", upload_unclear: "sheet_unclear", upload_nothing_usable: "sheet_nothing_usable",
};
const inWords = (why: string): string => why
  .replace(/Export the file with \w+ such as (.+)\.$/, "In the sheet, select the column, open Format, then Number, and pick a way to write it such as $1.")
  .replaceAll("the whole file", "the whole sheet").replace("The file has", "The tab has");
/** Someone was forgotten meanwhile, or another read took the copy away. Reading it again is all it takes. */
const ONCE_MORE = ["upload_again", "upload_gone"];
async function forSheet<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    if (ONCE_MORE.includes(error.code)) throw new TryAgain("tool_unavailable");
    const code = AS_SHEET[error.code];
    if (!code) throw error;
    throw new AppError(code, error.fields && Object.fromEntries(Object.entries(error.fields).map(([name, why]) => [name, inWords(why)])));
  }
}

const take = (env: Env, sourceId: string, copy: string, upload: Upload, rows: Cells): Promise<Taken> =>
  forSheet(() => takeUpload(env, sourceId, copy, upload, rows.length === 0 ? null : asFile(rows)));

/** The columns of a tab from its first rows, a few examples and our best guess. Nothing of it stays here. */
export async function look(env: Env, source: Source, api: SheetsApi, id: string, tab: Tab, object: SheetObject, { matches, fixed: said }: ConnectionSettings, copy: string): Promise<Omit<Taken, "rows"> & Match> {
  const upload = uploadOf(source.kind, object);
  const rows = await api.first(id, tab);
  try {
    const { columns, examples } = await take(env, source.id, copy, upload, rows);
    const fixed = said?.[object] ?? {};
    return { columns, examples, fixed, match: guessMatch({ ...upload, columns: upload.columns.filter(({ name }) => !Object.hasOwn(fixed, name)) }, columns, matches?.[object]) };
  } finally {
    await discard(env, source.id, copy);
  }
}

/** The columns as they are now, for a check of the connection. */
export async function mustHaveColumns(env: Env, source: Source, api: SheetsApi, sheet: Sheet, tab: Tab, copy: string): Promise<void> {
  const { columns } = await look(env, source, api, sheet.id, tab, sheet.object, {}, copy).catch((error: unknown) => {
    // One that is empty today can be full tomorrow, so the next night looks again.
    if (error instanceof AppError && error.code === "sheet_empty") return { columns: Object.values(sheet.match) };
    throw error;
  });
  if (Object.values(sheet.match).some((name) => !columns.includes(name))) throw new AppError("sheet_column_gone");
}

/** Reads all of it into finished pages under `copy`, in place of what was there. Safe to repeat. */
export async function readSheet(env: Env, source: Source, api: SheetsApi, sheet: Sheet, workspace: Workspace, copy: string): Promise<Match> {
  const upload = uploadOf(source.kind, sheet.object);
  const rows = await api.all(sheet.id, sheet.tab);
  await discard(env, source.id, copy);
  const { columns } = await take(env, source.id, copy, upload, rows);
  if (Object.values(sheet.match).some((name) => !columns.includes(name))) throw new AppError("sheet_column_gone");
  const match = await forSheet(() => importUpload(env, source, { fileId: copy, object: upload.object, upload, match: sheet.match, fixed: sheet.fixed, workspace, now: new Date() }));
  // Nobody needs the columns that weren't matched.
  await clearWaiting(env, source.id, copy);
  return match;
}

export const pagesOf = (env: Env, sourceId: string, copy: string) => forSheet(() => load(env, sourceId, copy, "ready"));
export const pageOf = (env: Env, sourceId: string, copy: string, page: number) => forSheet(() => load(env, sourceId, copy, `page-${page}`));
