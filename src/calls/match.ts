// Whose call was it? Company first, by the guests' email addresses, then the
// deal. Code never guesses between two: it asks a person.
import { emailFingerprint } from "../core/crypto.ts";
import { domainOf, FREE_MAIL, ownDomainsOf } from "../core/domains.ts";
import { emailPrint, onTheList } from "../your-data/forgotten.ts";

type Keys = Pick<Env, "DB" | "ENCRYPTION_SECRET">;
export type Guest = { name: string | null; email: string | null; internal: boolean | null };
type Person = { id: string; companyId: string | null; isInternal: boolean };
export type Match = { companyId: string | null; dealId: string | null; confidence: number };

/**
 * What `calls.match_confidence` says. From SURE_ENOUGH on, nothing is asked.
 * Below it and above NOTHING, two or more fit and a person has to pick.
 */
export const CONFIDENCE = { person: 1, companyAndDeal: 0.9, company: 0.8, severalDeals: 0.5, severalCompanies: 0.2, nothing: 0 } as const;
/** A first call often takes place before anyone opens the deal. */
const DAYS_BEFORE_DEAL = 14;
const DAY = 86_400_000;
export const SOON_AFTER_MS = DAYS_BEFORE_DEAL * DAY;

/** Records of the made-up sample company never mix with real calls. */
export const OWN_SOURCES = "NOT EXISTS (SELECT 1 FROM sources s WHERE s.id = t.source_id AND s.route = 'sample')";

export type Directory = {
  isInsider(guest: Pick<Guest, "email" | "internal">): boolean;
  /** Someone with this name works here. */
  isTeamName(name: string): boolean;
  personOf(email: string): string | null;
  isForgotten(email: string): boolean;
  companiesOf(emails: readonly string[]): string[];
  dealsOf(companyId: string, startedAt: Date): string[];
};
const plainName = (name: string) => name.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const tidyEmail = (email: string) => email.trim().toLowerCase();

/** Everything needed to match a few calls, read in a handful of queries. */
export async function directoryFor({ DB, ENCRYPTION_SECRET: secret }: Keys, written: readonly string[]): Promise<Directory> {
  const emails = [...new Set(written.map(tidyEmail))].filter((email) => email.includes("@"));
  const team = (await DB.prepare("SELECT email, name FROM user").all<{ email: string; name: string }>()).results;
  const [prints, hashes] = await Promise.all([Promise.all(emails.map((email) => emailPrint(secret, email))), Promise.all(emails.map((email) => emailFingerprint(secret, email)))]);
  const listed = await onTheList(DB, prints);
  const forgotten = new Set(emails.filter((_, i) => listed.has(prints[i]!)));

  const people = new Map<string, Person[]>();
  const byHash = new Map(hashes.map((hash, i) => [hash, emails[i]!]));
  const found = await DB.prepare(`SELECT t.id, t.email_hash AS hash, t.company_id AS companyId, t.is_internal AS isInternal FROM people t WHERE t.email_hash IN (SELECT value FROM json_each(?1)) AND ${OWN_SOURCES} ORDER BY t.id`)
    .bind(JSON.stringify(hashes)).all<{ id: string; hash: string; companyId: string | null; isInternal: number }>();
  for (const { hash, isInternal, ...one } of found.results) people.set(byHash.get(hash)!, [...(people.get(byHash.get(hash)!) ?? []), { ...one, isInternal: isInternal === 1 }]);

  const teamEmails = new Set(team.map(({ email }) => tidyEmail(email)));
  const teamNames = new Set(team.map(({ name }) => plainName(name)).filter((name) => name.includes(" ")));
  const own = ownDomainsOf([...teamEmails]);
  const domains = [...new Set(emails.map(domainOf))].filter((domain) => !own.has(domain) && !FREE_MAIL.has(domain));
  const byDomain = new Map<string, string[]>();
  const sites = await DB.prepare(`SELECT t.id, t.domain FROM companies t WHERE t.domain IN (SELECT value FROM json_each(?1)) AND ${OWN_SOURCES} ORDER BY t.id`)
    .bind(JSON.stringify(domains.flatMap((domain) => [domain, `www.${domain}`]))).all<{ id: string; domain: string }>();
  for (const { id, domain } of sites.results) byDomain.set(domain.replace(/^www\./, ""), [...(byDomain.get(domain.replace(/^www\./, "")) ?? []), id]);

  const wanted = new Set([...[...people.values()].flat().flatMap((one) => one.companyId ?? []), ...sites.results.map(({ id }) => id)]);
  const deals = (await DB.prepare("SELECT id, company_id AS companyId, created_on AS createdOn, closed_at AS closedAt, is_open AS isOpen FROM deals WHERE deleted_at IS NULL AND company_id IN (SELECT value FROM json_each(?1)) ORDER BY id")
    .bind(JSON.stringify([...wanted])).all<{ id: string; companyId: string } & DealTimes>()).results;

  return {
    isInsider: ({ email, internal }) => internal === true || (email !== null && (teamEmails.has(tidyEmail(email)) || own.has(domainOf(email)) || (people.get(tidyEmail(email)) ?? []).some((one) => one.isInternal))),
    isTeamName: (name) => teamNames.has(plainName(name)),
    personOf: (email) => people.get(tidyEmail(email))?.[0]?.id ?? null,
    isForgotten: (email) => forgotten.has(tidyEmail(email)),
    companiesOf: (list) => [...new Set(list.map(tidyEmail).flatMap((email) => {
      // The CRM knows where a person works, also when their mail comes from elsewhere. Their domain is the second best sign.
      const theirs = (people.get(email) ?? []).flatMap((one) => one.companyId ?? []);
      return theirs.length > 0 ? theirs : byDomain.get(domainOf(email)) ?? [];
    }))],
    dealsOf: (companyId, startedAt) => deals.filter((deal) => deal.companyId === companyId && fits(deal, startedAt)).map(({ id }) => id),
  };
}

export type DealTimes = { createdOn: number; closedAt: number | null; isOpen: number };
/** The deal was open when they talked, or was opened soon after. */
export const fits = ({ createdOn, closedAt, isOpen }: DealTimes, startedAt: Date): boolean =>
  createdOn <= startedAt.getTime() + DAYS_BEFORE_DEAL * DAY && (isOpen === 1 || (closedAt ?? 0) >= startedAt.getTime());

/** The deals of one company that a call on this day can be about. */
export async function fittingDeals({ DB }: Pick<Env, "DB">, companyId: string, startedAt: Date): Promise<string[]> {
  const { results } = await DB.prepare("SELECT id, created_on AS createdOn, closed_at AS closedAt, is_open AS isOpen FROM deals WHERE deleted_at IS NULL AND company_id = ?1 ORDER BY id").bind(companyId).all<{ id: string } & DealTimes>();
  return results.filter((deal) => fits(deal, startedAt)).map(({ id }) => id);
}

export function matchOf(directory: Directory, outsiders: readonly string[], startedAt: Date): Match {
  const companies = directory.companiesOf(outsiders);
  if (companies.length !== 1) return { companyId: null, dealId: null, confidence: companies.length === 0 ? CONFIDENCE.nothing : CONFIDENCE.severalCompanies };
  return withDeal(companies[0]!, directory.dealsOf(companies[0]!, startedAt));
}

/** One deal that fits is taken. With two or more, the company stands and the deal is asked. */
export const withDeal = (companyId: string, deals: readonly string[], confidence: number = CONFIDENCE.company): Match =>
  deals.length > 1 ? { companyId, dealId: null, confidence: CONFIDENCE.severalDeals } : { companyId, dealId: deals[0] ?? null, confidence: deals.length === 1 ? Math.max(confidence, CONFIDENCE.companyAndDeal) : confidence };

/** The email of a speaker, when the tool gives only a name: the guest with that name, or whose address spells it. Two that fit are none. */
export function emailFor(speaker: string, guests: readonly Guest[]): string | null {
  const name = plainName(speaker);
  if (!name) return null;
  const only = (list: readonly Guest[]) => { const emails = [...new Set(list.flatMap(({ email }) => (email ? [tidyEmail(email)] : [])))]; return emails.length === 1 ? emails[0]! : null; };
  const same = guests.filter((guest) => guest.name !== null && plainName(guest.name) === name);
  if (same.length > 0) return only(same);
  const letters = name.replaceAll(" ", "");
  return name.includes(" ") ? only(guests.filter(({ email }) => email && plainName(email.split("@")[0]!).replaceAll(" ", "") === letters)) : null;
}
