// Only for tests: a made-up Salesforce that understands the questions we ask.
// Anything else it refuses, as the real one would.
import { answerWith, json, type Sent } from "../test-helpers.ts";
import type { ConnectionSettings } from "../types.ts";
import { longId } from "./ids.ts";

export const HOST = "harborlane.my.salesforce.com";
/** Put together here, so that nothing in the code looks like a real key. */
export const CLIENT_ID = `3MVG${"made.up_".repeat(8)}`;
export const SECRET = "MADEUP".repeat(8);
export const settings: ConnectionSettings = { key: JSON.stringify({ host: HOST, id: CLIENT_ID, secret: SECRET }) };

/** The long form of a made-up ID, as Salesforce's programs give it. */
export const sfId = (start: string, n: number): string => longId(`${start}Kx0000${String(n).padStart(6, "0")}`);
export const short = (start: string, n: number): string => sfId(start, n).slice(0, 15);

type Value = string | number | boolean | null;
export type Records = Record<string, Record<string, Value>[]>;
const MAIN = {
  Account: ["Id", "Name", "Website", "NumberOfEmployees", "Industry", "OwnerId", "BillingCountry"], Contact: ["Id", "Name", "Email", "AccountId", "LeadSource", "CreatedDate", "Title", "OwnerId", "HasOptedOutOfEmail"],
  Lead: ["Id", "Name", "Email", "LeadSource", "CreatedDate", "IsConverted", "ConvertedDate", "ConvertedContactId", "Title", "OwnerId", "HasOptedOutOfEmail"],
  Opportunity: ["Id", "Name", "StageName", "Amount", "CloseDate", "AccountId", "OwnerId", "LeadSource", "CreatedDate", "IsClosed", "IsWon"],
} as Record<string, string[]>;
const DEFAULTS: Record<string, Record<string, Value>> = { Lead: { IsConverted: false }, Task: { IsRecurrence: false, IsClosed: true }, Event: { IsChild: false, IsPrivate: false, IsRecurrence: false, IsAllDayEvent: false }, User: { UserType: "Standard" }, EmailMessage: { Status: "3" } };

const valueOf = (text: string): Value => (text.startsWith("'") ? text.slice(1, -1) : text === "true" ? true : text === "false" ? false : text === "null" ? null : text);
function holds(row: Record<string, Value>, condition: string): boolean {
  const either = /^\((.+ OR .+)\)$/.exec(condition);
  if (either) return either[1]!.split(" OR ").some((one) => holds(row, one));
  const list = /^(\w+) IN \((.+)\)$/.exec(condition);
  const has = (name: string) => row[name] ?? null;
  if (list) return list[2]!.split(", ").some((one) => String(has(list[1]!)).slice(0, 15) === String(valueOf(one)).slice(0, 15));
  const [, name, sign, text] = /^(\w+) (=|!=|>=|>) ('[^']*'|[\w:.-]+)$/.exec(condition) ?? [];
  if (!name) throw new Error(`The made-up Salesforce doesn't understand "${condition}"`);
  const mine = has(name), other = valueOf(text!);
  if (sign === "=") return mine === other;
  if (sign === "!=") return mine !== other;
  if (mine === null) return false;
  // A day and a moment are both told by their first letters.
  return sign === ">" ? String(mine) > String(other) : Date.parse(String(mine)) >= Date.parse(String(other));
}

export type Options = {
  /** Fields that the user may not see, such as "Opportunity.Amount". */ hidden?: string[];
  /** Kinds of record that the user may not read. */ closed?: string[];
  /** Most rows in one answer, whatever was asked for. */ most?: number;
  /** Instead of an answer to everything but the sign-in. */ instead?: (sent: Sent) => Response | Promise<Response> | undefined;
  /** Instead of a token. */ token?: () => Response;
  currencies?: boolean;
  /** Fields of the company's own, beside the standard ones. */ own?: Record<string, { name: string; label?: string; type?: string }[]>;
};
export const refusal = (errorCode: string, status = 400, message = "Made up"): Response => json([{ message, errorCode }], status);

export function fakeSalesforce(records: Records, { hidden = [], closed = [], most = Infinity, instead, token, currencies = false, own: custom = {} }: Options = {}): (sent: Sent) => Response | Promise<Response> {
  return async (sent) => {
    if (sent.path === "/services/oauth2/token") {
      if (token) return token();
      if (sent.body.client_id !== CLIENT_ID || sent.body.client_secret !== SECRET || sent.body.grant_type !== "client_credentials") return json({ error: "invalid_client", error_description: "invalid client credentials" }, 400);
      return json({ access_token: "made-up-token", instance_url: `https://${HOST}`, id: `https://${HOST}/id/1/2`, token_type: "Bearer", scope: "api" });
    }
    if (sent.headers.get("authorization") !== "Bearer made-up-token") return refusal("INVALID_SESSION_ID", 401);
    const own = await instead?.(sent);
    if (own) return own;
    const about = /\/sobjects\/(\w+)\/describe$/.exec(sent.path)?.[1];
    if (about) return closed.includes(about) ? refusal("NOT_FOUND", 404) : json({ name: about, queryable: true, fields: [...MAIN[about]!, ...(currencies ? ["CurrencyIsoCode"] : [])].filter((name) => !hidden.includes(`${about}.${name}`)).map((name): object => ({ name, label: name })).concat((custom[about] ?? []).filter(({ name }) => !hidden.includes(`${about}.${name}`))) });
    const [, asked, from, where, size] = /^SELECT (.+?) FROM (\w+)(?: WHERE (.+?))?(?: ORDER BY Id LIMIT (\d+))?$/.exec(sent.url.searchParams.get("q")!)!;
    if (closed.includes(from!)) return refusal("INVALID_TYPE", 400, `sObject type '${from}' is not supported.`);
    const fields = asked === "COUNT()" ? [] : asked!.split(", ");
    if (fields.some((name) => hidden.includes(`${from}.${name}`) || (from! in MAIN && ![...MAIN[from!]!, "MasterRecordId", ...(currencies ? ["CurrencyIsoCode"] : []), ...(custom[from!] ?? []).map((one) => one.name)].includes(name)))) return refusal("INVALID_FIELD");
    const conditions = where ? where.split(" AND ") : [];
    const found = (records[from!] ?? []).map((row) => ({ ...DEFAULTS[from!], ...row })).filter((row: Record<string, Value>) => (sent.path.endsWith("/queryAll") || row.IsDeleted !== true) && conditions.every((one) => holds(row, one))).sort((a: Record<string, Value>, b: Record<string, Value>) => (String(a.Id) < String(b.Id) ? -1 : 1));
    if (asked === "COUNT()") return json({ totalSize: found.length, done: true, records: [] });
    const limited = found.slice(0, Number(size)), rows = limited.slice(0, most);
    return json({ totalSize: limited.length, done: rows.length === limited.length, ...(rows.length < limited.length && { nextRecordsUrl: "/services/data/v68.0/query/01gMADEUP-2000" }), records: rows.map((row: Record<string, Value>) => ({ attributes: { type: from, url: "/x" }, ...Object.fromEntries(fields.map((name) => [name, row[name] ?? null])) })) });
  };
}
export const onSalesforce = (records: Records, options?: Options): Sent[] => answerWith(fakeSalesforce(records, options));
/** What was asked, without the sign-in. */
export const questions = (sent: readonly Sent[]): string[] => sent.flatMap(({ url }) => url.searchParams.get("q") ?? []);
