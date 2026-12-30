import { AppError } from "../core/errors.ts";
import type { Status } from "./types.ts";

/** A final error is an answer about the connection. "Try again" is not, so it is passed on. */
export async function stateOf(check: () => Promise<Status>): Promise<Status> {
  try {
    return await check();
  } catch (error) {
    if (error instanceof AppError) return { state: "broken", code: error.code };
    throw error;
  }
}
