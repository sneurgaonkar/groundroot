// Turns a call with its words into rows, in one way for every source. A call
// that is here already is never written again, so what someone matched, deleted
// or forgot stays that way when a tool sends it once more.
import type { CallRecord, Skipped } from "../connectors/types.ts";
import { AppError } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import { jsonChunks } from "../db/bulk.ts";
import { cleaner } from "../your-data/clean.ts";
import { countForgotten, onTheList, recordPrint } from "../your-data/forgotten.ts";
import { directoryFor, emailFor, matchOf, type Directory, type Guest, type Match } from "./match.ts";
import { tidyLines, type Line } from "./transcript.ts";

type Keys = Pick<Env, "DB" | "ENCRYPTION_SECRET">;
const DAY = 86_400_000;
export const UNTITLED = "Untitled call";

type Row = { speakerRef: string; isCustomer: boolean; startSecond: number | null; text: string };
export type NewCall = Match & { id: string; externalId: string; title: string; startedAt: Date; minutes: number | null; fileKey: string | null; lines: Row[] };

/** Everything up to the end of this moment is deleted tonight. */
export const oldest = (keepDays: number, now: Date): Date => new Date(now.getTime() - keepDays * DAY);

/** The statements that add calls. In a batch: if the consent or the list of forgotten people has changed meanwhile, all of it is undone. */
export function insertCalls(DB: D1Database, sourceId: string, calls: readonly NewCall[], forgottenBefore: number): D1PreparedStatement[] {
  if (calls.length === 0) return [];
  const rows = calls.map((one) => [one.id, one.externalId, one.companyId, one.dealId, one.title, one.startedAt.getTime(), one.minutes, one.confidence, one.fileKey]);
  const lines = calls.flatMap((one) => one.lines.map((line, i) => [newId(), one.id, i + 1, line.speakerRef, line.isCustomer ? 1 : 0, line.startSecond, line.text]));
  return [
    DB.prepare(`SELECT json(CASE WHEN EXISTS (SELECT 1 FROM workspace WHERE calls_consent_at IS NOT NULL) AND (SELECT count(*) FROM forgotten) = ?1 THEN '1' ELSE 'stop' END)`).bind(forgottenBefore),
    // A company or deal may be deleted between the matching and this batch.
    ...[...jsonChunks(rows)].map((chunk) => DB.prepare(`INSERT INTO calls (id, source_id, external_id, company_id, deal_id, title, started_at, minutes, match_confidence, file_key, consent_confirmed, read_state)
      SELECT value ->> 0, ?1, value ->> 1, (SELECT id FROM companies WHERE id = value ->> 2), (SELECT id FROM deals WHERE id = value ->> 3), value ->> 4, value ->> 5, value ->> 6, value ->> 7, value ->> 8, 1, 'waiting' FROM json_each(?2) WHERE true
      ON CONFLICT (source_id, external_id) DO NOTHING`).bind(sourceId, chunk)),
    // The same call may have come in at the same moment by another request. Then its lines are there too.
    ...[...jsonChunks(lines)].map((chunk) => DB.prepare(`INSERT INTO utterances (id, call_id, position, speaker_ref, is_customer, start_second, text)
      SELECT value ->> 0, value ->> 1, value ->> 2, value ->> 3, value ->> 4, value ->> 5, value ->> 6 FROM json_each(?1) WHERE EXISTS (SELECT 1 FROM calls c WHERE c.id = value ->> 1)
      ON CONFLICT (call_id, position) DO NOTHING`).bind(chunk)),
  ];
}

/** Takes out whoever asked to be forgotten: what they said, and their name in what the others said. Returns whether it found anyone. */
export function leaveOut(directory: Directory, guests: readonly Guest[], title: string, lines: readonly Line[]): { title: string; lines: Line[]; found: boolean } {
  const emails = [...new Set([...guests.map(({ email }) => email), ...lines.map(({ email }) => email)].filter((email) => email !== null && directory.isForgotten(email)))] as string[];
  if (emails.length === 0) return { title, lines: [...lines], found: false };
  const lower = new Set(emails.map((email) => email.toLowerCase()));
  const theirs = (one: Line) => lower.has((one.email ?? emailFor(one.speaker, guests) ?? "").toLowerCase());
  const said = lines.filter(theirs);
  const names = [...guests.filter(({ email }) => email && lower.has(email.toLowerCase())).flatMap(({ name }) => name ?? []), ...said.map(({ speaker }) => speaker)];
  const clean = cleaner({ names, emails });
  return { title: clean.text(title).value, lines: lines.filter((one) => !theirs(one)).map((one) => ({ ...one, speaker: clean.text(one.speaker).value, text: clean.text(one.text).value })), found: true };
}

/** `customers`: the names a person ticked. Without it, only an email address from outside makes someone a customer. */
export function toRows(directory: Directory, guests: readonly Guest[], lines: readonly Line[], customers: ReadonlySet<string> | null): Row[] {
  const speakers = new Map<string, Pick<Row, "speakerRef" | "isCustomer">>();
  return lines.map(({ speaker, email: given, startSecond, text }) => {
    const key = `${speaker}\n${given ?? ""}`;
    let who = speakers.get(key);
    if (!who) {
      const email = given ?? emailFor(speaker, guests);
      const guest = guests.find((one) => one.email?.toLowerCase() === email?.toLowerCase());
      const outside = email !== null && !directory.isInsider({ email, internal: guest?.internal ?? null });
      who = { speakerRef: (email && directory.personOf(email)) ?? speaker, isCustomer: customers ? customers.has(speaker) : outside };
      speakers.set(key, who);
    }
    return { ...who, startSecond, text };
  });
}

type Saved = { statements: D1PreparedStatement[]; /** Calls that are here now, new or not. */ kept: number; skipped: Skipped[] };
type Context = { env: Keys; sourceId: string; tool: string; now: Date };

/** One page of calls from a recorder. */
export async function saveCalls({ env, sourceId, tool, now }: Context, page: readonly CallRecord[]): Promise<Saved> {
  const { DB, ENCRYPTION_SECRET: secret } = env;
  const forgottenBefore = await countForgotten(env);
  const all = [...new Map(page.map((one) => [one.externalId, one])).values()];
  const prints = await Promise.all(all.map((one) => recordPrint(secret, tool, "calls", one.externalId)));
  const deleted = await onTheList(DB, prints);
  const here = new Set((await DB.prepare("SELECT external_id FROM calls WHERE source_id = ?1 AND external_id IN (SELECT value FROM json_each(?2))").bind(sourceId, JSON.stringify(all.map((one) => one.externalId))).all<{ external_id: string }>()).results.map((row) => row.external_id));
  const keepDays = await DB.prepare("SELECT transcript_days FROM workspace").first<number>("transcript_days");
  const from = oldest(keepDays ?? 0, now);
  // Left out without a word: calls that someone deleted, that would be deleted tonight, or that are here already.
  const fresh = all.filter((one, i) => !here.has(one.externalId) && !deleted.has(prints[i]!) && new Date(one.startedAt) > from);
  const directory = await directoryFor(env, fresh.flatMap((one) => [...one.guests.flatMap(({ email }) => email ?? []), ...one.lines.flatMap(({ email }) => email ?? [])]));

  const calls: NewCall[] = [];
  const skipped: Skipped[] = [];
  for (const one of fresh) {
    const made = toCall(directory, one);
    if (typeof made === "string") skipped.push({ ref: one.externalId, why: made });
    else if (made) calls.push(made);
  }
  return { statements: insertCalls(DB, sourceId, calls, forgottenBefore), kept: calls.length + here.size, skipped };
}

/** null for a call among the owner's own team, and words for one that can't be kept for another reason. */
function toCall(directory: Directory, { externalId, title, startedAt, minutes, internalOnly, guests, lines: raw }: CallRecord): NewCall | string | null {
  const emails = [...new Set(guests.flatMap(({ email }) => (email?.includes("@") ? [email.toLowerCase()] : [])))];
  const outsiders = emails.filter((email) => !directory.isInsider({ email, internal: guests.find((one) => one.email?.toLowerCase() === email && one.internal !== null)?.internal ?? null }));
  if (internalOnly || (outsiders.length === 0 && emails.length > 1)) return null;
  if (outsiders.length === 0) return "Its guest list doesn't show anyone from outside your company, so it was left out. If it was with a customer, upload its transcript.";
  let lines: Line[];
  try {
    lines = tidyLines(raw);
  } catch (error) {
    if (error instanceof AppError) return "Its transcript is too long.";
    throw error;
  }
  const kept = leaveOut(directory, guests, title ?? UNTITLED, lines);
  if (kept.lines.length === 0) return "There is nothing in its transcript that may be kept.";
  const when = new Date(startedAt);
  return { id: newId(), externalId, title: kept.title, startedAt: when, minutes, fileKey: null, ...matchOf(directory, outsiders.filter((email) => !directory.isForgotten(email)), when), lines: toRows(directory, guests, kept.lines, null) };
}
