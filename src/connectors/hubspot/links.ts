// Links to a record in HubSpot. HubSpot names its own web address in every
// record it sends. Only the part that says which account it is gets kept, and
// only if it looks exactly as it should. Code builds the rest.
import { z } from "zod";
import type { HubspotObject } from "./read.ts";

/** Such as https://app-na2.hubspot.com/contacts/1234567. The part after "app" is the region. */
const ACCOUNT = /^https:\/\/app(?:-[a-z]{2}\d{1,2})?\.hubspot\.com\/contacts\/\d{1,20}(?=$|\/)/;
/** HubSpot's own numbers for its kinds of records. */
const TYPES = { contacts: "0-1", companies: "0-2", deals: "0-3" } as const satisfies Record<HubspotObject, string>;
const page = z.object({ results: z.array(z.object({ url: z.string().optional() })) });

/** The account's web address, from a page of its records. null if there is no record yet, or HubSpot sends no address. */
export function accountOf(answer: unknown): string | null {
  const parsed = page.safeParse(answer);
  return (parsed.success && ACCOUNT.exec(parsed.data.results[0]?.url ?? "")?.[0]) || null;
}

/** null for anything that isn't plainly an account of HubSpot and one of its IDs. */
export const recordLink = (webAddress: string | undefined, object: HubspotObject, externalId: string): string | null =>
  webAddress && ACCOUNT.exec(webAddress)?.[0] === webAddress && /^\d{1,20}$/.test(externalId) ? `${webAddress}/record/${TYPES[object]}/${externalId}` : null;
