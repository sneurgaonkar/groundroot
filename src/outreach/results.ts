// What the sending tool reports back, as a file. Only fingerprints of emails
// are kept. The same file twice changes nothing.
import { inArray, sql } from "drizzle-orm";
import { mayEdit } from "../brain/person.ts";
import { COLD_EMAIL } from "../core/api/campaigns.ts";
import type { EMAIL_EVENTS } from "../core/api/outreach.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import { emailFingerprint } from "../core/crypto.ts";
import { localDay } from "../core/dates.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import { jsonChunks } from "../db/bulk.ts";
import { dateReader, isNoNumber, readYesNo } from "../connectors/csv/values.ts";
import { emailResults, optOuts, SAMPLE_PREFIX } from "../db/schema.ts";
import { campaignOf } from "../lists/store.ts";
import { field, isEmail, readPeople, WHO, whoIn } from "../lists/table.ts";
import { countForgotten, emailPrint, onTheList } from "../your-data/forgotten.ts";
import { findSeries, type OutreachContext } from "./series.ts";

defineErrors({
  results_no_series: { status: 409, what: "This campaign has no saved emails, so we can't tell which one a result belongs to.", next: "Save the emails first, then load the results." },
  results_no_event: { status: 400, what: "We couldn't find what happened in that file.", next: "It needs a column named Event or Status, or columns named Delivered, Bounced, Replied and Opted out. Name one, and load the file again." },
  results_no_version: { status: 400, what: "You test two versions, and that file doesn't say who got which.", next: "Add the column \"version\" from the people file to your tool's export, and load the file again." },
  results_nothing: { status: 400, what: "No row in that file says that an email was delivered, bounced, answered or opted out of.", next: "Check that it is the export with the results, and not the list of people. Then load it again." },
});

type Event = (typeof EMAIL_EVENTS)[number];
const COLUMNS = [
  WHO[0],
  field("event", "event", "event type", "status", "lead status", "email status", "activity", "result"),
  field("delivered", "delivered", "is delivered", "sent", "email sent"),
  field("bounced", "bounced", "is bounced", "bounce"),
  field("replied", "replied", "is replied", "reply", "replies", "has replied", "responded"),
  field("opted_out", "opted out", "opted_out", "opt out", "unsubscribed", "is unsubscribed", "unsubscribe"),
  field("step", "step", "email step", "sequence step", "email number", "step number"),
  field("version", "version", "variant"),
  field("day", "date", "day", "timestamp", "happened on", "event date", "time", "last activity"),
];
const YES_NO = ["delivered", "bounced", "replied", "opted_out"] as const;
const WORDS: [Event, RegExp][] = [["opted_out", /unsub|opt(?:ed)? ?out|do not contact/], ["bounced", /bounc/], ["replied", /\brepl|\brespon|\binterested|\banswered/], ["delivered", /\bdeliver|\bsent\b/]];

/** "Not delivered" and "no reply" say that something didn't happen. */
export function eventOf(text: string): Event | null {
  const words = text.replace(/([a-z])(?=[A-Z])/g, "$1 ").replace(/[_-]+/g, " ").toLowerCase();
  if (/\bundeliver|\bnot deliver/.test(words)) return "bounced";
  return /\b(?:not|no|never) (?:yet )?(?:sent|repl|respon|bounc|interested|answered)/.test(words) ? null : WORDS.find(([, is]) => is.test(words))?.[0] ?? null;
}
/** Yes, a count, or the time it happened. */
function happened(text: string, isDate: (text: string) => boolean): boolean | null {
  if (text.trim() === "" || isNoNumber(text)) return false;
  const said = readYesNo(text);
  return "value" in said ? said.value : /^\d+$/.test(text.trim()) ? Number(text) > 0 : isDate(text) ? true : null;
}

export async function loadResults(ctx: OutreachContext, campaignId: string, body: ReadableStream<Uint8Array> | null): Promise<{ rows: number; added: number; known: number; skipped: number; optedOut: number }> {
  const { env, db, actor, ipHash, workspace, now } = ctx, secret = env.ENCRYPTION_SECRET;
  const [campaign, found, before] = await Promise.all([campaignOf(db, campaignId), findSeries(ctx, campaignId), countForgotten(env)]);
  if (campaign.channel !== COLD_EMAIL) throw new AppError("outreach_wrong_channel");
  if (!found) throw new AppError("results_no_series");
  const { series } = found.body;
  const people = await readPeople(body, COLUMNS);
  const { at } = people;
  if (at.event === undefined && YES_NO.every((name) => at[name] === undefined)) throw new AppError("results_no_event");
  if (series.other && at.version === undefined) throw new AppError("results_no_version");

  const readDay = dateReader(workspace.timeZone), today = localDay(now, workspace.timeZone);
  const dayOf = (text: string) => { const read = readDay.day(text); return "value" in read ? read.value : null; };
  const rows = people.rows.filter((row) => !row.total);
  const forgotten = await onTheList(env.DB, await Promise.all([...new Set(rows.map((row) => whoIn(people, row.cells).email).filter(isEmail))].map((email) => emailPrint(secret, email))));
  const facts: [hash: string, step: number, version: string, event: Event, day: string | null][] = [];
  let skipped = 0;
  for (const row of rows) {
    const get = (name: string) => (at[name] === undefined ? "" : (row.cells[at[name]] ?? "").trim());
    const { email } = whoIn(people, row.cells);
    const marks = YES_NO.map((name) => [name, happened(get(name), (text) => dayOf(text) !== null)] as const), word = eventOf(get("event"));
    const events = new Set<Event>([...(word ? [word] : []), ...marks.flatMap(([name, yes]) => (yes ? [name] : []))]);
    const step = at.step === undefined ? 1 : Number(/\d+/.exec(get("step"))?.[0] ?? NaN);
    const version = series.other && step === 1 ? get("version").toUpperCase().replace(/^(?:VERSION|VARIANT)\s+/, "") : "A";
    if (row.fault || !isEmail(email) || events.size === 0 || !(step >= 1 && step <= series.emails.length) || (version !== "A" && version !== "B") || forgotten.has(await emailPrint(secret, email))) { skipped++; continue; }
    const day = get("day") ? dayOf(get("day")) : null, hash = await emailFingerprint(secret, email);
    for (const event of events) facts.push([hash, step, version, event, day && day <= today ? day : null]);
  }
  if (facts.length === 0) throw new AppError("results_nothing");

  const isSample = campaignId.startsWith(SAMPLE_PREFIX), idFor = () => `${isSample ? SAMPLE_PREFIX : ""}${newId()}`;
  const unique = [...new Map(facts.map((fact) => [`${fact[0]}|${fact[1]}|${fact[3]}`, fact])).values()].map((fact) => [idFor(), ...fact] as const);
  const out = [...new Set(facts.filter(([, , , event]) => event === "opted_out").map(([hash]) => hash))];
  const at_ = now.getTime();
  await changeIf(db, {
    no_access: mayEdit(db, { id: actor.id, ipHash }), not_found: sql`exists (select 1 from campaigns where id = ${campaignId})`,
    // Someone who was forgotten while the file was read would still be in it.
    upload_again: sql`(select count(*) from forgotten) = ${before}`,
  }, [
    // The columns stand in the order of the table.
    ...[...jsonChunks(unique)].map((chunk) => db.insert(emailResults).select(sql`select value ->> 0, ${at_}, ${at_}, ${campaignId}, value ->> 1, (select max(p.id) from people p where p.email_hash = value ->> 1 and (p.id glob ${`${SAMPLE_PREFIX}*`}) = ${isSample ? 1 : 0}), value ->> 2, value ->> 3, value ->> 4, value ->> 5
      from json_each(${chunk}) where true`).onConflictDoNothing()),
    ...[...jsonChunks(out.map((hash) => [idFor(), hash]))].map((chunk) => db.insert(optOuts).select(sql`select value ->> 0, ${at_}, ${at_}, value ->> 1, 'results', ${at_} from json_each(${chunk}) where true`).onConflictDoNothing()),
    auditInsert(db, { actorId: actor.id, action: "outreach.results", targetKind: "campaign", targetId: campaignId, result: "ok", ipHash }),
  ]);
  const [counted] = await db.select({ added: sql<number>`count(*)` }).from(emailResults).where(inArray(emailResults.id, sql`(select value from json_each(${JSON.stringify(unique.map(([id]) => id))}))`));
  return { rows: rows.length, added: counted!.added, known: unique.length - counted!.added, skipped, optedOut: out.length };
}
