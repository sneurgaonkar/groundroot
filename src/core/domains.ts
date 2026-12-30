// Whose email domain is it? The workspace's own team, a company, or a mail service that anyone can use.

/** Mail services anyone can use. An owner who signs in with one doesn't make everyone else on it a colleague. */
export const FREE_MAIL = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com", "aol.com", "icloud.com", "me.com", "mac.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.net", "mail.com", "zoho.com", "fastmail.com", "hey.com", "comcast.net", "verizon.net", "att.net", "sbcglobal.net"]);

export const domainOf = (email: string): string => email.slice(email.lastIndexOf("@") + 1).trim().toLowerCase();
export const ownDomainsOf = (emails: readonly string[]): Set<string> => new Set(emails.map(domainOf).filter((domain) => !FREE_MAIL.has(domain)));
