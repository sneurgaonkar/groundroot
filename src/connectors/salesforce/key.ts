// What an owner pastes for Salesforce: the address of their own Salesforce, and
// the two halves of an app that they made there. The three belong together.
// https://help.salesforce.com/s/articleView?id=sf.remoteaccess_oauth_client_credentials_flow.htm
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { SALESFORCE_HOST } from "../allowed.ts";

const secret = (least: number) => z.string().regex(/^[\x21-\x7e]+$/).min(least).max(500);
const saved = z.strictObject({ host: z.string().max(120).regex(SALESFORCE_HOST), id: secret(20), secret: secret(10) });
export type SalesforceKey = z.output<typeof saved>;

/** Nothing but a plain host name, with a path behind it at most. */
const PLAIN = /^https:\/\/([a-z0-9.-]+)(?:[/?#].*)?$/i;
/** The same company has these addresses in the browser. They differ only at their end. */
const IN_BROWSER = [".lightning.force.com", ".my.salesforce-setup.com"];

/** The one address that programs use, from any page that someone copied in their Salesforce. */
export function hostOf(address: string): string {
  const text = address.trim();
  const host = PLAIN.exec(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`)?.[1]?.toLowerCase() ?? "";
  const end = IN_BROWSER.find((one) => host.endsWith(one));
  const found = end ? `${host.slice(0, -end.length)}.my.salesforce.com` : host;
  if (!SALESFORCE_HOST.test(found)) throw new AppError("salesforce_address");
  return found;
}

export function tidySalesforceKey(pasted: string, address = "", clientId = ""): string {
  const key = { host: hostOf(address), id: clientId.trim(), secret: pasted.trim() };
  // Every consumer key starts this way, so the two were mixed up.
  if (key.secret.startsWith("3MVG") && !key.id.startsWith("3MVG")) throw new AppError("salesforce_key_swapped");
  if (!saved.safeParse(key).success) throw new AppError("salesforce_key_form");
  return JSON.stringify(key);
}

export function readSalesforceKey(key: string | undefined): SalesforceKey {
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
