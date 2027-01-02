// The one place where a connector's request leaves. It lets only the addresses
// in allowed.ts through, limits the time and the size, and never follows a
// redirect, because the request carries a key.
import { AppError } from "../core/errors.ts";
import { checkAllowed, checkCopy, type CopyTarget, type Service } from "./allowed.ts";
import { TryAgain } from "./types.ts";

const TIMEOUT_MS = 25_000;
// A Worker has 128 MB in all, and a parsed answer takes several times its size.
const MAX_BYTES = 12_000_000;
const MAX_TEXT = 200;

/** `body` is undefined when the answer wasn't JSON, and then `text` holds its start, or all of a calendar. Nothing in either can be trusted yet. */
export type Answer = { status: number; body: unknown; text: string; waitSeconds: number | null };
export type Request = {
  method: "GET" | "POST";
  /** Sent as "Authorization: Bearer". Left out where the key is in the address or the form. */
  key?: string;
  /** For a tool that wants the key alone in a header of its own. */
  keyHeader?: "x-api-key" | "x-api-token";
  /** For Zoom, which swaps these two for a token. */
  login?: { id: string; secret: string };
  /** For a file of text, such as a transcript: `text` then holds all of it. */
  wholeText?: true;
  /** Anthropic wants to know for which version of its API a question was written. */
  version?: "2023-06-01";
  /** Intercom answers in the form of this version, whatever the workspace is set to. */
  intercomVersion?: "2.19";
  /** Stripe changes its answers with each version, and sends the account's own one if none is named. */
  stripeVersion?: `${number}-${number}-${number}.${string}`;
  /** For an answer that takes longer than a tool usually may. */
  timeoutMs?: number;
  /** Asks for a calendar instead of JSON, and gives its whole text. */
  calendar?: true;
  /** What to say, as a code, when the answer is larger than we can take. Left out: that it can't be read. */
  tooLarge?: string;
  body?: object;
  form?: Record<string, string>;
};

/** `service` says whose key this is. It can only go to that service's own addresses. */
export async function send(service: Service, address: string, request: Request): Promise<Answer> {
  return sendChecked(checkAllowed(service, request.method, address, request.body), request);
}

/**
 * For an address that was checked already. Only `send` and src/cleanup/hubspot.ts
 * may call it. That one has a list of its own, so that the list here can stay
 * one that only reads. A test looks for any other caller.
 */
export async function sendChecked(url: string, request: Request): Promise<Answer> {
  const headers: Record<string, string> = { accept: request.calendar ? "text/calendar" : request.wholeText ? "text/vtt, text/plain" : "application/json" };
  if (request.login) headers.authorization = `Basic ${btoa(`${request.login.id}:${request.login.secret}`)}`;
  if (request.key !== undefined) headers[request.keyHeader ?? "authorization"] = request.keyHeader ? request.key : `Bearer ${request.key}`;
  if (request.version) headers["anthropic-version"] = request.version;
  if (request.intercomVersion) headers["intercom-version"] = request.intercomVersion;
  if (request.stripeVersion) headers["stripe-version"] = request.stripeVersion;
  if (request.body) headers["content-type"] = "application/json";
  if (request.form) headers["content-type"] = "application/x-www-form-urlencoded";
  const { answer, whole } = await leave(url, { method: request.method, headers, body: request.form ? new URLSearchParams(request.form).toString() : request.body && JSON.stringify(request.body) }, request.timeoutMs, request.tooLarge, request.calendar ? MAX_BYTES : MAX_TEXT);
  return request.wholeText ? { ...answer, text: whole } : answer;
}

export type CopyRequest = { method: "GET" | "POST" | "PUT" | "DELETE"; key: string; body?: object; /** A part of an upload, and which bytes it is. Without a part, it only asks how far the upload is. */ piece?: Uint8Array<ArrayBuffer>; range?: string };
/** `location` is where an upload goes on, and `range` which bytes of it have arrived. */
export type CopyAnswer = Answer & { location: string | null; range: string | null };
/** A part of a few megabytes takes longer than a question. */
const PIECE_TIMEOUT_MS = 90_000;

/**
 * For the copy to the company's own BigQuery, and nothing else. It has a list
 * of its own, so a connector can't write through `send`, and the copy can't
 * reach another tool. Only src/copy-out/bigquery.ts may call it. A test looks
 * for any other caller.
 */
export async function sendCopy(target: CopyTarget, address: string, { method, key, body, piece, range }: CopyRequest): Promise<CopyAnswer> {
  if (piece && method !== "PUT") throw new AppError("tool_action_refused");
  const url = checkCopy(target, address, { method, ...(body && { body }), ...(range !== undefined && { range }) });
  const headers: Record<string, string> = { accept: "application/json", authorization: `Bearer ${key}` };
  if (body) headers["content-type"] = "application/json";
  if (method === "PUT") headers["content-type"] = "application/octet-stream";
  if (range !== undefined) headers["content-range"] = range;
  const { answer, response } = await leave(url, { method, headers, body: piece ?? (body && JSON.stringify(body)) }, piece ? PIECE_TIMEOUT_MS : TIMEOUT_MS);
  return { ...answer, location: response.headers.get("location"), range: response.headers.get("range") };
}

async function leave(url: string, init: { method: string; headers: Record<string, string>; body?: BodyInit }, timeoutMs = TIMEOUT_MS, tooLarge = "tool_bad_answer", mostText = MAX_TEXT): Promise<{ answer: Answer; response: Response; whole: string }> {
  let response: Response;
  let text: string | null;
  try {
    response = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
    text = await readText(response);
  } catch (error) {
    throw new TryAgain(error instanceof Error && error.name === "TimeoutError" ? "tool_timeout" : "tool_unavailable");
  }
  if (text === null) throw new AppError(tooLarge);
  const body = parse(text);
  return { answer: { status: response.status, body, text: body === undefined ? text.slice(0, mostText) : "", waitSeconds: waitSeconds(response.headers.get("retry-after")) }, response, whole: text };
}

/** null when it is too large. */
async function readText(response: Response): Promise<string | null> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined; // Such as an error page. The caller goes by the status and its own check.
  }
}

/** Retry-After is a number of seconds or a date. */
function waitSeconds(header: string | null): number | null {
  if (!header) return null;
  const seconds = /^\d+$/.test(header) ? Number(header) : Math.ceil((Date.parse(header) - Date.now()) / 1000);
  return seconds > 0 ? seconds : null;
}

/** Throws when the other side is busy or down, which waiting can fix. */
export function throwIfBusy(status: number, wait: number | null = null): void {
  if (status === 429) throw new TryAgain("tool_slow_down", wait);
  if (status >= 500) throw new TryAgain("tool_unavailable", wait);
}
