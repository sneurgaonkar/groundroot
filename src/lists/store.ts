// The checked file of a campaign. It lies encrypted in the file store for a day
// at most, and only its counts stay. Nothing of it becomes a contact.
import { and, eq, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { mayEdit, type Person } from "../brain/person.ts";
import { MARKS, WHY_OUT } from "../core/api/lists.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import { decryptBytes, encryptBytes } from "../core/crypto.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import type { Db } from "../db/index.ts";
import { campaigns, checkedLists, SAMPLE_PREFIX } from "../db/schema.ts";
import type { Cleaner } from "../your-data/clean.ts";
import { countForgotten } from "../your-data/forgotten.ts";
import { checkRows, verdictOf, type Checked } from "./check.ts";
import type { People } from "./table.ts";

defineErrors({
  list_gone: { status: 409, what: "The file of this list is deleted. Groundroot keeps it for one day only.", next: "Upload the list again. It is checked again at the same time." },
  list_none: { status: 409, what: "This campaign has no checked list.", next: "Upload a list first." },
});

export const FOLDER = "lists/";
const DAY = 86_400_000;
const stored = z.object({
  columns: z.array(z.string()), at: z.record(z.string(), z.number()),
  rows: z.array(z.object({ n: z.number(), cells: z.array(z.string()), out: z.enum(WHY_OUT).optional(), marks: z.array(z.enum(MARKS)).optional(), say: z.string().optional() })),
});
export type Stored = z.output<typeof stored>;
export type ListRow = typeof checkedLists.$inferSelect;
type Files = Pick<Env, "FILES" | "ENCRYPTION_SECRET">;

const put = async (env: Files, key: string, value: Stored) => void (await env.FILES.put(key, await encryptBytes(env.ENCRYPTION_SECRET, key, new TextEncoder().encode(JSON.stringify(value)))));
async function open(env: Files, key: string): Promise<Stored | null> {
  const file = await env.FILES.get(key);
  return file && stored.parse(JSON.parse(new TextDecoder().decode(await decryptBytes(env.ENCRYPTION_SECRET, key, new Uint8Array(await file.arrayBuffer())))));
}

export async function campaignOf(db: Db, id: string): Promise<typeof campaigns.$inferSelect> {
  const [row] = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
  if (!row) throw new AppError("not_found");
  return row;
}

/** Checks the file and keeps it in place of the campaign's list before it. So the same file sent twice leaves one list. */
export async function saveList(env: Env, db: Db, by: Person, campaignId: string, people: People, now: Date): Promise<{ row: ListRow; file: Stored }> {
  const campaign = await campaignOf(db, campaignId);
  const sample = campaignId.startsWith(SAMPLE_PREFIX);
  const before = await countForgotten(env);
  const { rows, counts } = await checkRows({ env, db, sample, now }, people);
  const id = `${sample ? SAMPLE_PREFIX : ""}${newId()}`, fileKey = FOLDER + id;
  const file: Stored = { columns: people.columns, at: people.at, rows };
  const row: ListRow = { id, name: campaign.name, campaignId, verdict: verdictOf(counts).verdict, countsJson: counts, fileKey, expiresAt: new Date(now.getTime() + DAY), createdBy: by.id, createdAt: now, updatedAt: now };
  const older = await db.select({ key: checkedLists.fileKey }).from(checkedLists).where(eq(checkedLists.campaignId, campaignId));
  await put(env, fileKey, file);
  try {
    await changeIf(db, {
      no_access: mayEdit(db, by), not_found: sql`exists (select 1 from ${campaigns} where ${campaigns.id} = ${campaignId})`,
      // Someone who was forgotten while the file was read would still be in it.
      upload_again: sql`(select count(*) from forgotten) = ${before}`,
    }, [
      db.delete(checkedLists).where(and(eq(checkedLists.campaignId, campaignId), ne(checkedLists.id, id))),
      db.insert(checkedLists).values(row),
      auditInsert(db, { actorId: by.id, action: "list.check", targetKind: "campaign", targetId: campaignId, result: "ok", ipHash: by.ipHash }),
    ]);
  } catch (error) {
    await env.FILES.delete(fileKey);
    throw error;
  }
  await drop(env, older.map(({ key }) => key));
  return { row, file };
}
const drop = async (env: Pick<Env, "FILES">, keys: readonly (string | null)[]) => { const there = keys.filter((key) => key !== null); if (there.length > 0) await env.FILES.delete(there); };

/** The newest list of a campaign. `file` is null from the moment its day is over, also if it isn't deleted yet. */
export async function readList(env: Files, db: Db, campaignId: string, now: Date): Promise<{ row: ListRow; file: Stored | null } | null> {
  const [found] = await db.select({ campaign: campaigns.id, row: checkedLists }).from(campaigns).leftJoin(checkedLists, eq(checkedLists.campaignId, campaigns.id)).where(eq(campaigns.id, campaignId)).orderBy(sql`${checkedLists.createdAt} desc`).limit(1);
  if (!found) throw new AppError("not_found");
  const { row } = found;
  if (!row) return null;
  return { row, file: row.fileKey && row.expiresAt > now ? await open(env, row.fileKey) : null };
}
export async function openList(env: Files, db: Db, campaignId: string, now: Date): Promise<{ row: ListRow; file: Stored }> {
  const found = await readList(env, db, campaignId, now);
  if (!found) throw new AppError("list_none");
  if (!found.file) throw new AppError("list_gone");
  return { row: found.row, file: found.file };
}

export async function deleteList(env: Env, db: Db, by: Person, campaignId: string): Promise<void> {
  const rows = await db.select({ key: checkedLists.fileKey }).from(checkedLists).where(eq(checkedLists.campaignId, campaignId));
  if (rows.length === 0) return;
  await drop(env, rows.map(({ key }) => key));
  await changeIf(db, { no_access: mayEdit(db, by) }, [
    db.delete(checkedLists).where(eq(checkedLists.campaignId, campaignId)),
    auditInsert(db, { actorId: by.id, action: "list.delete", targetKind: "campaign", targetId: campaignId, result: "ok", ipHash: by.ipHash }),
  ]);
}

/** Runs every few minutes: a day is a day, and not until the next night. The counts stay with their campaign. */
export async function dropOldLists({ env, db, now }: { env: Pick<Env, "FILES">; db: Db; now: Date }): Promise<void> {
  const old = await db.select({ id: checkedLists.id, key: checkedLists.fileKey }).from(checkedLists).where(and(isNotNull(checkedLists.fileKey), lte(checkedLists.expiresAt, now))).limit(500);
  if (old.length === 0) return;
  await drop(env, old.map(({ key }) => key));
  const ids = sql`(select value from json_each(${JSON.stringify(old.map(({ id }) => id))}))`;
  await db.batch([
    db.delete(checkedLists).where(and(sql`${checkedLists.id} in ${ids}`, isNull(checkedLists.campaignId))),
    db.update(checkedLists).set({ fileKey: null, updatedAt: now }).where(sql`${checkedLists.id} in ${ids}`),
  ]);
}
/** At night: files that no list points to any more, such as after the sample was removed or a backup restored. */
export async function dropLooseLists({ env, now }: { env: Pick<Env, "FILES">; now: Date }): Promise<void> {
  for (let cursor: string | undefined; ;) {
    const page = await env.FILES.list({ prefix: FOLDER, ...(cursor && { cursor }) });
    await drop(env, page.objects.filter(({ uploaded }) => now.getTime() - uploaded.getTime() > DAY).map(({ key }) => key));
    if (!page.truncated) return;
    cursor = page.cursor;
  }
}

/** Takes someone out of every list that is still here. Returns how many rows were theirs. Without `apply` it only counts. */
export async function cleanLists(env: Env, { emails, clean }: { emails: ReadonlySet<string>; clean: Cleaner }, apply: boolean): Promise<number> {
  let found = 0;
  for (let cursor: string | undefined; ;) {
    const page = await env.FILES.list({ prefix: FOLDER, ...(cursor && { cursor }) });
    for (const { key } of page.objects) {
      const file = await open(env, key);
      if (!file) continue; // Its day ended a moment ago.
      let here = 0;
      const rows = file.rows.map((row): Checked => {
        if (!row.cells.some((cell) => emails.has(cell.toLowerCase())) && !clean.text(row.cells.join(" ")).named) return row;
        here++;
        return { n: row.n, cells: [], out: "forgotten", say: "Asked to be forgotten, so the row isn't shown." };
      });
      if (here === 0) continue;
      found += here;
      if (apply) await put(env, key, { ...file, rows });
    }
    if (!page.truncated) return found;
    cursor = page.cursor;
  }
}
