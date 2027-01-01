// The form of a published Outlook calendar's link, the one that ends in
// "calendar.ics". Nothing else at Microsoft may be asked.
// https://learn.microsoft.com/en-us/exchange/sharing/publish-subscribe-calendars

/** For work and school: a code for the mailbox with the company's domain, and then the long part that keeps the link secret. */
const WORK = /^https:\/\/outlook\.(?:office365|office)\.com\/owa\/calendar\/[0-9a-f]{32}@((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62})\/[0-9a-z]{16,200}\/(?:reach)?calendar\.ics$/i;
/** For a personal account. */
const PERSONAL = /^https:\/\/outlook\.live\.com\/owa\/calendar\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/cid-[0-9a-f]{8,32}\/(?:reach)?calendar\.ics$/i;
export const PUBLISHED = [WORK, PERSONAL] as const;

/** The company's domain, which a link for work names. */
export const companyOf = (link: string): string | null => WORK.exec(link)?.[1]!.toLowerCase() ?? null;
