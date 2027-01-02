// A company's own data warehouse as a source, and only if it wants that:
// nothing else in Groundroot needs one. It reads the few tables that an owner
// allowed, as companies, contacts and deals, and never writes there.
import { localDay } from "../../core/dates.ts";
import type { Workspace } from "../../core/module.ts";
import { convertRow, type Setting } from "../csv/convert.ts";
import { dateReader } from "../csv/values.ts";
import { reader } from "../reader.ts";
import { stateOf } from "../status.ts";
import { TOOLS } from "../tools.ts";
import type { Choice, Connector, ConnectionSettings, Page } from "../types.ts";
import type { TableKind } from "./names.ts";
import { onlyTables, tablesOf, type Warehouse } from "./tables.ts";

export function warehouseConnector({ tables = {} }: ConnectionSettings, warehouse: Warehouse, home: () => Promise<Workspace>): Omit<Connector, "describeAccess"> {
  const names = tablesOf(tables);
  const open = onlyTables(warehouse, names);

  async function page(kind: TableKind, position: string | null): Promise<Page<never>> {
    const approved = tables[kind];
    if (!approved) return { records: [], skipped: [], next: null };
    const upload = TOOLS.bigquery.uploads.find(({ object }) => object === kind)!;
    // Only our own columns, in our own order.
    const wanted = upload.columns.flatMap(({ name }) => (Object.hasOwn(approved.match, name) ? [[name, approved.match[name]!] as const] : []));
    const columns = [...new Set(wanted.map(([, theirs]) => theirs))];
    const { rows, next } = await open.rows(approved.table, columns, position);
    const { timeZone, currency, weekStartsOn } = await home();
    const setting: Setting = { kind: "bigquery", upload, dates: dateReader(timeZone), currency, weekStartsOn, today: localDay(new Date(), timeZone), headingCurrency: {}, topics: new Set() };
    const out: Page<unknown> = { records: [], skipped: [], next };
    rows.forEach((cells, i) => {
      const values = Object.fromEntries(wanted.map(([name, theirs]) => [name, (cells[columns.indexOf(theirs)] ?? "").trim()]));
      const { result } = convertRow(kind, { values }, setting);
      if ("record" in result) return void out.records.push(result.record);
      const problem = "problem" in result ? result.problem : null;
      const label = upload.columns.find(({ name }) => name === problem?.column)?.label;
      out.skipped.push({ ref: values.externalId || `row ${i + 1}`, why: problem ? (label ? `${label}: ${problem.why}.` : problem.why) : "It isn't in a form we can read." });
    });
    return out as Page<never>;
  }

  return {
    connect: warehouse.check,
    status: () => stateOf(async () => { await warehouse.check(); for (const name of names) await open.columns(name); }),
    read: reader({
      // The tables on the list, once each of them opened.
      choices: async (): Promise<Choice[]> => { for (const name of names) await open.columns(name); return names.map((name) => ({ id: name, label: name })); },
      "companies.page": ({ position }) => page("companies", position),
      "contacts.page": ({ position }) => page("contacts", position),
      "deals.page": ({ position }) => page("deals", position),
      count: async () => null,
    }),
    // Only Google can end a key. The access note tells the owner where.
    disconnect: async () => {},
  };
}
