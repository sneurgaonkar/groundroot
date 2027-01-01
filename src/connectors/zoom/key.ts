// What an owner pastes for Zoom: the three parts of an app that they made in
// their own Zoom account. They belong together.
// https://developers.zoom.us/docs/internal-apps/s2s-oauth/
import { z } from "zod";
import { AppError } from "../../core/errors.ts";

const part = z.string().regex(/^[\w-]+$/).min(8).max(200);
const saved = z.strictObject({ account: part, id: part, secret: part });
export type ZoomKey = z.output<typeof saved>;

export function tidyZoomKey(secret: string, account = "", id = ""): string {
  const key = { account: account.trim(), id: id.trim(), secret: secret.trim() };
  // The same part in two fields can't be right.
  if (!saved.safeParse(key).success || new Set(Object.values(key)).size < 3) throw new AppError("zoom_key_form");
  return JSON.stringify(key);
}

export function readZoomKey(key: string | undefined): ZoomKey {
  let parsed: unknown;
  try {
    parsed = JSON.parse(key ?? "");
  } catch {
    throw new AppError("tool_signed_out");
  }
  const checked = saved.safeParse(parsed);
  if (!checked.success) throw new AppError("tool_signed_out");
  return checked.data;
}
