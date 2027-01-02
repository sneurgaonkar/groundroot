// Who of a company is involved in its deals, what each of them does, and which
// roles are still missing. Only people who are already in the CRM.
import { and, eq, exists, inArray, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { readFacts } from "../brain/index.ts";
import { mayEdit, type Person } from "../brain/person.ts";
import { DEAL_ROLES, type DealRole, type involvedView } from "../core/api/accounts.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { dealPeople, deals, people } from "../db/schema.ts";
import { readDealPeople, readKnowledge } from "../metrics/index.ts";
import type { AccountContext } from "./account.ts";
import { personasOf, roleOf, type Persona } from "./roles.ts";

defineErrors({
  deal_person_gone: { status: 409, what: "This contact isn't with this company in your CRM any more.", next: "Reload the page and pick someone else." },
});

type Involved = z.output<typeof involvedView>;
const MOST = { deals: 10, people: 30, contacts: 100 };

export async function readInvolved({ db, role, now }: AccountContext, companyId: string): Promise<Involved> {
  const mayName = role !== "reader";
  const [rows, contacts, facts, knowledge] = await Promise.all([
    db.select({ id: deals.id, name: deals.name, isOpen: deals.isOpen }).from(deals).where(and(eq(deals.companyId, companyId), isNull(deals.deletedAt))).orderBy(sql`${deals.isOpen} desc, ${deals.createdOn} desc, ${deals.id}`).limit(MOST.deals),
    mayName ? db.select({ id: people.id, name: people.name, title: people.jobTitle, key: sql<string>`coalesce(${people.emailHash}, ${people.id})` }).from(people)
      .where(and(eq(people.companyId, companyId), eq(people.isInternal, false))).orderBy(sql`${people.name} is null, ${people.name}, length(${people.externalId}), ${people.externalId}`).limit(MOST.contacts) : [],
    readFacts(db, { types: ["persona"] }),
    readKnowledge({ db, now }, ["email", "call"]),
  ]);
  const shown = rows.filter((deal, i) => deal.isOpen || i === 0);
  const found = await readDealPeople({ db, now }, shown.map(({ id }) => id));
  const personas = personasOf(facts), canTell = knowledge.state === "ok";
  return {
    deals: shown.map((deal) => {
      const all = found.filter((one) => one.deal === deal.id).map((one) => ({ ...one, known: roleOf(one, personas) }));
      const having = (wanted: DealRole | null) => all.filter((one) => one.known.role === wanted);
      return {
        ...deal, count: all.length, roles: [...DEAL_ROLES, null].map((one) => ({ role: one, count: having(one).length })).filter(({ count }) => count > 0),
        people: mayName ? all.slice(0, MOST.people).map(({ id, name, jobTitle, crmRole, talked, known }) => ({ id, name, title: jobTitle, crmRole, ...known, talked: canTell || talked ? talked : null })) : null,
        missing: wantedBy(personas).flatMap(({ role: wanted, persona }) => {
          const theirs = having(wanted);
          const why = theirs.length === 0 ? "nobody" as const : canTell && !theirs.some((one) => one.talked) ? "silent" as const : null;
          return why ? [{ role: wanted, why, persona }] : [];
        }),
      };
    }),
    contacts: mayName ? contacts.filter((one, i) => contacts.findIndex((other) => other.key === one.key) === i).map(({ key: _key, ...one }) => one) : null,
    personas: personas.length > 0,
  };
}
/** Each role that some persona has, with the first that has it. */
const wantedBy = (personas: readonly Persona[]) => DEAL_ROLES.flatMap((role) => { const one = personas.find(({ roles }) => roles.includes(role)); return one ? [{ role, persona: { key: one.key, statement: one.statement } }] : []; });

/** Says what someone does in a deal, for all of their records. Doing it again changes nothing. null takes back what was said here. */
export async function setDealRole(db: Db, by: Person, dealId: string, personId: string, role: DealRole | null, now: Date): Promise<void> {
  const [deal] = await db.select({ id: deals.id }).from(deals).where(and(eq(deals.id, dealId), isNull(deals.deletedAt)));
  if (!deal) throw new AppError("not_found");
  // A contact of the deal's company, or one that the CRM itself links to the deal.
  const fits = exists(db.select({ id: people.id }).from(people).where(and(eq(people.id, personId), eq(people.isInternal, false),
    sql`(${people.companyId} = (select d.company_id from deals d where d.id = ${dealId}) or exists (select 1 from deal_people x where x.deal_id = ${dealId} and x.person_id = ${personId}) or exists (select 1 from activities a where a.deal_id = ${dealId} and a.person_id = ${personId}))`)));
  const same = db.select({ id: people.id }).from(people).where(sql`${people.id} = ${personId} or ${people.emailHash} = (select p.email_hash from people p where p.id = ${personId})`);
  const theirs = and(eq(dealPeople.dealId, dealId), inArray(dealPeople.personId, same));
  const [before] = await db.select({ role: dealPeople.role }).from(dealPeople).where(and(theirs, sql`${dealPeople.role} is not null`)).orderBy(sql`${dealPeople.updatedAt} desc`).limit(1);
  if ((before?.role ?? null) === role) return;
  await changeIf(db, { no_access: mayEdit(db, by), deal_person_gone: fits }, [
    db.update(dealPeople).set({ role: null, setBy: null, updatedAt: now }).where(theirs),
    ...(role ? [db.insert(dealPeople).values({ id: newId(), createdAt: now, updatedAt: now, dealId, personId, inCrm: false, role, setBy: by.id }).onConflictDoUpdate({ target: [dealPeople.dealId, dealPeople.personId], set: { role, setBy: by.id, updatedAt: now } })]
      // What only stood here for the role goes with it.
      : [db.delete(dealPeople).where(and(theirs, eq(dealPeople.inCrm, false)))]),
    auditInsert(db, { actorId: by.id, action: "deal.role", targetKind: "deal", targetId: dealId, result: "ok", ipHash: by.ipHash }),
  ]);
}
