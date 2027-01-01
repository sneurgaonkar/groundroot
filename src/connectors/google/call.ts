// Asks Google something with a service account's key, and turns every kind of
// refusal into one of our own errors.
import { AppError } from "../../core/errors.ts";
import { send, throwIfBusy, type Request } from "../send.ts";
import { TryAgain, type ConnectionSettings } from "../types.ts";
import { getToken } from "./key.ts";

export type GoogleKind = "google_analytics" | "search_console" | "google_calendar" | "google_ads";
/** The warehouse asks the same way, with a key of its own, and a sheet stands in for a file of several tools. */
type Asks = GoogleKind | "bigquery" | "google_sheets";
/** Reading only. Google itself refuses anything else that comes with such a token, except for Google Ads. */
const SCOPE: Record<Asks, string> = {
  google_analytics: "https://www.googleapis.com/auth/analytics.readonly",
  search_console: "https://www.googleapis.com/auth/webmasters.readonly",
  // Narrower than calendar.readonly, which also shows the list of calendars and their settings.
  google_calendar: "https://www.googleapis.com/auth/calendar.events.readonly",
  // Google has no narrower one. The account's own access level there is "Read only", and allowed.ts lets only questions out.
  google_ads: "https://www.googleapis.com/auth/adwords",
  bigquery: "https://www.googleapis.com/auth/bigquery.readonly",
  google_sheets: "https://www.googleapis.com/auth/spreadsheets.readonly",
};
/** What to tell the owner when Google's service is off, and when the account isn't let in. */
const REFUSED: Record<Asks, { off: string; noAccess: string; gone?: string }> = {
  google_analytics: { off: "google_api_off_analytics", noAccess: "google_no_access_analytics" },
  search_console: { off: "google_api_off_search", noAccess: "google_no_access_search" },
  google_calendar: { off: "google_api_off_calendar", noAccess: "google_no_access_calendar" },
  google_ads: { off: "google_api_off_ads", noAccess: "google_no_access_ads" },
  bigquery: { off: "warehouse_api_off", noAccess: "warehouse_no_access", gone: "warehouse_no_table" },
  google_sheets: { off: "google_api_off_sheets", noAccess: "sheet_not_shared", gone: "sheet_not_found" },
};
/** A token lasts an hour. */
const REUSE_MS = 50 * 60_000;

/** A question with a body is a POST, and one without is a GET. */
export type AskGoogle = (address: string, body?: object) => Promise<unknown>;

/** Tries the key alone. */
export const tokenFor = (kind: Asks, { key }: ConnectionSettings): Promise<string> => getToken(key, SCOPE[kind]);

export function askGoogle(kind: Asks, { key }: ConnectionSettings, limits: Pick<Request, "timeoutMs" | "tooLarge"> = {}): AskGoogle {
  let token: { value: Promise<string>; from: number } | null = null;
  const current = (): Promise<string> => {
    if (!token || Date.now() - token.from > REUSE_MS) token = { value: getToken(key, SCOPE[kind]), from: Date.now() };
    const { value } = token;
    // One that failed isn't kept.
    value.catch(() => { if (token?.value === value) token = null; });
    return value;
  };
  return async (address, body) => {
    const { status, body: answer, waitSeconds } = await send(kind, address, { method: body ? "POST" : "GET", key: await current(), ...limits, ...(body && { body }) });
    if (status === 200) return answer;
    return refuse(kind, status, answer, waitSeconds);
  };
}

function refuse(kind: Asks, status: number, body: unknown, wait: number | null): never {
  const text = JSON.stringify(body ?? "").toLowerCase();
  if (kind === "google_ads") {
    // Since September 2026 the Google Cloud project itself needs a level of access, and a new one has none.
    if (/cloud_project_not_approved|developer_token_not_approved|developer_token_prohibited/.test(text)) throw new AppError("google_ads_not_approved");
    // It says 401 for an address that is in no account, although the key is fine.
    if (/not_ads_user/.test(text)) throw new AppError(REFUSED[kind].noAccess);
    if (status === 429 && /number of operations/.test(text)) throw new AppError("tool_daily_limit");
  }
  // Google counts by the hour and by the day, and only the text tells which one ran out.
  if (status === 429 && /per ?day|daily/.test(text)) throw new AppError("tool_daily_limit");
  // Search Console and Calendar say 403 for "too many requests" too.
  if (status === 403 && /quotaexceeded|ratelimitexceeded/.test(text)) throw new TryAgain("tool_slow_down", wait);
  throwIfBusy(status, wait);
  if (status === 403 && /service_disabled|accessnotconfigured|has not been used in project/.test(text)) throw new AppError(REFUSED[kind].off);
  if (status === 401) throw new AppError("google_key_revoked");
  if (status === 403) throw new AppError(REFUSED[kind].noAccess);
  if (status === 404) throw new AppError(REFUSED[kind].gone ?? "tool_choice_gone");
  // Said before anything is read, so it cost nothing.
  if (/bytesbilledlimitexceeded|limit for bytes billed/.test(text)) throw new AppError("warehouse_too_large");
  if (kind === "bigquery" && /invalidquery/.test(text)) throw new AppError("warehouse_question");
  if (kind === "google_sheets" && /unable to parse range/.test(text)) throw new AppError("sheet_tab_gone");
  // An Excel file in Google Drive opens like a sheet, and isn't one.
  if (kind === "google_sheets" && /not supported for this document/.test(text)) throw new AppError("sheet_is_excel");
  throw new AppError("tool_refused");
}
