// Transcripts that people upload. A file is read twice: once for the preview,
// which saves nothing, and once more when it is saved, so that nothing the
// browser says about its content has to be believed.
import { and, eq, ne } from "drizzle-orm";
import { addSource } from "../connectors/switch.ts";
import { auditInsert } from "../core/audit.ts";
import type { Returns } from "../core/contract.ts";
import { encryptBytes, fingerprint } from "../core/crypto.ts";
import { instantOf, localDay } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import type { Actor } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import { getWorkspace } from "../core/settings.ts";
import type { Db } from "../db/index.ts";
import { sources } from "../db/schema.ts";
import { deleteLock, isDeleting } from "../sync/index.ts";
import { countForgotten } from "../your-data/forgotten.ts";
import { CONFIDENCE, directoryFor, emailFor, fittingDeals, OWN_SOURCES, withDeal, type Directory, type Guest } from "./match.ts";
import { insertCalls, leaveOut, oldest, toRows } from "./save.ts";
import { dayIn, emailsIn, minutesOf, readTranscript, type Transcript } from "./transcript.ts";
import "./errors.ts";

export const FILE_SOURCE = "call_files";
const EXAMPLE = 160;

type Context = { env: Env; db: Db; actor: Actor; ipHash: string };
type File = { name: string; content: string };
type Opened = Transcript & { bytes: Uint8Array<ArrayBuffer>; guests: Guest[]; directory: Directory; externalId: string };

async function open(env: Env, { name, content }: File): Promise<Opened> {
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = Uint8Array.from(atob(content), (letter) => letter.charCodeAt(0));
  } catch {
    throw new AppError("call_file_unreadable");
  }
  const read = await readTranscript(name, bytes);
  const guests = emailsIn(read.header).map((email) => ({ name: null, email, internal: null }));
  const directory = await directoryFor(env, [...guests.map(({ email }) => email), ...read.lines.flatMap(({ email }) => email ?? [])]);
  // By what is said, so the same transcript under another name is still the same.
  const externalId = `file-${await fingerprint(env.ENCRYPTION_SECRET, "call.file", JSON.stringify(read.lines.map(({ speaker, startSecond, text }) => [speaker, startSecond, text])))}`;
  return { ...read, bytes, guests, directory, externalId };
}

const findUpload = ({ DB }: Env, externalId: string) =>
  DB.prepare("SELECT c.id FROM calls c JOIN sources s ON s.id = c.source_id WHERE s.kind = ?1 AND c.external_id = ?2").bind(FILE_SOURCE, externalId).first<string>("id");

/** "2027-03-01_Harbor-Lane_transcript.vtt" becomes "Harbor Lane". */
function titleFrom(name: string, header: string): string {
  const first = header.split("\n").map((row) => row.trim()).find((row) => row.length > 3 && !dayIn(row) && emailsIn(row).length === 0);
  const plain = name.replace(/\.[a-z0-9]+$/i, "").replace(/(?<!\d)20\d\d[-_.]?\d\d[-_.]?\d\d(?!\d)/g, " ").replace(/[_-]+/g, " ").replace(/\btranscript(?:ion)?\b/gi, " ").replace(/\s+/g, " ").trim();
  return (first ?? plain ?? "").slice(0, 200) || "Call";
}

export async function previewCall({ env }: Pick<Context, "env">, file: File): Promise<Returns<"previewCall">> {
  const { lines, header, guests, directory, externalId } = await open(env, file);
  const speakers = new Map<string, { name: string; lines: number; example: string; email: string | null }>();
  for (const line of lines) {
    const found = speakers.get(line.speaker) ?? { name: line.speaker, lines: 0, example: line.text.slice(0, EXAMPLE), email: line.email ?? emailFor(line.speaker, guests) };
    speakers.set(line.speaker, { ...found, lines: found.lines + 1 });
  }
  const all = [...speakers.values()].map(({ email, ...one }) => ({ ...one, team: directory.isTeamName(one.name) || (email !== null && directory.isInsider({ email, internal: null })), outside: email !== null && !directory.isInsider({ email, internal: null }) }));
  const knowsTeam = all.some(({ team }) => team);
  return {
    title: titleFrom(file.name, header), day: dayIn(file.name) ?? dayIn(header), minutes: minutesOf(lines), lines: lines.length,
    // Once someone from the team is found, the others are probably the customers. A person confirms it either way.
    speakers: all.map(({ team, outside, ...one }) => ({ ...one, customer: team ? false : outside || knowsTeam ? true : null })),
    companies: await suggest(env, directory, [...guests.flatMap(({ email }) => email ?? []), ...lines.flatMap(({ email }) => email ?? [])], [file.name.replace(/[_-]+/g, " "), header, ...speakers.keys()].join("\n"), [...speakers.keys()]),
    already: (await findUpload(env, externalId)) !== null,
  };
}

/** Companies the call may be with: by email address, by a speaker the CRM knows, and by a name in the title. */
async function suggest({ DB }: Env, directory: Directory, emails: readonly string[], text: string, speakers: readonly string[]): Promise<Returns<"previewCall">["companies"]> {
  const outside = emails.filter((email) => !directory.isInsider({ email, internal: null }));
  type Found = { id: string; name: string };
  const [byEmail, byPerson, byName] = await DB.batch<Found>([
    DB.prepare("SELECT id, name FROM companies WHERE id IN (SELECT value FROM json_each(?1)) LIMIT 5").bind(JSON.stringify(directory.companiesOf(outside))),
    DB.prepare(`SELECT DISTINCT c.id, c.name FROM people t JOIN companies c ON c.id = t.company_id WHERE t.is_internal = 0 AND t.name IN (SELECT value FROM json_each(?1)) AND ${OWN_SOURCES} LIMIT 5`).bind(JSON.stringify(speakers.filter((name) => name.includes(" ")))),
    DB.prepare(`SELECT t.id, t.name FROM companies t WHERE length(t.name) > 2 AND instr(lower(?1), lower(t.name)) > 0 AND ${OWN_SOURCES} ORDER BY length(t.name) DESC LIMIT 20`).bind(text.slice(0, 20_000)),
  ]);
  const letters = text.toLowerCase();
  const whole = ({ name }: Found) => { const at = letters.indexOf(name.toLowerCase()); return at >= 0 && !/[\p{L}\p{N}]/u.test(letters[at - 1] ?? " ") && !/[\p{L}\p{N}]/u.test(letters[at + name.length] ?? " "); };
  const all = [
    ...byEmail!.results.map((one) => ({ ...one, why: "An email address in the file" })),
    ...byPerson!.results.map((one) => ({ ...one, why: "A speaker works there" })),
    ...byName!.results.filter(whole).map((one) => ({ ...one, why: "Its name is in the file" })),
  ];
  return [...new Map(all.toReversed().map((one) => [one.id, one])).values()].reverse().slice(0, 5);
}

export type NewUpload = File & { title: string; day: string; companyId: string | null; customers: string[] };

export async function saveUpload(ctx: Context, body: NewUpload, now = new Date()): Promise<Returns<"saveCall">> {
  const { env, db, actor, ipHash } = ctx;
  const workspace = await getWorkspace(db);
  if (!workspace.callsConsentAt) throw new AppError("calls_no_consent");
  if (body.day > localDay(now, workspace.timeZone)) throw new AppError("call_day_future");
  // Nobody types the time of day, so noon stands for it. Today's noon may not have come yet.
  const startedAt = new Date(Math.min(instantOf(body.day, "12:00", workspace.timeZone).getTime(), now.getTime()));
  if (startedAt <= oldest(workspace.transcriptDays, now)) throw new AppError("call_too_old");

  const forgottenBefore = await countForgotten(env);
  const { bytes, lines, guests, directory, externalId } = await open(env, body);
  const already = await findUpload(env, externalId);
  if (already) return { id: already, added: false, asks: false };
  const named = new Set(lines.map(({ speaker }) => speaker));
  if (body.customers.some((name) => !named.has(name))) throw new AppError("call_speakers_changed");
  const kept = leaveOut(directory, guests, body.title, lines);
  if (kept.lines.length === 0) throw new AppError("call_forgotten");

  if (body.companyId && !(await env.DB.prepare("SELECT 1 AS ok FROM companies WHERE id = ?1").bind(body.companyId).first("ok"))) throw new AppError("call_choice_gone");
  const match = body.companyId ? withDeal(body.companyId, await fittingDeals(env, body.companyId, startedAt), CONFIDENCE.person) : { companyId: null, dealId: null, confidence: CONFIDENCE.person };
  const sourceId = await fileSource(ctx);
  const id = newId();
  const fileKey = kept.found ? null : `uploads/${sourceId}/calls/${externalId}`;
  if (fileKey) await env.FILES.put(fileKey, await encryptBytes(env.ENCRYPTION_SECRET, fileKey, bytes));
  const call = { id, externalId, title: kept.title, startedAt, minutes: minutesOf(kept.lines), fileKey, ...match, lines: toRows(directory, guests, kept.lines, new Set(body.customers)) };
  const audit = auditInsert(db, { actorId: actor.id, action: "call.upload", targetKind: "call", targetId: id, result: "ok", ipHash }).toSQL();
  try {
    await env.DB.batch([
      env.DB.prepare("SELECT json(CASE WHEN EXISTS (SELECT 1 FROM sources WHERE id = ?1) AND NOT EXISTS (SELECT 1 FROM jobs WHERE name = ?2) THEN '1' ELSE 'stop' END)").bind(sourceId, deleteLock(sourceId)),
      ...insertCalls(env.DB, sourceId, [call], forgottenBefore),
      env.DB.prepare("UPDATE sources SET status = 'connected', last_ok_at = ?2, updated_at = ?2 WHERE id = ?1").bind(sourceId, now.getTime()),
      env.DB.prepare(audit.sql).bind(...audit.params),
    ]);
  } catch (error) {
    // Undone as a whole. The same file may have come in by another request, and then its copy has to stay.
    if (fileKey && !(await findUpload(env, externalId))) await env.FILES.delete(fileKey);
    if (!(await getWorkspace(db)).callsConsentAt) throw new AppError("calls_no_consent");
    if ((await countForgotten(env)) !== forgottenBefore) throw new AppError("call_changed");
    if ((await db.select({ id: sources.id }).from(sources).where(and(eq(sources.id, sourceId), isDeleting(db, sourceId)))).length > 0) throw new AppError("calls_deleting");
    throw error;
  }
  const saved = (await findUpload(env, externalId)) ?? id;
  return { id: saved, added: saved === id, asks: saved === id && match.confidence === CONFIDENCE.severalDeals };
}

/** The one row that uploaded calls belong to. The first upload adds it. */
async function fileSource({ env, db }: Context): Promise<string> {
  const find = async () => (await db.select({ id: sources.id }).from(sources).where(and(eq(sources.kind, FILE_SOURCE), ne(sources.route, "sample"))))[0]?.id;
  const found = await find();
  if (found) return found;
  try {
    return (await addSource({ env, db }, newId(), FILE_SOURCE, "csv", {}, [])).id;
  } catch (error) {
    const other = await find(); // someone else's first upload, at the same moment
    if (other) return other;
    throw error;
  }
}
