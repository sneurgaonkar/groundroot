// Asks Google something with a service account's key, and turns every kind of
// refusal into one of our own errors.
import { AppError } from "../../core/errors.ts";
import { send, throwIfBusy } from "../send.ts";
import { TryAgain, type ConnectionSettings } from "../types.ts";
import { getToken } from "./key.ts";

export type GoogleKind = "google_analytics" | "search_console";
/** Reading only. Google itself refuses anything else that comes with such a token. */
const SCOPE: Record<GoogleKind, string> = {
  google_analytics: "https://www.googleapis.com/auth/analytics.readonly",
  search_console: "https://www.googleapis.com/auth/webmasters.readonly",
};
/** A token lasts an hour. */
const REUSE_MS = 50 * 60_000;

/** A question with a body is a POST, and one without is a GET. */
export type AskGoogle = (address: string, body?: object) => Promise<unknown>;

export function askGoogle(kind: GoogleKind, { key }: ConnectionSettings): AskGoogle {
  let token: { value: Promise<string>; from: number } | null = null;
  const current = (): Promise<string> => {
    if (!token || Date.now() - token.from > REUSE_MS) token = { value: getToken(key, SCOPE[kind]), from: Date.now() };
    const { value } = token;
    // One that failed isn't kept.
    value.catch(() => { if (token?.value === value) token = null; });
    return value;
  };
  return async (address, body) => {
    const { status, body: answer, waitSeconds } = await send(kind, address, { method: body ? "POST" : "GET", key: await current(), ...(body && { body }) });
    if (status === 200) return answer;
    return refuse(kind, status, answer, waitSeconds);
  };
}

function refuse(kind: GoogleKind, status: number, body: unknown, wait: number | null): never {
  const text = JSON.stringify(body ?? "").toLowerCase();
  // Google counts by the hour and by the day, and only the text tells which one ran out.
  if (status === 429 && /per ?day|daily/.test(text)) throw new AppError("tool_daily_limit");
  // Search Console says 403 for "too many requests" too.
  if (status === 403 && /quotaexceeded|ratelimitexceeded/.test(text)) throw new TryAgain("tool_slow_down", wait);
  throwIfBusy(status, wait);
  const analytics = kind === "google_analytics";
  if (status === 403 && /service_disabled|accessnotconfigured|has not been used in project/.test(text)) throw new AppError(analytics ? "google_api_off_analytics" : "google_api_off_search");
  if (status === 401) throw new AppError("google_key_revoked");
  if (status === 403) throw new AppError(analytics ? "google_no_access_analytics" : "google_no_access_search");
  if (status === 404) throw new AppError("tool_choice_gone");
  throw new AppError("tool_refused");
}
