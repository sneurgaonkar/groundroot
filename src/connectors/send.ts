// The one place where a connector's request leaves. It limits the time and the
// size, and never follows a redirect, because the request carries a key.
import { AppError } from "../core/errors.ts";
import { TryAgain } from "./types.ts";

const TIMEOUT_MS = 25_000;
// A Worker has 128 MB in all, and a parsed answer takes several times its size.
const MAX_BYTES = 12_000_000;

/** `body` is undefined when the answer wasn't JSON. Nothing in it can be trusted yet. */
export type Answer = { status: number; body: unknown; waitSeconds: number | null };

export async function send(url: string, request: { method: string; key: string; headers?: Record<string, string>; body?: unknown }): Promise<Answer> {
  const headers: Record<string, string> = { accept: "application/json", authorization: `Bearer ${request.key}`, ...request.headers };
  if (request.body !== undefined) headers["content-type"] = "application/json";
  let response: Response;
  let text: string | null;
  try {
    response = await fetch(url, {
      method: request.method, headers, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS),
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
    });
    text = await readText(response);
  } catch (error) {
    throw new TryAgain(error instanceof Error && error.name === "TimeoutError" ? "tool_timeout" : "tool_unavailable");
  }
  if (text === null) throw new AppError("tool_bad_answer");
  return { status: response.status, body: parse(text), waitSeconds: waitSeconds(response.headers.get("retry-after")) };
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
