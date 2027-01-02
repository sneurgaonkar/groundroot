// Compares a file of contacts with what Groundroot knows: who is a customer,
// who doesn't want emails, who asked to be forgotten. Plain code decides.
import { sql } from "drizzle-orm";
import { fitOf } from "../accounts/fit.ts";
import { nameInAddress } from "../brain/names.ts";
import { LATE_AFTER_HOURS } from "../connectors/late.ts";
import type { MARKS, VERDICTS, WHY_OUT } from "../core/api/lists.ts";
import { emailFingerprint } from "../core/crypto.ts";
import { domainOf, FREE_MAIL, ownDomainsOf } from "../core/domains.ts";
import type { Db } from "../db/index.ts";
import { SAMPLE_PREFIX, type Json } from "../db/schema.ts";
import { onlySample } from "../metrics/index.ts";
import { emailPrint, onTheList } from "../your-data/forgotten.ts";
import { field, isEmail, WHO, whoIn, type People } from "./table.ts";

export type WhyOut = (typeof WHY_OUT)[number];
export type Mark = (typeof MARKS)[number];
export type Verdict = (typeof VERDICTS)[number];
/** What couldn't be checked, or only with old data. */
export type Gap = "no_crm" | "crm_late" | "no_opt_outs" | "no_competitors" | "no_ideal" | "fit_unknown";
/** `cells` is empty for someone who was forgotten and for a row we can't read. */
export type Checked = { n: number; cells: string[]; out?: WhyOut; marks?: Mark[]; say?: string };
export type Counts = { rows: number; left: number; usable: number; out: Partial<Record<WhyOut, number>>; marked: Partial<Record<Mark, number>>; gaps: Gap[] };

export const LIST_COLUMNS = [
  ...WHO,
  field("website", "website", "company website", "domain", "company domain", "company domain name", "website url"),
  field("jobTitle", "job title", "jobtitle", "title", "role", "position"),
  field("employees", "employees", "number of employees", "company size", "headcount"),
  field("segment", "segment", "industry"),
];

const LEGAL = /[\s,]+(?:inc|llc|ltd|limited|corp|corporation|co|gmbh|ag|bv|plc|sarl|sa|oy|ab)\.?$/i;
/** "Larkhollow Clinic, Inc." and "larkhollow clinic" are one company. */
export const bare = (name: string) => name.replace(LEGAL, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
function hostOf(text: string): string | null {
  const address = text && (/^https?:\/\//i.test(text) ? text : `https://${text}`);
  return address && URL.canParse(address) ? new URL(address).hostname.replace(/^www\./, "") : null;
}

type Company = { id: string; name: string; domain: string | null; employees: number | null; segment: string | null; won: number; open: number };
type Person = { hash: string; internal: number; optedOut: number; companyId: string | null };
type Known = {
  people: Map<string, Person>; optOuts: Set<string>; companies: Company[]; own: Set<string>; ownNames: Set<string>; rivals: { names: Set<string>; hosts: Set<string> };
  ideal: { key: string; statement: string; valueJson: Json }[]; gaps: Gap[];
};

async function readKnown(db: Db, sample: boolean, hashes: readonly string[], hosts: readonly string[], names: readonly string[], now: Date): Promise<Known> {
  // Real and made-up companies never stand in one list.
  const ours = (column: string) => sql.raw(`(${column} glob '${SAMPLE_PREFIX}*') = ${sample ? 1 : 0}`);
  const wanted = JSON.stringify(hashes);
  const [people, optOuts, companies, staff, facts, watched, crm] = await Promise.all([
    db.all<Person>(sql`select email_hash as hash, max(is_internal) as internal, max(opted_out_at is not null) as optedOut, max(company_id) as companyId from people
      where email_hash in (select value from json_each(${wanted})) and ${ours("people.id")} group by email_hash`),
    // Who opted out holds for everyone, whatever brought it.
    db.all<{ hash: string }>(sql`select email_hash as hash from opt_outs where email_hash in (select value from json_each(${wanted}))`),
    db.all<Company>(sql`with state as (select company_id, max(is_won and not is_open) as won, max(is_open) as open from deals where deleted_at is null and company_id is not null and ${ours("deals.id")} group by company_id),
      paying as (select distinct company_id from subscriptions where company_id is not null and status in ('active', 'late', 'paused') and ${ours("subscriptions.id")})
      select c.id, c.name, c.domain, c.employees, c.segment, max(coalesce(s.won, 0), p.company_id is not null) as won, coalesce(s.open, 0) as open
      from companies c left join state s on s.company_id = c.id left join paying p on p.company_id = c.id
      where ${ours("c.id")} and (s.won or s.open or p.company_id is not null or c.domain in (select value from json_each(${JSON.stringify(hosts)})) or lower(c.name) in (select value from json_each(${JSON.stringify(names)}))
        or c.id in (select company_id from people where email_hash in (select value from json_each(${wanted}))))`),
    db.all<{ email: string; name: string }>(sql`select u.email, w.name from user u join workspace w`),
    db.all<{ type: string; key: string; statement: string; valueJson: string | null }>(sql`select type, key, statement, value_json as valueJson from facts where type in ('competitor', 'ideal_customer') and status = 'approved' and ${ours("facts.id")}`),
    db.all<{ url: string; kind: string }>(sql`select url, kind from watched_pages where kind in ('own', 'competitor') and ${ours("watched_pages.id")} limit 1000`),
    db.get<{ people: number; late: number; told: number }>(sql`select exists (select 1 from people where ${ours("people.id")}) as people,
      exists (select 1 from people where opted_out_at is not null and ${ours("people.id")}) or exists (select 1 from opt_outs) as told,
      coalesce((select max(s.last_ok_at) < ${now.getTime() - LATE_AFTER_HOURS * 60 * 60_000} from sources s where s.route not in ('sample', 'csv') and exists (select 1 from people p where p.source_id = s.id)), 0) as late`),
  ]);
  const parsed = facts.map((fact) => ({ ...fact, valueJson: fact.valueJson === null ? null : (JSON.parse(fact.valueJson) as Json) }));
  const hostsOf = (kind: string) => watched.filter((page) => page.kind === kind).flatMap(({ url }) => hostOf(url) ?? []);
  const rivalNames = parsed.filter(({ type }) => type === "competitor").flatMap(({ valueJson }) => { const name = (valueJson as { name?: unknown } | null)?.name; return typeof name === "string" && bare(name).length >= 3 ? [bare(name)] : []; });
  const ideal = parsed.filter(({ type }) => type === "ideal_customer");
  const gaps: Gap[] = [];
  if (!crm?.people) gaps.push("no_crm");
  else if (crm.late) gaps.push("crm_late");
  if (!crm?.told) gaps.push("no_opt_outs");
  if (rivalNames.length === 0 && !watched.some(({ kind }) => kind === "competitor")) gaps.push("no_competitors");
  if (ideal.length === 0) gaps.push("no_ideal");
  return {
    people: new Map(people.map((one) => [one.hash, one])), optOuts: new Set(optOuts.map(({ hash }) => hash)), companies,
    own: new Set([...ownDomainsOf(staff.map(({ email }) => email)), ...hostsOf("own")]), ownNames: new Set(staff.slice(0, 1).map(({ name }) => bare(name)).filter((name) => name.length >= 3)),
    rivals: { names: new Set(rivalNames), hosts: new Set(hostsOf("competitor")) }, ideal, gaps,
  };
}

/** Looks at every row again. So a list that was checked before loses someone who opted out since. */
export async function checkRows({ env, db, sample: isSample, now }: { env: Pick<Env, "DB" | "ENCRYPTION_SECRET">; db: Db; /** Does it belong to a campaign of the sample? */ sample: boolean; now: Date }, people: People): Promise<{ rows: Checked[]; counts: Counts }> {
  const secret = env.ENCRYPTION_SECRET;
  const read = people.rows.filter((row) => !row.total).map((row) => ({ n: row.n, fault: row.fault, cells: row.cells, who: whoIn(people, row.cells) }));
  const get = (cells: readonly string[], name: string) => (people.at[name] === undefined ? "" : cells[people.at[name]] ?? "");
  const emails = [...new Set(read.flatMap(({ who }) => (isEmail(who.email) ? [who.email] : [])))];
  const [hashed, prints, sample] = await Promise.all([Promise.all(emails.map((email) => emailFingerprint(secret, email))), Promise.all(emails.map((email) => emailPrint(secret, email))), isSample || onlySample(db)]);
  const hashOf = new Map(emails.map((email, i) => [email, hashed[i]!])), printOf = new Map(emails.map((email, i) => [email, prints[i]!]));
  const hostsIn = (cells: readonly string[], email: string): string[] => {
    const host = hostOf(get(cells, "website")), domain = isEmail(email) ? domainOf(email) : null;
    return [...new Set([...(host ? [host] : []), ...(domain && !FREE_MAIL.has(domain) ? [domain] : [])])];
  };
  const hosts = [...new Set(read.flatMap(({ cells, who }) => hostsIn(cells, who.email)))];
  const [forgotten, known] = await Promise.all([onTheList(env.DB, prints), readKnown(db, sample, hashed, hosts, [...new Set(read.map(({ who }) => who.company.toLowerCase()).filter(Boolean))], now)]);

  // If two records look the same, the one with a deal says more.
  const sorted = known.companies.toSorted((a, b) => b.won * 2 + b.open - (a.won * 2 + a.open));
  const byId = new Map(sorted.map((one) => [one.id, one])), byHost = new Map<string, Company>(), byName = new Map<string, Company>();
  for (const one of sorted) {
    const host = hostOf(one.domain ?? "");
    if (host && !FREE_MAIL.has(host) && !byHost.has(host)) byHost.set(host, one);
    const name = bare(one.name);
    if (name && !byName.has(name)) byName.set(name, one);
  }

  const seen = new Map<string, number>();
  let notKnown = 0;
  const rows = read.map(({ n, fault, cells, who }): Checked => {
    const take = (out: WhyOut, say: string, kept = cells): Checked => ({ n, cells: kept, out, say });
    if (fault === "forgotten") return take("forgotten", FORGOTTEN, []);
    if (fault) return take("unreadable", FAULTS[fault], []);
    const good = isEmail(who.email), hash = hashOf.get(who.email);
    if (good && forgotten.has(printOf.get(who.email)!)) return take("forgotten", FORGOTTEN, []);
    const person = hash === undefined ? undefined : known.people.get(hash);
    if (hash !== undefined && (known.optOuts.has(hash) || person?.optedOut)) return take("opted_out", "Opted out of emails.");
    const at = hostsIn(cells, who.email), name = bare(who.company);
    if (person?.internal || at.some((host) => known.own.has(host)) || known.ownNames.has(name)) return take("own_staff", "Works at your own company.");
    const companies = [person?.companyId ? byId.get(person.companyId) : undefined, ...at.map((host) => byHost.get(host)), name ? byName.get(name) : undefined].filter((one) => one !== undefined);
    const customer = companies.find((one) => one.won), deal = companies.find((one) => one.open);
    if (customer) return take("customer", `${customer.name} is a customer.`);
    if (deal) return take("open_deal", `${deal.name} has an open deal.`);
    if (known.rivals.names.has(name) || at.some((host) => known.rivals.hosts.has(host) || known.rivals.names.has(bare(nameInAddress(new URL(`https://${host}`)) ?? "")))) return take("competitor", "Works at a competitor.");
    const key = good ? who.email : who.first || who.last ? `${who.first} ${who.last}|${name}`.toLowerCase() : null;
    const first = key === null ? undefined : seen.get(key);
    if (first !== undefined) return take("duplicate", `The same person as in row ${first}.`);
    if (key !== null) seen.set(key, n);

    const marks: Mark[] = [], says: string[] = [];
    if (!who.email) { marks.push("no_email"); says.push("The email is missing."); } else if (!good) { marks.push("broken_email"); says.push("The email can't be right."); }
    if (known.ideal.length > 0) {
      const size = Number(get(cells, "employees").replaceAll(",", "")), own = companies[0];
      const company = { employees: own?.employees ?? (get(cells, "employees") && Number.isFinite(size) ? size : null), segment: own?.segment ?? (get(cells, "segment") || null) };
      const fits = fitOf(company, known.ideal), no = fits.find((one) => one.answer === "no");
      if (no) { marks.push("no_fit"); says.push(`Doesn't fit this: ${no.statement}`); } else if (!fits.some((one) => one.answer === "yes")) notKnown++;
    }
    return { n, cells, ...(marks.length > 0 && { marks, say: says.join(" ") }) };
  });
  return { rows, counts: countRows({ rows, at: people.at }, [...known.gaps, ...(notKnown > 0 ? ["fit_unknown" as const] : [])]) };
}
/** From the rows themselves, so that it still fits after someone was taken out of them. */
export function countRows({ rows, at }: { rows: readonly Checked[]; at: People["at"] }, gaps: Gap[]): Counts {
  const counts: Counts = { rows: rows.length, left: 0, usable: 0, out: {}, marked: {}, gaps };
  for (const { cells, out, marks = [] } of rows) {
    if (out) { counts.out[out] = (counts.out[out] ?? 0) + 1; continue; }
    counts.left++;
    if (isEmail(whoIn({ at }, cells).email)) counts.usable++;
    for (const mark of marks) counts.marked[mark] = (counts.marked[mark] ?? 0) + 1;
  }
  return counts;
}
const FORGOTTEN = "Asked to be forgotten, so the row isn't shown.";
const FAULTS = { quotes: "A quotation mark in this row isn't closed.", extra: "This row has more cells than the file has columns.", second_table: "A second table starts here. Only the first one is read." } as const;

/** More than this share of the rows has to go: then it is the wrong list, and not a list with a few mistakes. */
const WRONG_LIST = 0.5;
/** Duplicates say nothing about whom the list holds. */
export function verdictOf({ rows, usable, out, marked, gaps }: Counts): { verdict: Verdict; reasons: ("nobody" | "wrong_list" | "emails" | "unreadable" | "no_fit" | "no_crm" | "ready")[] } {
  const gone = Object.entries(out).reduce((sum, [why, count]) => sum + (why === "duplicate" || why === "unreadable" ? 0 : count), 0);
  if (usable === 0) return { verdict: "stop", reasons: ["nobody"] };
  if (gone > (rows - (out.duplicate ?? 0)) * WRONG_LIST) return { verdict: "stop", reasons: ["wrong_list"] };
  const reasons = [...(gaps.includes("no_crm") ? ["no_crm" as const] : []), ...(marked.no_email || marked.broken_email ? ["emails" as const] : []), ...(out.unreadable ? ["unreadable" as const] : []), ...(marked.no_fit ? ["no_fit" as const] : [])];
  return reasons.length > 0 ? { verdict: "fix", reasons } : { verdict: "go", reasons: ["ready"] };
}
