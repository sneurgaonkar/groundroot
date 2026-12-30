import { AppError } from "../core/errors.ts";
import type { Status } from "./types.ts";

/** The connection itself is fine, and only the time is wrong. A sync that stopped for these must run again by itself. */
const PASSES = ["tool_daily_limit", "google_clock"];

/** `check` throws if the connection can't be used. A final error is an answer about that. "Try again" is not, so it is passed on. */
export async function stateOf(check: () => Promise<unknown>): Promise<Status> {
  try {
    await check();
    return { state: "connected" };
  } catch (error) {
    if (!(error instanceof AppError)) throw error;
    return PASSES.includes(error.code) ? { state: "connected" } : { state: "broken", code: error.code };
  }
}
