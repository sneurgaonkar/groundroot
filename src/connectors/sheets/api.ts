// What we ask Google Sheets: the names of a spreadsheet's tabs, and the cells
// of one tab. The address, and how the answers look:
// https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { SHEET_FIELDS } from "../allowed.ts";
import { askGoogle } from "../google/call.ts";
import { SHEET_ID, type ConnectionSettings } from "../types.ts";
import "./errors.ts";

const ROOT = "https://sheets.googleapis.com/v4/spreadsheets";
/** A full tab takes Google a while. */
const TIMEOUT_MS = 90_000;
/** The column names stand somewhere in these, with a few examples below. */
const FIRST_ROWS = 60;

export type Tab = { id: number; name: string; rows: number };
export type Spreadsheet = { name: string; tabs: Tab[] };
export type Cells = string[][];

const about = z.object({
  properties: z.object({ title: z.string() }),
  sheets: z.array(z.object({ properties: z.object({ sheetId: z.number().default(0), title: z.string(), sheetType: z.string().optional(), gridProperties: z.object({ rowCount: z.number().default(0) }).optional() }) })),
});

/** The spreadsheet and the tab that an address leads to. Someone may also paste the ID alone. */
export function readAddress(address: string): { id: string; tab: number | null } {
  const text = address.trim();
  if (SHEET_ID.test(text)) return { id: text, tab: null };
  const url = URL.canParse(text) ? new URL(text) : null;
  // A sheet that is published to the web has another kind of ID, after /d/e/, and can't be asked for.
  const id = url?.hostname === "docs.google.com" ? /^\/(?:a\/[^/]+\/)?spreadsheets\/(?:u\/\d+\/)?d\/([\w-]{20,100})(?:\/|$)/.exec(url.pathname)?.[1] : undefined;
  if (!url || !id) throw new AppError("sheet_address", { address: "Copy it from the browser while the sheet is open." });
  const tab = /gid=(\d{1,12})/.exec(`${url.hash}&${url.search}`)?.[1];
  return { id, tab: tab === undefined ? null : Number(tab) };
}

/** The quotes keep a tab apart from a named range with the same name. */
const whole = (tab: string) => `'${tab.replaceAll("'", "''")}'`;

export function sheetsApi(settings: ConnectionSettings) {
  const ask = askGoogle("google_sheets", settings, { timeoutMs: TIMEOUT_MS, tooLarge: "sheet_too_large" });
  const cells = async (id: string, range: string): Promise<Cells> => {
    const answer = await ask(`${ROOT}/${id}/values/${encodeURIComponent(range)}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`);
    // No "values" means that every cell is empty. Checked by hand, because a large tab has a million cells.
    const values = (answer as { values?: unknown } | null)?.values ?? [];
    if (typeof answer !== "object" || !Array.isArray(values) || !values.every((row) => Array.isArray(row) && row.every((cell) => typeof cell === "string"))) throw new AppError("tool_bad_answer");
    return values as Cells;
  };
  return {
    async about(id: string): Promise<Spreadsheet> {
      const parsed = about.safeParse(await ask(`${ROOT}/${id}?fields=${encodeURIComponent(SHEET_FIELDS)}`));
      if (!parsed.success) throw new AppError("tool_bad_answer");
      const { properties, sheets } = parsed.data;
      // A chart can have a tab of its own, and has no cells.
      return { name: properties.title, tabs: sheets.flatMap(({ properties: tab }) => (tab.sheetType === undefined || tab.sheetType === "GRID" ? [{ id: tab.sheetId, name: tab.title, rows: tab.gridProperties?.rowCount ?? 0 }] : [])) };
    },
    /** One request for all of it, so that nobody can change a part of it between two. */
    all: (id: string, tab: string): Promise<Cells> => cells(id, whole(tab)),
    /** Asking for a row that isn't there is an error at Google. */
    first: (id: string, { name, rows }: Tab): Promise<Cells> => cells(id, `${whole(name)}!1:${Math.max(1, Math.min(FIRST_ROWS, rows))}`),
  };
}
export type SheetsApi = ReturnType<typeof sheetsApi>;
