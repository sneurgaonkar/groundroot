// THE ONLY CODE THAT CHANGES ANYTHING IN A CUSTOMER'S TOOL.
//
// What holds it in:
// - It can change one thing: the close date of a deal. The addresses, the
//   property and the form of its value are fixed here and checked before each
//   request. src/connectors has no way to write at all.
// - It uses a key of its own, which only this file can open.
// - Nobody can hand it a change. The functions that write take the number of a
//   batch, and read from the database what a person approved. One statement,
//   `claim`, checks everything that must be true and marks the rows. Only the
//   rows it gives back can be sent.
// - The value that is there is read first and saved before it is replaced.
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { MOST_AT_ONCE } from "../core/api/cleanup.ts";
import { decryptText, encryptText } from "../core/crypto.ts";
import { localDay } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import { getWorkspace } from "../core/settings.ts";
import type { Db } from "../db/index.ts";
import { deals, proposals, sources, type user } from "../db/schema.ts";
import { sendChecked, throwIfBusy } from "../connectors/send.ts";
import { TryAgain } from "../connectors/types.ts";
import "./errors.ts";

const READ = "https://api.hubapi.com/crm/objects/2026-09/deals/batch/read";
const UPDATE = "https://api.hubapi.com/crm/objects/2026-09/deals/batch/update";
/** Few at a time, so that little time passes between looking and changing, and a stop leaves little open. */
export const CHUNK = 20;
/** An approval is about how things are now. After this, someone has to look again. */
const APPROVAL_MS = 60 * 60_000;

const dealId = z.string().regex(/^\d{1,20}$/);
/** Everything that may ever be sent. Anything else fails here, before it can leave. An empty text clears the date. */
const updateBody = z.strictObject({ inputs: z.array(z.strictObject({ id: dealId, properties: z.strictObject({ closedate: z.union([z.literal(""), z.iso.datetime({ offset: true })]) }) })).max(CHUNK) });
const readBody = z.strictObject({ inputs: z.array(z.strictObject({ id: dealId })).max(CHUNK), properties: z.tuple([z.literal("closedate"), z.literal("hs_is_closed"), z.literal("createdate")]) });
const answer = z.object({ results: z.array(z.object({ id: z.coerce.string(), properties: z.object({ closedate: z.string().nullish(), hs_is_closed: z.string().nullish(), createdate: z.string().nullish() }) })) });
const refusal = z.object({ policyName: z.string().optional() });
type Seen = { closeDate: string | null; isClosed: boolean; createdAt: string | null };

/** Our own request, checked against its form. One that doesn't fit never leaves. */
function fit<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new AppError("tool_action_refused");
  return result.data;
}

async function ask(address: typeof READ | typeof UPDATE, key: string, body: object): Promise<unknown> {
  const { status, body: answered, waitSeconds } = await sendChecked(address, { method: "POST", key, body });
  // 207: it worked for some of them. Reading them back tells which.
  if (status === 200 || status === 207) return answered;
  if (status === 401) throw new AppError("cleanup_key_wrong");
  if (status === 403) throw new AppError("cleanup_key_scope");
  const problem = refusal.safeParse(answered);
  if (status === 429 && problem.success && problem.data.policyName === "DAILY") throw new AppError("tool_daily_limit");
  if (status === 423 || status === 477) throw new TryAgain("tool_unavailable", waitSeconds);
  throwIfBusy(status, waitSeconds);
  throw new AppError("cleanup_refused");
}

/** Deals as they are in HubSpot right now. One that isn't there any more is left out. */
async function look(key: string, ids: string[]): Promise<Map<string, Seen>> {
  const parsed = answer.safeParse(await ask(READ, key, fit(readBody, { inputs: ids.map((id) => ({ id })), properties: ["closedate", "hs_is_closed", "createdate"] })));
  if (!parsed.success) throw new AppError("tool_bad_answer");
  // A deal that was merged into another one answers under the other one's ID, so it doesn't count as found.
  return new Map(parsed.data.results.filter(({ id }) => ids.includes(id)).map(({ id, properties: p }) => [id, { closeDate: p.closedate || null, isClosed: p.hs_is_closed === "true", createdAt: p.createdate ?? null }]));
}

// --- The key ---

const context = (sourceId: string) => `source-write:${sourceId}`;
export const sealWriteKey = (env: Pick<Env, "ENCRYPTION_SECRET">, sourceId: string, key: string): Promise<string> => encryptText(env.ENCRYPTION_SECRET, context(sourceId), key);

/** Tries a key without changing anything: it may update deals, and it sees the same deals that Groundroot has. */
export async function tryWriteKey(db: Db, sourceId: string, key: string): Promise<void> {
  const known = await db.select({ id: deals.externalId, createdOn: deals.createdOn }).from(deals).where(sql`${deals.sourceId} = ${sourceId} and ${deals.deletedAt} is null and ${deals.externalId} not glob '*[^0-9]*'`).orderBy(sql`${deals.updatedAt} desc, ${deals.id}`).limit(CHUNK);
  if (known.length === 0) throw new AppError("cleanup_no_deals");
  const seen = await look(key, known.map(({ id }) => id));
  // Two accounts can use the same number for different deals. The moment a deal was made tells them apart.
  if (!known.some(({ id, createdOn }) => same(seen.get(id)?.createdAt ?? null, createdOn.toISOString()))) throw new AppError("cleanup_other_account");
  // An update of nothing. HubSpot still checks whether the key may do it.
  await ask(UPDATE, key, fit(updateBody, { inputs: [] }));
}

// --- What a person approved ---

type Row = typeof proposals.$inferSelect;
/** Forward to the new value, or back to the old one. */
export type Way = "change" | "undo";
const PLACES = {
  change: { status: "approved", waiting: sql`${proposals.status} = 'approved'` },
  undo: { status: "applied", waiting: sql`${proposals.status} = 'applied' and ${proposals.undoneAt} is not null` },
} as const;
/** Changes that were approved, and ones that someone wants to undo. */
export const waitingFor = (way: Way) => PLACES[way].waiting;

const EDITING = ["owner", "editor"] as const satisfies readonly (typeof user.$inferSelect)["role"][];
/** All that must be true at the moment a change leaves. */
const allowed = (batchId: string, way: Way, now: Date) => sql`${proposals.batchId} = ${batchId} and ${waitingFor(way)} and ${proposals.recordKind} = 'deal' and ${proposals.field} = 'closedate'
  and exists (select 1 from sources s where s.id = ${proposals.connectionId} and s.kind = 'hubspot' and s.route = 'direct' and s.status = 'connected' and s.writes_on = 1 and s.write_secret_encrypted is not null)
  and exists (select 1 from user u where u.id = ${proposals.decidedBy} and u.role in (${sql.join(EDITING.map((role) => sql`${role}`), sql`, `)}))
  and (select count(*) from proposals b where b.batch_id = ${batchId}) <= ${MOST_AT_ONCE}
  and ${proposals.decidedAt} > ${way === "change" ? now.getTime() - APPROVAL_MS : 0}`;

declare const claimed: unique symbol;
/** A change that passed every check. Only `claim` can make one. */
type Claimed = { id: string; externalId: string; value: string | null; [claimed]: true };

/** Checks everything again and saves the exact old value, in one statement. What it gives back may leave. */
async function claim(db: Db, batchId: string, way: Way, now: Date, rows: { id: string; old: string | null }[]): Promise<Claimed[]> {
  const found = await db.update(proposals).set({
    oldValue: sql`(select j.value ->> 'old' from json_each(${JSON.stringify(rows)}) j where j.value ->> 'id' = ${proposals.id})`,
    appliedAt: sql`coalesce(${proposals.appliedAt}, ${now.getTime()})`,
  }).where(sql`${proposals.id} in (select value ->> 'id' from json_each(${JSON.stringify(rows)})) and ${allowed(batchId, way, now)}`)
    .returning({ id: proposals.id, externalId: proposals.externalId, oldValue: proposals.oldValue, newValue: proposals.newValue });
  return found.map((row) => ({ id: row.id, externalId: row.externalId!, value: way === "change" ? row.newValue : row.oldValue }) as Claimed);
}

/** Sends them. Returns the IDs of those that HubSpot refused. When it refuses all of them for the sake of one, the others go one by one. */
async function write(key: string, rows: Claimed[]): Promise<Set<string>> {
  try {
    await ask(UPDATE, key, fit(updateBody, { inputs: rows.map(({ externalId, value }) => ({ id: externalId, properties: { closedate: value ?? "" } })) }));
    return new Set();
  } catch (error) {
    if (!(error instanceof AppError && error.code === "cleanup_refused")) throw error;
    if (rows.length === 1) return new Set([rows[0]!.id]);
    const refused = new Set<string>();
    for (const row of rows) for (const id of await write(key, [row])) refused.add(id);
    return refused;
  }
}

/** The same moment, however it is written. */
const same = (a: string | null, b: string | null): boolean => (a === null || b === null ? a === b : Date.parse(a) === Date.parse(b));

/** What became of one record. `done`: HubSpot now shows the value that was asked for. */
export type Outcome = { id: string; code: string | null; /** Nothing of ours is in HubSpot, so there is nothing to undo either. */ untouched: boolean };
export type Chunk = { outcomes: Outcome[] } | { /** Why nothing in this batch may leave. */ stop: string };

/**
 * Does the next few of one batch: looks, saves the old values, writes, and
 * looks again. Safe to repeat after a stop at any point. `stillMine` throws if
 * another run has taken over.
 */
export async function workOn(env: Pick<Env, "ENCRYPTION_SECRET">, db: Db, batchId: string, way: Way, stillMine: () => Promise<void>): Promise<Chunk> {
  const now = new Date();
  const [rows, { timeZone }] = await Promise.all([db.select().from(proposals).where(sql`${proposals.batchId} = ${batchId} and ${waitingFor(way)}`).orderBy(proposals.id).limit(CHUNK), getWorkspace(db)]);
  if (rows.length === 0) return { outcomes: [] };
  const may = new Set((await db.select({ id: proposals.id }).from(proposals).where(allowed(batchId, way, now))).map(({ id }) => id));
  const late = way === "change" ? rows.filter((row) => row.decidedAt!.getTime() <= now.getTime() - APPROVAL_MS) : [];
  const held = rows.find((row) => !may.has(row.id) && !late.includes(row));
  if (held) return { stop: await whyNot(db, batchId, held) };
  // Nothing of these has left, so they can end without asking HubSpot.
  const never = late.filter((row) => row.appliedAt === null);
  if (never.length > 0) return { outcomes: never.map(({ id }) => ({ id, code: "cleanup_too_old", untouched: true })) };

  const [source] = await db.select().from(sources).where(eq(sources.id, rows[0]!.connectionId!));
  if (!source?.writesOn || !source.writeSecretEncrypted) return { stop: "cleanup_off" };
  const key = await decryptText(env.ENCRYPTION_SECRET, context(source.id), source.writeSecretEncrypted);
  const before = await look(key, rows.map((row) => row.externalId!));

  const outcomes: Outcome[] = [];
  const next: { id: string; old: string | null }[] = [];
  for (const row of rows) {
    const step = decide(row, before.get(row.externalId!), way, timeZone, late.includes(row));
    if ("old" in step) next.push({ id: row.id, old: step.old });
    else outcomes.push({ id: row.id, ...step });
  }
  if (next.length === 0) return { outcomes };

  await stillMine();
  const leaving = await claim(db, batchId, way, now, next);
  if (leaving.length === 0) return { outcomes };
  const refused = await write(key, leaving);
  const after = await look(key, leaving.map((row) => row.externalId));
  for (const { id, externalId, value } of leaving) {
    const seen = after.get(externalId);
    if (seen && same(seen.closeDate, value)) outcomes.push({ id, code: null, untouched: false });
    else if (refused.has(id)) outcomes.push({ id, code: "cleanup_refused", untouched: way === "change" });
    // Not refused, and not there either: the rest is looked at again in a moment.
    else if (!seen) outcomes.push({ id, code: "cleanup_gone", untouched: true });
  }
  if (outcomes.length === 0) throw new TryAgain("tool_unavailable");
  return { outcomes };
}

/** What to do with one record, from what is there now. */
function decide(row: Row, seen: Seen | undefined, way: Way, timeZone: string, tooLate: boolean): { old: string | null } | Omit<Outcome, "id"> {
  if (!seen) return { code: "cleanup_gone", untouched: true };
  const now = seen.closeDate;
  if (way === "undo") {
    if (same(now, row.oldValue)) return { code: null, untouched: true };
    return same(now, row.newValue) ? { old: row.oldValue } : { code: "cleanup_changed_since", untouched: false };
  }
  // A run that stopped halfway may have sent it. Then the exact old value is saved already.
  if (row.appliedAt !== null) {
    if (same(now, row.newValue)) return { code: null, untouched: false };
    if (same(now, row.oldValue)) return tooLate ? { code: "cleanup_too_old", untouched: true } : { old: row.oldValue };
    return { code: "cleanup_changed_meanwhile", untouched: true };
  }
  const asApproved = (now === null ? null : localDay(new Date(now), timeZone)) === row.oldValue && !seen.isClosed;
  return asApproved ? { old: now } : { code: "cleanup_changed_meanwhile", untouched: true };
}

async function whyNot(db: Db, batchId: string, row: Row): Promise<string> {
  const [facts] = await db.all<{ size: number; editor: number }>(sql`select (select count(*) from proposals where batch_id = ${batchId}) as size, exists (select 1 from user where id = ${row.decidedBy} and role in ('owner', 'editor')) as editor`);
  return facts!.size > MOST_AT_ONCE ? "cleanup_too_many" : facts!.editor ? "cleanup_off" : "cleanup_approver";
}
