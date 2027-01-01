// A Google Sheet that stands in for a file: one tab of one spreadsheet, read
// each night by the same rules. It can only be read, and only if someone shared
// it with the service account.
import { eq } from "drizzle-orm";
import { AppError } from "../../core/errors.ts";
import { newId } from "../../core/ids.ts";
import { getWorkspace } from "../../core/settings.ts";
import { sources } from "../../db/schema.ts";
import { clear, discard, SHEET_COPY } from "../csv/store.ts";
import { tokenFor } from "../google/call.ts";
import type { ConnectorContext } from "../index.ts";
import { stateOf } from "../status.ts";
import { ACTIONS, type Action, type Connector, type ConnectionSettings, type Page, type Reads, type ToolKind } from "../types.ts";
import { sheetsApi, type Tab } from "./api.ts";
import "./errors.ts";
import { mustHaveColumns, pageOf, pagesOf, readSheet } from "./read.ts";

export { readAddress, sheetsApi, type SheetsApi } from "./api.ts";
export { look, readSheet, uploadOf, type Sheet } from "./read.ts";

export const findTab = (tabs: readonly Tab[], name: string): Tab => {
  const tab = tabs.find((one) => one.name === name);
  if (!tab) throw new AppError("sheet_tab_gone");
  return tab;
};

const POSITION = new RegExp(`^${SHEET_COPY}:(\\d{1,6})$`);

export function sheetConnector({ env, db }: ConnectorContext, source: { id: string; kind: ToolKind }, settings: ConnectionSettings): Omit<Connector, "describeAccess"> {
  const { sheet } = settings;
  const api = sheetsApi(settings);

  async function page(object: string, position: string | null): Promise<Page<unknown>> {
    if (!sheet) throw new AppError("tool_choice_missing");
    // One tab holds one kind of record, so there is nothing to read of the others.
    if (object !== sheet.object) return { records: [], skipped: [], next: null };
    const at = position === null ? null : POSITION.exec(position);
    if (position !== null && !at) throw new AppError("upload_gone");
    // All of it at the start. The rest of the pages come from the copy, so they belong together.
    if (!at) await readSheet(env, source, api, sheet, await getWorkspace(db), SHEET_COPY);
    // Someone may have disconnected it meanwhile. Then nothing of it may stay here.
    if (!at) {
      const [now] = await db.select({ status: sources.status }).from(sources).where(eq(sources.id, source.id));
      if (!now || now.status === "disconnected") {
        await discard(env, source.id, SHEET_COPY);
        throw new AppError("sync_lost_lock");
      }
    }
    const n = Number(at?.[1] ?? 0);
    const [{ pages }, { records, skipped, settings: set }] = await Promise.all([pagesOf(env, source.id, SHEET_COPY), pageOf(env, source.id, SHEET_COPY, n)]);
    return { records, skipped, ...(set && { settings: set }), next: n + 1 < pages ? `${SHEET_COPY}:${n + 1}` : null };
  }

  return {
    connect: async () => { await tokenFor("google_sheets", settings); },
    status: () => stateOf(async () => {
      if (!sheet) throw new AppError("tool_choice_missing");
      const { tabs } = await api.about(sheet.id);
      await mustHaveColumns(env, source, api, sheet, findTab(tabs, sheet.tab), newId());
    }),
    async read<A extends Action>(action: A, params: Reads[A]["params"]): Promise<Reads[A]["gives"]> {
      if (!ACTIONS.includes(action)) throw new AppError("upload_action_refused");
      if (action === "choices") return [] as Reads[A]["gives"]; // it is typed, and never picked from a list
      if (action === "count") return null as Reads[A]["gives"];
      return await page(action.replace(".page", ""), (params as Reads["companies.page"]["params"]).position) as Reads[A]["gives"];
    },
    // Only Google can end a key, and the access note says where. What was read goes at once.
    disconnect: () => clear(env, source.id),
  } satisfies Omit<Connector, "describeAccess">;
}
