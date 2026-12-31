// Turns signups into rows that lead to nobody: one-way fingerprints of the
// tool's own ID and of the email, the company if we know it, and why someone
// doesn't count. The email itself is used here and then gone.
import { matchCompanies } from "../connectors/company-match.ts";
import type { SignupRecord } from "../connectors/types.ts";
import { emailFingerprint, fingerprint } from "../core/crypto.ts";
import { newId } from "../core/ids.ts";
import { jsonChunks, markSeen, saveRows } from "../db/bulk.ts";
import { SAMPLE_PREFIX, signups } from "../db/schema.ts";
import { addPrints, emailPrint, recordPrint } from "../your-data/forgotten.ts";
import { leftOutBy } from "./rules.ts";
import { readRules } from "./shape.ts";

type Keys = Pick<Env, "DB" | "ENCRYPTION_SECRET">;
type Context = { env: Keys; sourceId: string; /** The source's kind. */ tool: string; now: Date; ownDomains: ReadonlySet<string> };

/** The email's fingerprint stands at the end, so that its person can be forgotten. */
const idWith = (person: string, email: string | null) => `${person}|${email ?? ""}`;

/** The statements that save a page. Whoever asked to be forgotten is taken out at the end of the same batch. */
export async function saveSignups({ env, sourceId, tool, now, ownDomains }: Context, records: readonly SignupRecord[]): Promise<D1PreparedStatement[]> {
  const { DB, ENCRYPTION_SECRET: secret } = env;
  const all = [...new Map(records.map((one) => [one.externalId, one])).values()];
  const rules = readRules(JSON.parse((await DB.prepare("SELECT signup_rules_json AS rules FROM workspace").first<string>("rules")) ?? "null"));
  const hashes = await Promise.all(all.map(({ email }) => email && emailFingerprint(secret, email)));
  const [leads, companies] = await Promise.all([leadsOf(DB, hashes.filter((hash) => hash !== null)), matchCompanies(DB, all.map(({ email }) => (email ? [email] : [])), ownDomains)]);
  const prints: [string, string][] = [], people: string[] = [];
  const rows = await Promise.all(all.map(async ({ externalId, email, signedUpAt, lastSeenAt, steps }, i) => {
    const person = await fingerprint(secret, "signup", JSON.stringify([tool, externalId])), id = idWith(person, hashes[i]!), lead = leads.get(hashes[i] ?? "");
    people.push(person);
    prints.push([id, await recordPrint(secret, tool, "signups", person)], ...(email ? [[id, await emailPrint(secret, email)] as [string, string]] : []));
    const matched = companies[i];
    return {
      id: newId(), sourceId, externalId: id, updatedAt: now, signedUpAt: new Date(signedUpAt), lastSeenAt: lastSeenAt && new Date(lastSeenAt), leadId: lead?.id ?? null,
      companyId: lead?.companyId ?? (matched?.startsWith(SAMPLE_PREFIX) ? null : matched) ?? null,
      stepsJson: Object.fromEntries(Object.entries(steps).map(([step, at]) => [step, Date.parse(at)])), leftOut: await leftOutBy(rules, email, { secret, ownDomains }),
    };
  }));
  const ids = JSON.stringify(rows.map((row) => row.externalId));
  return [
    ...markSeen(DB, signups, sourceId, rows.map((row) => row.externalId), now), ...saveRows(DB, signups, rows),
    // The same person with the email they had before.
    ...[...jsonChunks(people)].map((chunk) => DB.prepare(`DELETE FROM signups WHERE id IN (SELECT s.id FROM json_each(?1) j JOIN signups s ON s.source_id = ?2 AND s.external_id >= j.value || '|' AND s.external_id < j.value || '}')
      AND external_id NOT IN (SELECT value FROM json_each(?3))`).bind(chunk, sourceId, ids)),
    ...[...jsonChunks(prints)].map((chunk) => DB.prepare("DELETE FROM signups WHERE source_id = ?2 AND external_id IN (SELECT j.value ->> 0 FROM json_each(?1) j JOIN forgotten f ON f.fingerprint = j.value ->> 1)").bind(chunk, sourceId)),
  ];
}

/** By the fingerprint of their email, and never one of the sample company. */
async function leadsOf(db: D1Database, hashes: readonly string[]): Promise<Map<string, { id: string; companyId: string | null }>> {
  const found = new Map<string, { id: string; companyId: string | null }>();
  for (const chunk of jsonChunks(hashes)) {
    const { results } = await db.prepare(`SELECT p.email_hash AS hash, l.id, l.company_id AS companyId FROM json_each(?1) j JOIN people p ON p.email_hash = j.value JOIN sources s ON s.id = p.source_id AND s.route <> 'sample'
      JOIN leads l ON l.source_id = p.source_id AND l.external_id = p.external_id ORDER BY l.created_on DESC, l.id`).bind(chunk).all<{ hash: string; id: string; companyId: string | null }>();
    for (const { hash, ...one } of results) found.set(hash, one); // their first one wins
  }
  return found;
}

/** Everything about someone's signup, by their emails. They are still in the tool, so the list keeps them from coming back. */
export async function signupsOf({ DB, ENCRYPTION_SECRET: secret }: Keys, emails: readonly string[]): Promise<{ ids: string[]; forget: D1PreparedStatement[] }> {
  const hashes = await Promise.all(emails.map((email) => emailFingerprint(secret, email)));
  const { results } = await DB.prepare("SELECT g.id, g.external_id AS externalId, s.kind FROM signups g JOIN sources s ON s.id = g.source_id WHERE substr(g.external_id, instr(g.external_id, '|') + 1) IN (SELECT value FROM json_each(?1))")
    .bind(JSON.stringify(hashes)).all<{ id: string; externalId: string; kind: string }>();
  const ids = results.map(({ id }) => id);
  return {
    ids,
    forget: [
      ...addPrints(DB, await Promise.all(results.map(({ externalId, kind }) => recordPrint(secret, kind, "signups", externalId.slice(0, externalId.indexOf("|")))))),
      ...[...jsonChunks(ids)].map((chunk) => DB.prepare("DELETE FROM signups WHERE id IN (SELECT value FROM json_each(?1))").bind(chunk)),
    ],
  };
}
