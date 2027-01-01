// What an owner pastes for Pipedrive: the address of their company there, and
// the token of one user. The two belong together, because a user has another
// token in every company.
// https://pipedrive.readme.io/docs/core-api-concepts-authentication
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { PIPEDRIVE_HOST } from "../allowed.ts";

const saved = z.strictObject({ host: z.string().max(80).regex(PIPEDRIVE_HOST), token: z.string().regex(/^[\x21-\x7e]{20,200}$/) });
export type PipedriveKey = z.output<typeof saved>;

/** Nothing but a plain host name, with a path behind it at most. */
const PLAIN = /^https:\/\/([a-z0-9.-]+)(?:[/?#].*)?$/i;

/** The company's own address, from any page that someone copied in their Pipedrive, or from its name alone. */
export function hostOf(address: string): string {
  const text = address.trim();
  const whole = /^[a-z]+:\/\//i.test(text) ? text : `https://${text}`;
  const host = PLAIN.exec(whole)?.[1]?.toLowerCase() ?? "";
  const found = /^[a-z0-9-]+$/i.test(text) ? `${host}.pipedrive.com` : host;
  if (!PIPEDRIVE_HOST.test(found)) throw new AppError("pipedrive_address");
  return found;
}

export function tidyPipedriveKey(pasted: string, address = ""): string {
  const key = { host: hostOf(address), token: pasted.trim() };
  if (!saved.safeParse(key).success || key.token.includes("://")) throw new AppError("pipedrive_key_form");
  return JSON.stringify(key);
}

export function readPipedriveKey(key: string | undefined): PipedriveKey {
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
