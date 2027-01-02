// What an owner pastes for Zendesk: the address of their company there, and the
// identifier and secret of an OAuth client that an admin made in it. Zendesk
// takes no API token after April 30, 2027, so there is no field for one.
// https://developer.zendesk.com/documentation/authentication/api-tokens-to-oauth
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { ZENDESK_HOST } from "../allowed.ts";

const saved = z.strictObject({ host: z.string().max(80).regex(ZENDESK_HOST), id: z.string().regex(/^[\w.-]{1,200}$/), secret: z.string().regex(/^[\w.~+/=-]{20,300}$/) });
export type ZendeskKey = z.output<typeof saved>;

/** Nothing but a plain host name, with a path behind it at most. */
const PLAIN = /^https:\/\/([a-z0-9.-]+)(?:[/?#].*)?$/i;

/** The company's own address, from any page that someone copied in their Zendesk, or from its name alone. */
export function hostOf(address: string): string {
  const text = address.trim();
  const host = PLAIN.exec(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`)?.[1]?.toLowerCase() ?? "";
  const found = /^[a-z0-9-]+$/i.test(text) ? `${host}.zendesk.com` : host;
  if (!ZENDESK_HOST.test(found)) throw new AppError("zendesk_address");
  return found;
}

export function tidyZendeskKey(secret: string, address = "", id = ""): string {
  const key = { host: hostOf(address), id: id.trim(), secret: secret.trim() };
  if (!saved.safeParse(key).success || key.id === key.secret || key.secret.includes("://")) throw new AppError("zendesk_key_form");
  return JSON.stringify(key);
}

export function readZendeskKey(key: string | undefined): ZendeskKey {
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
