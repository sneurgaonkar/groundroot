// What an owner pastes for Intercom: the access token of an app in their own
// workspace, and where that workspace is. Intercom keeps each one in one of
// three places, and a token works only there.
// https://developers.intercom.com/docs/build-an-integration/learn-more/authentication
import { z } from "zod";
import { AppError } from "../../core/errors.ts";

/** Where each place is asked. */
export const INTERCOM_HOSTS = { us: "https://api.intercom.io", eu: "https://api.eu.intercom.io", au: "https://api.au.intercom.io" } as const;
const saved = z.strictObject({ token: z.string().regex(/^[\w=+/.:-]{20,400}$/), region: z.enum(["us", "eu", "au"]) });
export type IntercomKey = z.output<typeof saved>;

export function tidyIntercomKey(pasted: string, address = ""): string {
  const text = address.trim(), url = URL.canParse(text) ? new URL(text) : null;
  const found = url && url.protocol === "https:" && !url.port && !url.username && !url.password ? /^app\.(?:(eu|au)\.)?intercom\.com$/.exec(url.hostname) : null;
  if (!found) throw new AppError("intercom_address");
  const key = saved.safeParse({ token: pasted.trim(), region: found[1] ?? "us" });
  if (!key.success || pasted.includes("://")) throw new AppError("intercom_key_form");
  return JSON.stringify(key.data);
}

export function readIntercomKey(key: string | undefined): IntercomKey {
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
