// Finds what is worth cleaning up, by rules that fit in one sentence each. It
// reads our own copy of the records and writes only proposals. A proposal's id
// is made from the record and how it is now, so the same one is never made
// twice, and one that someone left out stays away until the record changes.
import { sql } from "drizzle-orm";
import { rememberAccount } from "../connectors/index.ts";
import { TryAgain } from "../connectors/types.ts";
import { decryptText } from "../core/crypto.ts";
import { formatDay, localDay } from "../core/dates.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { jsonChunks } from "../db/bulk.ts";
import { SAMPLE_PREFIX, sources, type proposals } from "../db/schema.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { FREE_MAIL } from "../core/domains.ts";
import type { ProposalKind } from "./kinds.ts";

export const STALE_DAYS = 60;
const DAY = 24 * 60 * 60_000;
/** Of each kind. Nobody goes through more in one sitting, and the next search finds the rest. */
const MOST = 1000;
/** Nearly everyone goes from one stage to the other, and hardly anyone back. */
const USUAL_MOVES = 10;
/** Contacts whose email address has to be opened, which takes a moment each. */
const MOST_EMAILS = 2000;

type Context = { env: Env; db: Db; workspace: Workspace; now: Date };
type Found = Pick<typeof proposals.$inferInsert, "field" | "oldValue" | "newValue" | "why"> & {
  kind: ProposalKind; connectionId: string; tool: string; recordKind: "contact" | "company" | "deal"; externalId: string;
  /** Our own IDs of the records it is about, with a space in between. When one is deleted for good, the proposal goes too. */
  recordRef: string;
  /** Whatever makes it a different question when it changes. */
  state: (string | number | null)[];
  /** The same from before we knew stages by ID. What someone left out then stays away. */
  oldState?: Found["state"];
};

// What a disconnected tool brought is old, and nobody can act on it there.
const LIVE = sql`(select id, kind from sources where status <> 'disconnected')`;

/** Looks at everything again. Returns how many proposals are new. */
export async function findProposals(context: Context): Promise<number> {
  const { env, db } = context;
  for (const source of await db.select().from(sources)) {
    try {
      await rememberAccount(context, source);
    } catch (error) {
      // Only the links to HubSpot need it. Without it, the page works and leaves them out until next time.
      await recordError(db, error instanceof TryAgain ? error.code : codeOf(error), "job:cleanup_links", source.id);
    }
  }
  const found = [...(await quietDeals(context)), ...(await dealsMovedBack(context)), ...(await sameContacts(db)), ...(await sameCompanies(db)), ...(await missingDomains(context))];
  const known = await knownIds(env, await Promise.all(found.flatMap((one) => (one.oldState ? [idOf(one, one.oldState)] : []))));
  const rows = await Promise.all(found.map(async ({ state, oldState, tool, ...one }) => [await idOf(one, oldState && known.has(await idOf(one, oldState)) ? oldState : state), tool, one.recordRef, one.field, one.oldValue ?? null, one.newValue ?? null, one.why, one.kind, one.connectionId, one.recordKind, one.externalId]));
  let added = 0;
  for (const chunk of jsonChunks(rows)) {
    const { meta } = await env.DB.prepare(`INSERT INTO proposals (id, target_tool, record_ref, field, old_value, new_value, why, kind, connection_id, record_kind, external_id, status)
      SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4, value ->> 5, value ->> 6, value ->> 7, value ->> 8, value ->> 9, value ->> 10, 'open' FROM json_each(?1) WHERE true
      ON CONFLICT (id) DO NOTHING`).bind(chunk).run();
    added += meta.changes;
  }
  // Nobody decided on these yet, and they aren't true any more.
  await env.DB.prepare("DELETE FROM proposals WHERE status = 'open' AND id NOT IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(rows.map(([id]) => id))).run();
  return added;
}

async function knownIds({ DB }: Env, ids: readonly string[]): Promise<Set<string>> {
  const found = await Promise.all([...jsonChunks(ids)].map((chunk) => DB.prepare("SELECT id FROM proposals WHERE id IN (SELECT value FROM json_each(?1))").bind(chunk).all<{ id: string }>()));
  return new Set(found.flatMap(({ results }) => results.map(({ id }) => id)));
}

async function idOf({ connectionId, kind, recordRef }: Omit<Found, "state" | "oldState" | "tool">, state: Found["state"]): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([connectionId, kind, recordRef, ...state])));
  const hash = [...new Uint8Array(digest)].slice(0, 16).map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return recordRef.startsWith(SAMPLE_PREFIX) ? SAMPLE_PREFIX + hash : hash;
}

type Deal = { id: string; source: string; tool: string; external: string; stage: string; stage_id: string | null; amount: number | null; close_date: string | null; last: number };
/** By the stage's ID, so a new name for a stage doesn't ask everything again. */
const statesOf = (deal: Deal, state: (stage: string) => Found["state"]): Pick<Found, "state" | "oldState"> => (deal.stage_id === null ? { state: state(deal.stage) } : { state: state(deal.stage_id), oldState: state(deal.stage) });

/** Open deals that nobody touched for 60 days, that should have closed already, or that have no close date. One deal, one proposal. */
async function quietDeals({ db, workspace: { timeZone }, now }: Context): Promise<Found[]> {
  const today = localDay(now, timeZone);
  const before = now.getTime() - STALE_DAYS * DAY;
  const last = sql`coalesce((select max(e.happened_at) from deal_events e where e.deal_id = d.id), d.created_on)`;
  const list = await db.all<Deal>(sql`select * from (select d.id, d.source_id as source, s.kind as tool, d.external_id as external, d.stage, d.stage_id, d.amount, d.close_date, ${last} as last
    from deals d join ${LIVE} s on s.id = d.source_id where d.is_open and d.deleted_at is null)
    where last <= ${before} or close_date is null or close_date < ${today} order by last <= ${before} desc, coalesce(amount, 0) desc, id limit ${2 * MOST}`);
  return list.map((deal) => {
    const late = deal.close_date !== null && deal.close_date < today ? formatDay(deal.close_date) : null;
    const stale = deal.last <= before;
    const why = stale
      ? `Nothing on this open deal has changed since ${formatDay(localDay(new Date(deal.last), timeZone))}.${late ? ` It was due to close on ${late}.` : ""}`
      : late ? `This deal is still open, but it was due to close on ${late}.` : "This open deal has no close date, so nobody can plan with it.";
    return {
      kind: stale ? "stale_deal" : late ? "late_close_date" : "no_close_date", connectionId: deal.source, tool: deal.tool, recordKind: "deal", externalId: deal.external, recordRef: deal.id,
      field: "closedate", oldValue: deal.close_date, why, ...statesOf(deal, (stage) => [deal.close_date, stage, deal.amount, deal.last]),
    };
  });
}

/** Open deals whose last move went against the way that nearly every other deal goes. The deals say which way that is, because a CRM's own order of stages is often not kept. A move to another pipeline is no way back. */
async function dealsMovedBack({ db, workspace: { timeZone } }: Context): Promise<Found[]> {
  const list = await db.all<Deal & { before: string }>(sql`with moves as (
      select e.source_id as source, e.deal_id as deal, e.old_value as a, e.new_value as b, e.happened_at as at, row_number() over (partition by e.deal_id order by e.happened_at desc, e.id desc) as nth,
        exists (select 1 from stages x where x.pipeline_id = o.pipeline_id) and not exists (select 1 from stages x where x.pipeline_id = o.pipeline_id and x.name = e.old_value) as crossed
      from deal_events e join deals o on o.id = e.deal_id where e.field = 'stage' and e.old_value is not null and e.new_value is not null and e.old_value <> e.new_value),
    ways as materialized (select source, a, b, count(distinct deal) as n from moves where not crossed group by source, a, b)
    select d.id, d.source_id as source, s.kind as tool, d.external_id as external, d.stage, d.stage_id, d.amount, d.close_date, m.at as last, m.a as before
    from moves m join deals d on d.id = m.deal join ${LIVE} s on s.id = d.source_id
    join ways back on back.source = m.source and back.a = m.a and back.b = m.b join ways usual on usual.source = m.source and usual.a = m.b and usual.b = m.a
    where m.nth = 1 and not m.crossed and d.stage = m.b and d.is_open and d.deleted_at is null and usual.n >= ${USUAL_MOVES} and back.n * 10 <= usual.n
    order by m.at desc, d.id limit ${MOST}`);
  return list.map((deal) => ({
    kind: "stage_back", connectionId: deal.source, tool: deal.tool, recordKind: "deal", externalId: deal.external, recordRef: deal.id, field: "stage", oldValue: deal.stage,
    why: `On ${formatDay(localDay(new Date(deal.last), timeZone))} it went from "${deal.before}" back to "${deal.stage}". Nearly every other deal goes the other way.`, ...statesOf(deal, (stage) => [stage, deal.last]),
  }));
}

type Pair = { id: string; first: string; source: string; tool: string; external: string; by: "email" | "name" };
/** The oldest record of each group comes first. The tools give out rising numbers. */
const AGE = sql`length(external_id), external_id, id`;
const WHY = { email: "Both contacts have the same email address.", name: "Both contacts have the same full name and belong to the same company." } as const;

async function sameContacts(db: Db): Promise<Found[]> {
  const pairs = (by: Pair["by"], group: ReturnType<typeof sql>, where: ReturnType<typeof sql>) => db.all<Pair>(sql`select x.*, s.kind as tool, ${by} as by from (
      select id, source_id as source, external_id as external, first_value(id) over (partition by source_id, ${group} order by ${AGE}) as first from people where not is_internal and ${where}) x
    join ${LIVE} s on s.id = x.source where x.first <> x.id order by x.id limit ${MOST}`);
  const byEmail = await pairs("email", sql`email_hash`, sql`email_hash is not null`);
  // A first name alone says nothing, so it takes at least two words.
  const byName = await pairs("name", sql`company_id, lower(trim(name))`, sql`company_id is not null and trim(name) like '% %'`);
  const known = new Set(byEmail.map(({ id }) => id));
  return [...byEmail, ...byName.filter(({ id }) => !known.has(id))].map((pair) => ({
    kind: "duplicate_contact", connectionId: pair.source, tool: pair.tool, recordKind: "contact", externalId: pair.external, recordRef: `${pair.id} ${pair.first}`, field: "record", why: WHY[pair.by], state: [pair.by],
  }));
}

async function sameCompanies(db: Db): Promise<Found[]> {
  const domain = sql`replace(lower(trim(domain)), 'www.', '')`;
  const pairs = await db.all<Pair>(sql`select x.*, s.kind as tool from (
      select id, source_id as source, external_id as external, first_value(id) over (partition by source_id, ${domain} order by ${AGE}) as first from companies
      where domain like '%.%' and ${domain} not in (select value from json_each(${JSON.stringify([...FREE_MAIL])}))) x
    join ${LIVE} s on s.id = x.source where x.first <> x.id order by x.id limit ${MOST}`);
  return pairs.map((pair) => ({
    kind: "duplicate_company", connectionId: pair.source, tool: pair.tool, recordKind: "company", externalId: pair.external, recordRef: `${pair.id} ${pair.first}`, field: "record", why: "Both companies have the same website.", state: [],
  }));
}

/** Companies without a website, where all contacts, and at least two, write from the same domain, and no other company has it. */
async function missingDomains({ env, db }: Context): Promise<Found[]> {
  const list = await db.all<{ company: string; source: string; tool: string; external: string; person: string; sealed: string }>(sql`select c.id as company, c.source_id as source, s.kind as tool, c.external_id as external, p.id as person, p.email_encrypted as sealed
    from companies c join ${LIVE} s on s.id = c.source_id join people p on p.company_id = c.id
    where coalesce(trim(c.domain), '') = '' and p.email_encrypted is not null and not p.is_internal order by c.id, p.id limit ${MOST_EMAILS}`);
  const seen = new Map<string, { row: (typeof list)[number]; people: number; domains: Set<string> }>();
  for (const row of list) {
    const email = await decryptText(env.ENCRYPTION_SECRET, `person:${row.person}`, row.sealed);
    const one = seen.get(row.company) ?? { row, people: 0, domains: new Set<string>() };
    one.people++;
    one.domains.add(email.slice(email.lastIndexOf("@") + 1).trim().toLowerCase());
    seen.set(row.company, one);
  }
  // The list may end in the middle of a company, and then we don't know all of its contacts.
  if (list.length === MOST_EMAILS) seen.delete(list.at(-1)!.company);
  const sure = [...seen.values()].filter(({ people, domains }) => people >= 2 && domains.size === 1).map(({ row, domains }) => ({ row, domain: [...domains][0]! }))
    .filter(({ domain }) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) && !FREE_MAIL.has(domain));
  const taken = new Set((await db.all<{ domain: string }>(sql`select replace(lower(trim(domain)), 'www.', '') as domain from companies where domain is not null`)).map(({ domain }) => domain));
  const count = new Map<string, number>();
  for (const { domain } of sure) count.set(domain, (count.get(domain) ?? 0) + 1);
  return sure.filter(({ domain }) => !taken.has(domain) && count.get(domain) === 1).map(({ row, domain }) => ({
    kind: "no_domain", connectionId: row.source, tool: row.tool, recordKind: "company", externalId: row.external, recordRef: row.company, field: "domain", newValue: domain, why: "This company has no website, and all of its contacts write from the same domain.", state: [domain],
  }));
}
