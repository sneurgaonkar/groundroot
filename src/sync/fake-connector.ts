// Only for tests: a connector that reads from arrays and fails when told to.
import type { OpenConnector } from "../connectors/index.ts";
import type { Action, CallRecord, CompanyRecord, Connector, ContactRecord, DayRecord, DealRecord, MeetingRecord, ObjectName, SettingRecord, Skipped, Status } from "../connectors/types.ts";

export type Script = {
  companies?: CompanyRecord[]; contacts?: ContactRecord[]; deals?: DealRecord[]; days?: DayRecord[]; meetings?: MeetingRecord[]; calls?: CallRecord[];
  /** Come with the first page of days. */
  settings?: SettingRecord[];
  pageSize?: number;
  /** Bad records, all on the first page. */
  skipped?: Partial<Record<ObjectName, Skipped[]>>;
  /** Runs before each read. Throw a TryAgain, an AppError or anything else to make that read fail. `nth` counts the reads of this kind, from 1. */
  before?: (read: { action: Action; position: string | null; nth: number }) => void | Promise<void>;
  counts?: Partial<Record<ObjectName, number>>;
  status?: Status;
};

/** Change `script` between runs to change what the tool holds. `reads` lists every page asked for. */
export function fakeConnector(script: Script): { open: OpenConnector; reads: { action: Action; position: string | null; from?: string; to?: string }[] } {
  const reads: { action: Action; position: string | null; from?: string; to?: string }[] = [];
  const connector: Connector = {
    connect: async () => {},
    status: async () => script.status ?? { state: "connected" },
    describeAccess: () => ({ reads: [], wider: null, passesThrough: [] }),
    disconnect: async () => {},
    read: async (action: Action, params: { position?: string | null; from?: string; to?: string; object?: ObjectName }): Promise<any> => {
      const position = params.position ?? null;
      reads.push({ action, ...params, position });
      await script.before?.({ action, position, nth: reads.filter((one) => one.action === action).length });
      if (action === "count") return script.counts?.[params.object!] ?? null;
      if (action === "choices") return [];
      const object = action.slice(0, -".page".length) as ObjectName;
      const all = object === "days" ? (script.days ?? []).filter((one) => one.day >= params.from! && one.day <= params.to!) : script[object] ?? [];
      const size = script.pageSize ?? 100;
      const from = Number(position ?? 0);
      return { records: all.slice(from, from + size), skipped: from === 0 ? script.skipped?.[object] ?? [] : [], ...(object === "days" && from === 0 && script.settings && { settings: script.settings }), next: from + size < all.length ? String(from + size) : null };
    },
  };
  return { open: async () => connector, reads };
}

const at = "2027-01-04T15:00:00.000Z";
export const company = (n: number, values: Partial<CompanyRecord> = {}): CompanyRecord => ({ externalId: `c${n}`, name: `Company ${n}`, domain: `company${n}.example`, employees: n, segment: "Small", ...values });
export const contact = (n: number, values: Partial<ContactRecord> = {}): ContactRecord => ({ externalId: `p${n}`, name: `Person ${n}`, email: `person${n}@company${n}.example`, companyExternalId: `c${n}`, createdAt: at, qualifiedAt: null, source: "LinkedIn", campaign: null, createdByImport: false, mergedFrom: [], ...values });
export const deal = (n: number, values: Partial<DealRecord> = {}): DealRecord => ({ externalId: `d${n}`, name: `Deal ${n}`, companyExternalId: `c${n}`, ownerRef: "rep-1", stage: "Demo", amount: 1_240_000, currency: "USD", createdAt: at, closedAt: null, closeDate: "2027-04-15", source: null, isOpen: true, isWon: false, history: null, ...values });
export const day = (date: string, values: Partial<DayRecord> = {}): DayRecord => ({ day: date, source: "google_analytics", metric: "sessions", dimensions: { channel: "Email" }, value: 10, isFinal: true, ...values });
export const call = (n: number, values: Partial<CallRecord> = {}): CallRecord => ({
  externalId: `t${n}`, title: `Call ${n}`, startedAt: "2027-01-11T16:00:00.000Z", minutes: 30, internalOnly: false,
  guests: [{ name: "Maya Ortiz", email: "maya@harborlane.example", internal: true }, { name: `Person ${n}`, email: `person${n}@company${n}.example`, internal: null }],
  lines: [{ speaker: "Maya Ortiz", email: null, startSecond: 0, text: "How do you plan shifts today?" }, { speaker: `Person ${n}`, email: null, startSecond: 6, text: `We use a spreadsheet, and it takes ${n} hours a week.` }], ...values,
});
