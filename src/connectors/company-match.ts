// Which company someone belongs to, by the domain of their work address. It
// never guesses: no match, or two different companies, means "we don't know".
import { jsonChunks } from "../db/bulk.ts";

/** Mail services anyone can use, so the domain says nothing about where someone works. */
export const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com", "aol.com", "icloud.com", "me.com", "mac.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.net", "mail.com", "zoho.com", "fastmail.com", "hey.com", "comcast.net", "verizon.net", "att.net", "sbcglobal.net"]);

export const domainOf = (email: string): string => email.slice(email.lastIndexOf("@") + 1).trim().toLowerCase();
/** The domains of the workspace's own team. An owner who signs in with a free address doesn't make everyone else on it a colleague. */
export const ownDomainsOf = (emails: readonly string[]): Set<string> => new Set(emails.map(domainOf).filter((domain) => !FREE_MAIL.has(domain)));
/** Everyone who isn't on the team, each address once. */
export const outsiders = (emails: readonly string[], ownDomains: ReadonlySet<string>): string[] =>
  [...new Set(emails.map((email) => email.trim().toLowerCase()))].filter((email) => !ownDomains.has(domainOf(email))).sort();

/** For each group of addresses, such as the guests of one meeting, the one company they come from. null if there is none or more than one. */
export async function matchCompanies(db: D1Database, groups: readonly (readonly string[])[], ownDomains: ReadonlySet<string>): Promise<(string | null)[]> {
  const domains = groups.map((emails) => [...new Set(outsiders(emails, ownDomains).map(domainOf).filter((domain) => !FREE_MAIL.has(domain)))]);
  const found = new Map<string, string>();
  for (const chunk of jsonChunks([...new Set(domains.flat())])) {
    // Two records with one domain are one company twice. The one with an open deal is the one people work with.
    const { results } = await db.prepare(`SELECT j.value AS domain, c.id FROM json_each(?1) j JOIN companies c ON c.domain IN (j.value, 'www.' || j.value)
      ORDER BY EXISTS (SELECT 1 FROM deals d WHERE d.company_id = c.id AND d.is_open = 1 AND d.deleted_at IS NULL), c.id DESC`).bind(chunk).all<{ domain: string; id: string }>();
    for (const { domain, id } of results) found.set(domain, id); // the last one wins
  }
  return domains.map((list) => {
    const companies = new Set(list.flatMap((domain) => found.get(domain) ?? []));
    return companies.size === 1 ? [...companies][0]! : null;
  });
}
