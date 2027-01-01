// Reading facts, and adding drafts. Nothing here can approve: that lives in
// approval.ts, which only routes.ts may use, for a signed-in person.
import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import type { factView } from "../core/contract.ts";
import { factKey } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { decisions, documents, facts, factSources, FACT_TYPES, user, type Json } from "../db/schema.ts";
import "./errors.ts";
import { alwaysPublic, outside, statesOf, subjectOf, type FeatureState } from "./playbook.ts";
import { checkValue, cleanText, sameValue, type FactValue } from "./values.ts";

export type Fact = typeof facts.$inferSelect;
export type FactType = (typeof FACT_TYPES)[number];
export type FactSource = { kind: "person" | "website" | "document" | "call" | "import" | /** Someone else's website. */ "web"; ref: string; quote?: string };
export type FactView = z.output<typeof factView>;

const MOST = 1000;
const MAX_STATEMENT = 2000;

/** The values of a list, passed as one bound text however long the list is. */
export const listed = (items: readonly string[]): SQL => sql`(select value from json_each(${JSON.stringify(items)}))`;

/** True while an open question is about the fact. Drizzle leaves out a table's name where only one is read, so inside a subquery it is written out. */
export const isQuestioned = sql<boolean>`exists(select 1 from ${decisions} d, json_each(d.evidence_json, '$.facts') f where d.status = 'open' and f.value = facts.key)`.mapWith(Boolean);

/** `questioned` is true while an open decision is about it. `state` is a feature's, the most cautious that any approved fact gives. */
export type ReadFact = Fact & { questioned: boolean; state?: FeatureState };
/**
 * Approved facts, newest version only, as they may be told outside the team:
 * what is read here ends up in drafts, answers and assistants. With `internal`
 * they come whole, so ask for that only where nothing leaves the team.
 */
export async function readFacts(db: Db, filter: { types?: readonly FactType[]; keys?: readonly string[]; search?: string; internal?: true }): Promise<ReadFact[]> {
  const words = (filter.search ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 10);
  const rows = await db
    .select({ fact: facts, questioned: isQuestioned })
    .from(facts)
    .where(and(
      eq(facts.status, "approved"),
      filter.internal ? undefined : eq(facts.audience, "public"),
      filter.types && inArray(facts.type, listed(filter.types)),
      filter.keys && inArray(facts.key, listed(filter.keys)),
      ...words.map((word) => sql`instr(lower(${facts.statement} || ' ' || ${facts.key}), ${word}) > 0`),
    ))
    .orderBy(facts.key)
    .limit(MOST);
  // An internal fact can know that a feature isn't live, so all of them count for the state.
  const states = rows.some(({ fact }) => fact.type === "feature") ? statesOf(await db.select({ key: facts.key, type: facts.type, valueJson: facts.valueJson }).from(facts).where(and(eq(facts.status, "approved"), eq(facts.type, "feature"))).limit(MOST)) : null;
  return rows.flatMap(({ fact: whole, questioned }) => {
    const fact = filter.internal ? whole : outside(whole);
    return fact ? [{ ...fact, questioned, ...(fact.type === "feature" && { state: states!.get(subjectOf(whole)) ?? "not_sure" }) }] : [];
  });
}

export type Audience = Fact["audience"];
export type CleanFact = { key: string; type: FactType; statement: string; value: FactValue | null; audience: Audience; sayLine: string | null };
type Written = { key: string; type: FactType; statement: string; value?: unknown; audience?: Audience | undefined; sayLine?: string | null | undefined };
/** The one gate for a fact's content, whoever wrote it. */
export function cleanFact(draft: Written): CleanFact {
  const statement = cleanText(draft.statement);
  if (!factKey.safeParse(draft.key).success || !draft.key.startsWith(`${draft.type}.`)) throw new AppError("bad_input", { key: "Use the type, a dot and a short name in small letters, such as price.standard." });
  if (statement === "" || statement.length > MAX_STATEMENT) throw new AppError("bad_input", { statement: "Write the fact in 1 to 2,000 characters." });
  const checked = checkValue(draft.key, draft.value);
  if ("problem" in checked) throw new AppError("fact_value", { value: checked.problem });
  const audience = draft.audience ?? "public", sayLine = cleanText(draft.sayLine ?? "") || null;
  if (audience === "internal" && alwaysPublic(draft.type)) throw new AppError("bad_input", { audience: "Numbers show this to everyone, so it can't be internal." });
  return { key: draft.key, type: draft.type, statement, value: checked.value, audience, sayLine };
}
export const sameFact = (a: CleanFact, b: Pick<Fact, "type" | "statement" | "valueJson" | "audience" | "sayLine">): boolean =>
  a.type === b.type && a.audience === b.audience && a.sayLine === b.sayLine && a.statement === cleanText(b.statement) && sameValue(a.value, b.valueJson);

/** The newest draft or approved version of a key. An edit names the one the person saw. */
export const newestId = (key: string | SQL): SQL<string | null> =>
  sql`(select n.id from facts n where n.key = ${key} and n.status <> 'retired' order by n.created_at desc, n.rowid desc limit 1)`;
export const approvedId = (key: string): SQL<string | null> => sql`(select a.id from facts a where a.key = ${key} and a.status = 'approved')`;

export const sourceRows = (factId: string, sources: readonly FactSource[], now: Date): (typeof factSources.$inferInsert)[] =>
  sources.slice(0, 20).map((source) => ({ id: newId(), factId, kind: source.kind, ref: source.ref.slice(0, 2000), quote: source.quote?.slice(0, 2000) ?? null, seenAt: now }));

export type Draft = Written & { value?: Json; sources: FactSource[] };
/**
 * Adds a draft. It is the only thing code or AI may do: there is no option, here
 * or below, to add an approved fact. Approval needs a signed-in person.
 * Proposing the same words again returns the row that is there, even one that
 * a person set aside, so that a suggestion they turned down stays down.
 */
export async function proposeFact(db: Db, draft: Draft): Promise<string> {
  const { id } = await proposeOnce(db, draft);
  return id;
}

/** `also` is saved together with the draft, such as the line in the activity log when a person asked for it. */
export async function proposeOnce(db: Db, draft: Draft, also: BatchItem<"sqlite">[] = []): Promise<{ id: string; added: boolean }> {
  const now = new Date();
  const known = await db.select().from(facts).where(eq(facts.key, draft.key)).orderBy(desc(facts.createdAt)).limit(200);
  // Whoever doesn't say who may hear it or what to say keeps both, so a suggestion can't open up an internal fact.
  const live = known.find((row) => row.status === "approved");
  const fact = cleanFact({ ...draft, audience: draft.audience ?? live?.audience, sayLine: draft.sayLine === undefined ? live?.sayLine : draft.sayLine });
  const same = known.find((row) => sameFact({ ...fact, audience: draft.audience ?? row.audience, sayLine: draft.sayLine === undefined ? row.sayLine : fact.sayLine }, row));
  if (same) return { id: same.id, added: false };
  // Two callers with the same words make the same id, so the second adds nothing.
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([fact.key, fact.statement, fact.value, ...(fact.audience === "internal" || fact.sayLine ? [fact.audience, fact.sayLine] : [])])));
  const id = [...new Uint8Array(digest)].slice(0, 16).map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const [added] = await db.batch([
    db.insert(facts).values({ id, key: fact.key, type: fact.type, statement: fact.statement, valueJson: fact.value, audience: fact.audience, sayLine: fact.sayLine, status: "draft", supersedesId: live?.id ?? null, createdAt: now }).onConflictDoNothing().returning({ id: facts.id }),
    ...sourceRows(id, draft.sources, now).map((row, i) => db.insert(factSources).values({ ...row, id: `${id}_${i}` }).onConflictDoNothing()),
    ...also,
  ]);
  return { id, added: added.length > 0 };
}

const names = async (db: Db): Promise<Map<string, string>> => new Map((await db.select({ id: user.id, name: user.name }).from(user)).map((row) => [row.id, row.name]));

/** Facts as the page shows them, with who, where from and when. */
export async function viewFacts(db: Db, where: SQL | undefined, order: SQL, limit: number): Promise<FactView[]> {
  const rows = await db.select({ fact: facts, questioned: isQuestioned, newest: newestId(sql`facts.key`) }).from(facts)
    // A kind that only a later version knows is left out, so that going back a version can't break the page.
    .where(and(where, inArray(facts.type, [...FACT_TYPES]))).orderBy(order, desc(facts.createdAt), sql`${facts}.rowid desc`).limit(limit);
  const [people, sources] = await Promise.all([
    names(db),
    db.select({ source: factSources, title: documents.title }).from(factSources)
      .leftJoin(documents, and(eq(factSources.kind, "document"), eq(documents.id, factSources.ref)))
      .where(inArray(factSources.factId, listed(rows.map(({ fact }) => fact.id)))).orderBy(factSources.seenAt),
  ]);
  return rows.map(({ fact, questioned, newest }) => {
    // A row from another version of the app, or restored, is shown without a value it can't explain.
    const value = checkValue("", fact.valueJson);
    return {
      id: fact.id, key: fact.key, type: fact.type, statement: fact.statement, value: "value" in value ? value.value : null, status: fact.status,
      audience: fact.audience, sayLine: fact.sayLine, confirmedAt: (fact.lastConfirmedAt ?? fact.approvedAt)?.toISOString() ?? null,
      owner: fact.ownerId ? { id: fact.ownerId, name: people.get(fact.ownerId) ?? UNKNOWN } : null, reviewBy: fact.reviewBy,
      approvedAt: fact.approvedAt?.toISOString() ?? null, approvedByName: fact.approvedBy ? people.get(fact.approvedBy) ?? UNKNOWN : null,
      createdAt: fact.createdAt.toISOString(), questioned: questioned && fact.status === "approved", newest,
      sources: sources.filter(({ source }) => source.factId === fact.id).map(({ source, title }) => ({
        kind: source.kind, quote: source.quote, seenAt: source.seenAt.toISOString(),
        link: (source.kind === "website" || source.kind === "web") && URL.canParse(source.ref) && new URL(source.ref).protocol === "https:" ? source.ref : null,
        label: source.kind === "person" ? people.get(source.ref) ?? UNKNOWN : source.kind === "document" ? title ?? "A document" : source.kind === "call" ? "A customer call" : source.ref,
      })),
    };
  });
}
/** Someone who left, or one of the sample's made-up staff. */
const UNKNOWN = "Someone without an account here";
