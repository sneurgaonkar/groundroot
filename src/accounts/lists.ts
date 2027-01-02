// Lists of companies to win: who is on one, who looks after it, and companies
// like the ones you already won. Only companies that are in the CRM can be on
// a list, and nothing changes there.
import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { readFacts } from "../brain/index.ts";
import { mayEdit, type Person } from "../brain/person.ts";
import { listFilter, MOST_ACCOUNT_LISTS, MOST_ON_LIST, type ListFilter } from "../core/api/account-lists.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, personExists } from "../core/auth/guard.ts";
import type { Returns } from "../core/contract.ts";
import { localDay } from "../core/dates.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Role } from "../core/http.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { accountListCompanies, accountLists, owners, SAMPLE_PREFIX, user } from "../db/schema.ts";
import { CONTACT_KINDS, formatValue, LEAST_ALIKE, onlySample, readAccountList, readKnowledge, readSimilar, type Knowledge, type Trait } from "../metrics/index.ts";
import { dealIsThere } from "../metrics/left-out.ts";
import { newsOfList } from "../news/show.ts";
import { fitOf } from "./fit.ts";

defineErrors({
  account_lists_full: { status: 409, what: `You already have ${MOST_ACCOUNT_LISTS} lists, which is the most we keep.`, next: "Delete one you don't need, then make this one again." },
  account_list_full: { status: 409, what: `A list holds ${MOST_ON_LIST} companies at most, and this would be more.`, next: "Add fewer, or make a second list." },
  account_list_owner_gone: { status: 409, what: "The person you picked has no account here any more.", next: "Reload the page and pick someone else." },
  account_list_company_gone: { status: 409, what: "One of these companies isn't in your CRM any more.", next: "Reload the page and add the others." },
});

export type ListContext = { db: Db; workspace: Workspace; now: Date; role: Role };
/** One list also says whether the AI is there to look for news. */
type OneList = ListContext & { env: Env };
const list = new Intl.ListFormat("en-US");
const count = (value: number) => formatValue(value, "count", null);
/** Real companies and the sample's never stand on one list. */
const isOf = (column: string, sample: boolean): SQL => sql.raw(`${column} ${sample ? "" : "not "}glob '${SAMPLE_PREFIX}*'`);
const isMine = (id: string, sample: boolean) => id.startsWith(SAMPLE_PREFIX) === sample;

export async function showLists({ db, role }: ListContext): Promise<Returns<"accountLists">> {
  const sample = await onlySample(db);
  const [[lists, people, crm], known] = await Promise.all([
    db.batch([
      db.select({ id: accountLists.id, name: accountLists.name, ownerId: accountLists.ownerId, companies: sql<number>`(select count(*) from account_list_companies m where m.list_id = account_lists.id)` }).from(accountLists).where(isOf("account_lists.id", sample)).orderBy(sql`lower(${accountLists.name})`, asc(accountLists.id)),
      db.select({ id: user.id, name: user.name }).from(user).orderBy(sql`lower(${user.name})`, asc(user.id)),
      db.select({ id: owners.id, name: owners.name }).from(owners).where(and(isOf("owners.id", sample), eq(owners.isActive, true))).orderBy(sql`lower(${owners.name})`, asc(owners.id)),
    ]),
    db.all<{ kind: "region" | "segment"; value: string }>(sql`select distinct 'region' as kind, region as value from companies where region is not null and ${isOf("id", sample)} union select distinct 'segment', segment from companies where segment is not null and ${isOf("id", sample)} order by 1, 2 limit 400`),
  ]);
  return {
    lists: lists.map(({ ownerId, ...one }) => ({ ...one, owner: people.find(({ id }) => id === ownerId) ?? null })), canEdit: role !== "reader", people,
    owners: crm.map(({ id, name }) => ({ id, name: name ?? "Someone without a name" })),
    segments: known.filter(({ kind }) => kind === "segment").map(({ value }) => value), regions: known.filter(({ kind }) => kind === "region").map(({ value }) => value),
  };
}

const KINDS = { email: "emails", call: "calls", meeting: "meetings" } as const;
/** What "Last contact" can't know, and who can change that. */
function contactNote({ state, missing, late }: Knowledge): string[] {
  const kinds = list.format(missing.map((kind) => KINDS[kind]));
  if (state === "off") return [`Last contact leaves out ${kinds} from your CRM, because they aren't copied. An owner can turn them on under Connections, in the settings of your CRM.`];
  if (state === "none") return ["Your CRM doesn't tell us about all emails, calls and meetings. Last contact goes by what we have: your calendar, your calls and what the CRM does say."];
  if (state === "reading") return ["The emails, calls and meetings of your CRM are still being copied. Until that is done, last contact can be too early."];
  return late ? ["Your CRM hasn't been read for over a day, so a newer contact may be missing. An owner can see why under Connections."] : [];
}

export async function showList({ env, db, workspace, now, role }: OneList, id: string): Promise<Returns<"accountList">> {
  const [[row], numbers, facts, knowledge, news] = await Promise.all([
    db.select({ list: accountLists, owner: user.name, crmOwner: owners.name }).from(accountLists).leftJoin(user, eq(user.id, accountLists.ownerId)).leftJoin(owners, eq(owners.id, sql`${accountLists.filterJson} ->> '$.ownerId'`)).where(eq(accountLists.id, id)),
    readAccountList({ db, workspace, now }, id), readFacts(db, { types: ["ideal_customer"] }), readKnowledge({ db, now }, CONTACT_KINDS), newsOfList({ env, db, now, role }, id),
  ]);
  if (!row) throw new AppError("not_found");
  const { list: { name, ownerId, filterJson, createdAt }, owner } = row;
  const madeFrom = filterJson === null ? null : listFilter.safeParse(filterJson).data ?? null;
  const money = (value: number) => formatValue(value, "money", workspace.currency);
  const { rows, totals, weeks, otherCurrency } = numbers;
  const silent = ([["industry", (one) => one.segment === null], ["size", (one) => one.employees === null]] as [string, (one: (typeof rows)[number]) => boolean][]).flatMap(([what, isSilent]) => {
    const n = rows.filter(isSilent).length;
    return n > 0 ? [`${n === 1 ? "1 company has" : `${count(n)} companies have`} no ${what} in your CRM. Fill it in there, and it shows up here after the next sync.`] : [];
  });
  return {
    id, name, owner: ownerId === null || owner === null ? null : { id: ownerId, name: owner }, canEdit: role !== "reader", createdOn: localDay(createdAt, workspace.timeZone),
    filter: madeFrom && { segments: madeFrom.segments, regions: madeFrom.regions, minEmployees: madeFrom.minEmployees, maxEmployees: madeFrom.maxEmployees, withoutDeal: madeFrom.withoutDeal, owner: madeFrom.ownerId && (row.crmOwner ?? "someone who left your CRM") },
    rows: rows.map((one) => ({
      id: one.id, name: one.name, domain: one.domain, industry: one.segment, employees: one.employees === null ? null : count(one.employees), fit: verdict(fitOf(one, facts)),
      people: one.people, lastContact: one.lastContact, meetings: one.meetings, isCustomer: one.isCustomer,
      deal: one.openDeals === 0 ? null : { count: one.openDeals, value: one.openValue === null ? null : money(one.openValue) },
    })),
    totals: { companies: count(totals.companies), people: count(totals.people), inTouch: count(totals.inTouch), meetings: count(totals.meetings), openDeals: count(totals.openDeals), openValue: money(totals.openValue) },
    weeks: weeks.map((week) => ({ ...week, inTouch: count(week.inTouch), meetings: count(week.meetings), newDeals: count(week.newDeals) })),
    notes: rows.length === 0 ? [] : [
      ...contactNote(knowledge), ...silent,
      ...(facts.length === 0 ? ["No approved fact says who your ideal customer is, so there is nothing to compare these companies with. You can add one in Brain."] : []),
      ...(otherCurrency > 0 ? [`${otherCurrency === 1 ? "1 open deal is" : `${count(otherCurrency)} open deals are`} in another currency. They are counted, but their value isn't.`] : []),
    ],
    news,
  };
}

/** One answer for the row: a "no" decides, then a "yes". The company's own page has every fact. */
function verdict(all: ReturnType<typeof fitOf>): Returns<"accountList">["rows"][number]["fit"] {
  const one = (["no", "yes", "unknown"] as const).map((answer) => all.find((fact) => fact.answer === answer)).find(Boolean);
  return one ? { answer: one.answer, why: one.why } : null;
}

// --- Changes ---

const audit = (db: Db, by: Person, action: string, id: string) => auditInsert(db, { actorId: by.id, action, targetKind: "account_list", targetId: id, result: "ok", ipHash: by.ipHash });
const isThere = (id: string) => sql`exists (select 1 from account_lists where id = ${id})`;
const fits = (id: string, chosen: SQL) => sql`(select count(*) from (select company_id as id from account_list_companies where list_id = ${id} union select id from (${chosen}))) <= ${MOST_ON_LIST}`;
/** Puts companies on a list once, however often it runs. `chosen` is SQL that gives their IDs. */
const put = (db: Db, listId: string, chosen: SQL, by: Person, now: Date) => db.insert(accountListCompanies).select(sql`select ${listId} || '_' || id, ${now.getTime()}, ${now.getTime()}, ${listId}, id, ${by.id} from (${chosen}) where true`).onConflictDoNothing();

function matching({ segments, regions, minEmployees, maxEmployees, ownerId, withoutDeal }: ListFilter, sample: boolean): SQL {
  const oneOf = (column: string, words: readonly string[]) => (words.length === 0 ? [] : [sql`lower(trim(${sql.raw(column)})) in (select lower(value) from json_each(${JSON.stringify(words)}))`]);
  const asked = [
    isOf("c.id", sample), ...oneOf("c.segment", segments), ...oneOf("c.region", regions),
    ...(minEmployees === null ? [] : [sql`c.employees >= ${minEmployees}`]), ...(maxEmployees === null ? [] : [sql`c.employees <= ${maxEmployees}`]), ...(ownerId === null ? [] : [sql`c.owner_id = ${ownerId}`]),
    ...(withoutDeal ? [sql`not exists (select 1 from deals d where d.company_id = c.id and ${sql.raw(dealIsThere("d"))})`] : []),
  ];
  return sql`select c.id from companies c where ${sql.join(asked, sql` and `)}`;
}

/** Makes a list, or gives it another name or owner. The page makes the ID, so saving twice makes one. */
export async function saveList(db: Db, by: Person, asked: string, { name, ownerId, filter }: { name: string; ownerId: string | null; filter: ListFilter | null }, now: Date): Promise<Returns<"saveAccountList">> {
  const sample = await onlySample(db);
  // A list of made-up companies goes with them.
  const id = sample && !asked.startsWith(SAMPLE_PREFIX) ? `${SAMPLE_PREFIX}${asked}` : asked;
  const [old] = await db.select({ id: accountLists.id }).from(accountLists).where(eq(accountLists.id, id));
  const chosen = filter && !old ? matching(filter, sample) : null;
  await changeIf(db, {
    no_access: mayEdit(db, by),
    ...(ownerId !== null && { account_list_owner_gone: personExists(db, ownerId) }),
    account_lists_full: sql`(${isThere(id)} or (select count(*) from account_lists where ${isOf("id", sample)}) < ${MOST_ACCOUNT_LISTS})`,
    ...(chosen && { account_list_full: fits(id, chosen) }),
  }, [
    db.insert(accountLists).values({ id, createdAt: now, updatedAt: now, name, ownerId, filterJson: filter, createdBy: by.id }).onConflictDoUpdate({ target: accountLists.id, set: { name, ownerId, updatedAt: now } }),
    ...(chosen ? [put(db, id, chosen, by, now)] : []),
    audit(db, by, "account_list.save", id),
  ]);
  const [row] = await db.select({ n: sql<number>`count(*)` }).from(accountListCompanies).where(eq(accountListCompanies.listId, id));
  return { id, companies: row!.n };
}

export async function removeList(db: Db, by: Person, id: string): Promise<void> {
  const [old] = await db.select({ id: accountLists.id }).from(accountLists).where(eq(accountLists.id, id));
  if (!old) return;
  await changeIf(db, { no_access: mayEdit(db, by) }, [db.delete(accountLists).where(eq(accountLists.id, id)), audit(db, by, "account_list.remove", id)]);
}

export async function addCompanies(db: Db, by: Person, id: string, asked: readonly string[], now: Date): Promise<void> {
  const ids = [...new Set(asked)];
  if (ids.some((one) => !isMine(one, id.startsWith(SAMPLE_PREFIX)))) throw new AppError("account_list_company_gone");
  const chosen = sql`select c.id from companies c where c.id in (select value from json_each(${JSON.stringify(ids)}))`;
  await changeIf(db, { no_access: mayEdit(db, by), not_found: isThere(id), account_list_company_gone: sql`(select count(*) from (${chosen})) = ${ids.length}`, account_list_full: fits(id, chosen) }, [put(db, id, chosen, by, now), audit(db, by, "account_list.add", id)]);
}

export async function takeOff(db: Db, by: Person, id: string, ids: readonly string[]): Promise<void> {
  await changeIf(db, { no_access: mayEdit(db, by), not_found: isThere(id) }, [
    db.delete(accountListCompanies).where(and(eq(accountListCompanies.listId, id), inArray(accountListCompanies.companyId, sql`(select value from json_each(${JSON.stringify(ids)}))`))),
    audit(db, by, "account_list.take_off", id),
  ]);
}

// --- Companies like the ones you won ---

const TRAIT: Record<Trait, string> = { industry: "an industry", size: "a number of staff", source: "a source" };
export async function showSimilar(db: Db, id: string): Promise<Returns<"similarCompanies">> {
  const sample = id.startsWith(SAMPLE_PREFIX);
  const [[there], { silent, ...found }] = await Promise.all([db.select({ id: accountLists.id }).from(accountLists).where(eq(accountLists.id, id)), readSimilar(db, id, sample)]);
  if (!there) throw new AppError("not_found");
  return { ...found, least: LEAST_ALIKE, notes: silent.length > 0 ? [`Your CRM doesn't give ${new Intl.ListFormat("en-US", { type: "disjunction" }).format(silent.map((what) => TRAIT[what]))} for any company you won, so that isn't compared. An owner can pick the fields under Connections.`] : [] };
}
