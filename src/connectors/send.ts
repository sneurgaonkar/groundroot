// The one place where a connector's request leaves. It lets only the addresses
// in allowed.ts through, limits the time and the size, and never follows a
// redirect, because the request carries a key.
import { AppError } from "../core/errors.ts";
import { checkAllowed, type Service } from "./allowed.ts";
import { TryAgain } from "./types.ts";

const TIMEOUT_MS = 25_000;
// A Worker has 128 MB in all, and a parsed answer takes several times its size.
const MAX_BYTES = 12_000_000;
const MAX_TEXT = 200;

/** `body` is undefined when the answer wasn't JSON, and then `text` holds its start. Nothing in either can be trusted yet. */
export type Answer = { status: number; body: unknown; text: string; waitSeconds: number | null };
export type Request = {
  method: "GET" | "POST";
  /** Sent as "Authorization: Bearer". Left out where the key is in the address or the form. */
  key?: string;
  /** For a tool that wants the key alone in a header of its own. */
  keyHeader?: "x-api-key";
  /** Anthropic wants to know for which version of its API a question was written. */
  version?: "2023-06-01";
  /** For an answer that takes longer than a tool usually may. */
  timeoutMs?: number;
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
  const headers: Record<string, string> = { accept: "application/json" };
  if (request.key !== undefined) headers[request.keyHeader ?? "authorization"] = request.keyHeader ? request.key : `Bearer ${request.key}`;
  if (request.version) headers["anthropic-version"] = request.version;
  if (request.body) headers["content-type"] = "application/json";
  if (request.form) headers["content-type"] = "application/x-www-form-urlencoded";
  let response: Response;
  let text: string | null;
  try {
    response = await fetch(url, {
      method: request.method, headers, redirect: "manual", signal: AbortSignal.timeout(request.timeoutMs ?? TIMEOUT_MS),
      body: request.form ? new URLSearchParams(request.form).toString() : request.body && JSON.stringify(request.body),
    });
    text = await readText(response);
  } catch (error) {
    throw new TryAgain(error instanceof Error && error.name === "TimeoutError" ? "tool_timeout" : "tool_unavailable");
  }
  if (text === null) throw new AppError("tool_bad_answer");
  const body = parse(text);
  return { status: response.status, body, text: body === undefined ? text.slice(0, MAX_TEXT) : "", waitSeconds: waitSeconds(response.headers.get("retry-after")) };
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
