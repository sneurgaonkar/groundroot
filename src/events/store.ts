// The people on the lists of an event. They are kept apart from the contacts,
// with names and emails encrypted, and only for as long as an owner says.
import { eq, sql } from "drizzle-orm";
import { aiState } from "../ai/index.ts";
import { mayEdit, type Person } from "../brain/person.ts";
import type { z } from "zod";
import { EVENT_LISTS, LEAST_KEEP, MOST_KEEP, type eventsApi, type EVENT_GROUPS } from "../core/api/events.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { decryptText, emailFingerprint, encryptText } from "../core/crypto.ts";
import { localDay } from "../core/dates.ts";
import { domainOf, FREE_MAIL, ownDomainsOf } from "../core/domains.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import { readYesNo } from "../connectors/csv/values.ts";
import { jsonChunks } from "../db/bulk.ts";
import type { Db } from "../db/index.ts";
import { eventPeople, moduleSettings, outputs, SAMPLE_PREFIX, user, type Json } from "../db/schema.ts";
import { bare } from "../lists/check.ts";
import { campaignOf } from "../lists/store.ts";
import { field, isEmail, readPeople, WHO, whoIn } from "../lists/table.ts";
import { keptId, readEventPeople, readEventSums, type EventPerson, type KeptSums } from "../metrics/index.ts";
import type { MetricsContext } from "../metrics/index.ts";
import { countForgotten, emailPrint, onTheList } from "../your-data/forgotten.ts";

defineErrors({
  event_wrong_channel: { status: 409, what: "This campaign isn't an event.", next: "Edit the campaign, set its channel to Events and webinars, then try again." },
  event_nobody: { status: 400, what: "Nobody in that file has an email we can use, so nothing was added.", next: "Check that the emails stand in a column named Email. Your own team and people who asked to be forgotten are left out." },
});

type List = (typeof EVENT_LISTS)[number];
type Group = (typeof EVENT_GROUPS)[number];
type View = z.output<typeof eventsApi.eventPeople.returns>;
export const EVENTS = "Events";
const SETTING = "event-lists", DAYS = 60, DAY = 86_400_000;

export const eventOnly = async (db: Db, campaignId: string) => {
  const campaign = await campaignOf(db, campaignId);
  if (campaign.channel !== EVENTS) throw new AppError("event_wrong_channel");
  return campaign;
};

export async function keptDays(db: Db): Promise<number> {
  const [row] = await db.select({ days: moduleSettings.recipe }).from(moduleSettings).where(eq(moduleSettings.id, SETTING)).limit(1);
  const days = Number(row?.days ?? DAYS);
  return Number.isInteger(days) && days >= LEAST_KEEP && days <= MOST_KEEP ? days : DAYS;
}
/**
 * Sets the day on which an event's people go: so many days after the event or after the newest list, whichever is later.
 * It reads the setting and the plan in the same step, so it is right after a change of either.
 */
export const setExpiry = (db: Db, campaignId: string) => db.update(eventPeople).set({
  expiresAt: sql`max((select max(created_at) from event_people where campaign_id = ${campaignId}), coalesce((select unixepoch(coalesce(ends_on, starts_on)) * 1000 + ${DAY} from campaigns where id = ${campaignId}), 0))
    + coalesce((select cast(recipe as integer) from module_settings where id = ${SETTING}), ${DAYS}) * ${DAY}`, updatedAt: sql`updated_at`,
}).where(eq(eventPeople.campaignId, campaignId));

export async function keepFor(db: Db, by: Person, days: number): Promise<void> {
  const events = await db.selectDistinct({ id: eventPeople.campaignId }).from(eventPeople);
  await changeIf(db, { no_access: isOwner(db, by.id) }, [
    db.insert(moduleSettings).values({ id: SETTING, enabled: true, recipe: String(days) }).onConflictDoUpdate({ target: moduleSettings.id, set: { recipe: String(days), updatedAt: new Date() } }),
    ...events.map(({ id }) => setExpiry(db, id)),
    auditInsert(db, { actorId: by.id, action: "event.keep", targetKind: "setting", targetId: SETTING, result: "ok", ipHash: by.ipHash }),
  ]);
}

const COLUMNS = [...WHO, field("cameToo", "attended", "came", "checked in", "attendance", "attended webinar", "attended event", "check-in", "showed up")];
const HOLDS: Record<List, { invited: boolean; signedUp: boolean; came: boolean; talked: boolean }> = {
  invited: { invited: true, signedUp: false, came: false, talked: false }, signed_up: { invited: false, signedUp: true, came: false, talked: false },
  came: { invited: false, signedUp: false, came: true, talked: false }, talked: { invited: false, signedUp: false, came: true, talked: true },
};

/** Adds a list. Nobody is in twice, and what an earlier list said about someone stays. */
export async function loadList(env: Env, db: Db, by: Person, campaignId: string, list: string, body: ReadableStream<Uint8Array> | null, now: Date): Promise<{ rows: number; people: number; added: number; skipped: number; own: number }> {
  if (!(EVENT_LISTS as readonly string[]).includes(list)) throw new AppError("not_found");
  await eventOnly(db, campaignId);
  const secret = env.ENCRYPTION_SECRET, isSample = campaignId.startsWith(SAMPLE_PREFIX), before = await countForgotten(env);
  const people = await readPeople(body, COLUMNS), rows = people.rows.filter((row) => !row.total);
  let skipped = 0;
  const wanted = new Map<string, { name: string; company: string; flags: (typeof HOLDS)[List] }>();
  for (const row of rows) {
    const who = whoIn(people, row.cells);
    if (row.fault || !isEmail(who.email)) { skipped++; continue; }
    const flags = { ...HOLDS[list as List] };
    // A list of sign-ups often has a column that says who came. Anything but a yes there is no proof, also on a list of those who came.
    if (people.at.cameToo !== undefined) {
      const said = readYesNo(row.cells[people.at.cameToo] ?? ""), yes = "value" in said && said.value;
      if (list === "signed_up") flags.came = yes;
      else if (list === "came" && !yes) Object.assign(flags, { came: false, signedUp: true });
    }
    const had = wanted.get(who.email);
    wanted.set(who.email, { name: [who.first, who.last].filter(Boolean).join(" ") || had?.name || "", company: who.company || had?.company || "", flags: had ? { invited: had.flags.invited || flags.invited, signedUp: had.flags.signedUp || flags.signedUp, came: had.flags.came || flags.came, talked: had.flags.talked || flags.talked } : flags });
  }
  const prints = new Map(await Promise.all([...wanted.keys()].map(async (email) => [email, await emailPrint(secret, email)] as const)));
  const [forgotten, staff] = await Promise.all([onTheList(env.DB, [...prints.values()]), db.select({ email: user.email }).from(user)]);
  for (const [email, print] of prints) if (forgotten.has(print)) { wanted.delete(email); skipped++; }
  const hashes = new Map(await Promise.all([...wanted.keys()].map(async (email) => [email, await emailFingerprint(secret, email)] as const)));

  // Real and made-up companies never meet.
  const ours = (column: string) => sql.raw(`(${column} glob '${SAMPLE_PREFIX}*') = ${isSample ? 1 : 0}`);
  const domains = [...new Set([...wanted.keys()].map(domainOf))].filter((domain) => !FREE_MAIL.has(domain));
  const [contacts, firms] = await Promise.all([
    db.all<{ hash: string; person: string; company: string | null; internal: number }>(sql`select email_hash as hash, max(id) as person, company_id as company, max(is_internal) as internal from people where email_hash in (select value from json_each(${JSON.stringify([...hashes.values()])})) and ${ours("id")} group by email_hash`),
    [...wanted.values()].some(({ company }) => company) || domains.length > 0 ? db.all<{ id: string; name: string; domain: string | null }>(sql`select id, name, domain from companies where ${ours("id")} order by id`) : [],
  ]);
  const known = new Map(contacts.map((one) => [one.hash, one])), team = ownDomainsOf(staff.map(({ email }) => email));
  const byDomain = new Map(firms.flatMap(({ id, domain }) => (domain ? [[domain.replace(/^www\./, "").toLowerCase(), id] as const] : []))), byName = new Map(firms.map(({ id, name }) => [bare(name), id]));
  let own = 0;
  const adds: unknown[][] = [];
  for (const [email, { name, company, flags }] of wanted) {
    const hash = hashes.get(email)!, contact = known.get(hash), domain = domainOf(email);
    if (contact?.internal || team.has(domain)) { own++; continue; }
    const id = `${isSample ? SAMPLE_PREFIX : ""}${newId()}`;
    const firm = contact?.company ?? (FREE_MAIL.has(domain) ? undefined : byDomain.get(domain)) ?? (bare(company) ? byName.get(bare(company)) : undefined) ?? null;
    adds.push([id, hash, await encryptText(secret, `event-email:${id}`, email), name ? await encryptText(secret, `event-name:${id}`, name) : null, firm, contact?.person ?? null, ...[flags.invited, flags.signedUp, flags.came, flags.talked].map(Number)]);
  }
  if (adds.length === 0) throw new AppError("event_nobody");
  const at = now.getTime();
  await changeIf(db, {
    no_access: mayEdit(db, by), not_found: sql`exists (select 1 from campaigns where id = ${campaignId} and channel = ${EVENTS})`,
    // Someone who was forgotten while the file was read would still be in it.
    upload_again: sql`(select count(*) from forgotten) = ${before}`,
  }, [
    // The columns stand in the order of the table. A row that is here already keeps its name, because that is sealed for its own ID.
    ...[...jsonChunks(adds)].map((chunk) => db.insert(eventPeople).select(sql`select value ->> 0, ${at}, ${at}, ${campaignId}, value ->> 1, value ->> 2, value ->> 3, value ->> 4, value ->> 5, value ->> 6, value ->> 7, value ->> 8, value ->> 9, ${at + DAY} from json_each(${chunk}) where true`)
      .onConflictDoUpdate({ target: [eventPeople.campaignId, eventPeople.emailHash], set: {
        invited: sql`invited or excluded.invited`, signedUp: sql`signed_up or excluded.signed_up`, came: sql`came or excluded.came`, talked: sql`talked or excluded.talked`,
        companyId: sql`coalesce(company_id, excluded.company_id)`, personId: sql`coalesce(excluded.person_id, person_id)`, updatedAt: now,
      } })),
    setExpiry(db, campaignId),
    // Numbers of an older list that is gone say nothing about this one.
    db.delete(outputs).where(eq(outputs.id, keptId(campaignId))),
    auditInsert(db, { actorId: by.id, action: "event.load", targetKind: "campaign", targetId: campaignId, result: "ok", ipHash: by.ipHash }),
  ]);
  const count = await db.$count(eventPeople, sql`id in (select value from json_each(${JSON.stringify(adds.map(([id]) => id))}))`);
  return { rows: rows.length, people: adds.length, added: count, skipped, own };
}

export async function clearEvent(db: Db, by: Person, campaignId: string): Promise<void> {
  await campaignOf(db, campaignId);
  await changeIf(db, { no_access: mayEdit(db, by) }, [
    db.delete(eventPeople).where(eq(eventPeople.campaignId, campaignId)), db.delete(outputs).where(eq(outputs.id, keptId(campaignId))),
    auditInsert(db, { actorId: by.id, action: "event.clear", targetKind: "campaign", targetId: campaignId, result: "ok", ipHash: by.ipHash }),
  ]);
}

/** Runs every few minutes, so that the day an owner set is kept. */
export async function dropOldEvents(ctx: MetricsContext): Promise<void> {
  const { db, now, workspace } = ctx;
  const old = await db.selectDistinct({ id: eventPeople.campaignId }).from(eventPeople).where(sql`${eventPeople.expiresAt} <= ${now.getTime()}`).limit(50);
  for (const { id } of old) {
    // One moment before they go, they still count.
    const [last] = await db.select({ at: sql<number>`max(${eventPeople.expiresAt})` }).from(eventPeople).where(eq(eventPeople.campaignId, id));
    const gone = sql`${eventPeople.campaignId} = ${id} and ${eventPeople.expiresAt} <= ${now.getTime()}`;
    if (last!.at > now.getTime()) { await db.delete(eventPeople).where(gone); continue; }
    const then = new Date(last!.at - 1), sums = await readEventSums({ ...ctx, now: then }, await campaignOf(db, id));
    const body = sums && ({ sums, on: localDay(then, workspace.timeZone) } satisfies KeptSums as unknown as Json);
    await db.batch([
      db.delete(eventPeople).where(gone),
      ...(body ? [db.insert(outputs).values({ id: keptId(id), module: "campaigns", kind: "event_numbers", subjectRef: id, bodyJson: body, sourcesJson: {}, status: "approved" }).onConflictDoUpdate({ target: outputs.id, set: { bodyJson: body, updatedAt: now } })] : []),
    ]);
  }
}

const SHOWN = 200;
const TITLES: Record<Group, string> = { talked: "Talked to you", came: "Came, without a talk you noted", missed: "Signed up, but didn't come" };
export const groupOf = (one: Pick<EventPerson, "signedUp" | "came" | "talked">): Group | null => (one.talked ? "talked" : one.came ? "came" : one.signedUp ? "missed" : null);

export async function readEvent(ctx: MetricsContext & { env: Env }, campaignId: string): Promise<View> {
  const { env, db, now } = ctx;
  const [{ campaign, rows, until, isOver }, days, ai] = await Promise.all([readEventPeople(ctx, campaignId), keptDays(db), aiState(env, db, now)]);
  if (campaign.channel !== EVENTS) throw new AppError("event_wrong_channel");
  const sum = (is: (one: EventPerson) => unknown) => rows.filter(is).length;
  const anyCame = sum((one) => one.came) > 0;
  const day = campaign.endsOn ?? campaign.startsOn;

  const greet = rows.filter((one) => (one.customer || one.openDeal !== null) && !(isOver && !one.came)).toSorted((a, b) => b.signedUp - a.signedUp || Number(b.openDeal !== null) - Number(a.openDeal !== null));
  const groups = (["talked", "came", "missed"] as const).map((id) => ({ id, rows: rows.filter((one) => groupOf(one) === id && one.since === null) }));
  const shown = new Set([...(isOver || anyCame ? [] : greet.slice(0, SHOWN)), ...(anyCame ? groups.flatMap((group) => group.rows.slice(0, SHOWN)) : [])].map(({ id }) => id));
  const sealed = shown.size === 0 ? [] : await db.select({ id: eventPeople.id, email: eventPeople.emailEncrypted, name: eventPeople.nameEncrypted }).from(eventPeople).where(sql`${eventPeople.id} in (select value from json_each(${JSON.stringify([...shown])}))`);
  // A row that an owner had deleted a moment ago isn't here any more, and leaves the page with it.
  const open = new Map(await Promise.all(sealed.map(async ({ id, email, name }) => [id, { email: await decryptText(env.ENCRYPTION_SECRET, `event-email:${id}`, email), name: name && await decryptText(env.ENCRYPTION_SECRET, `event-name:${id}`, name) }] as const)));
  const show = (list: EventPerson[], say: (one: EventPerson) => string) => list.flatMap((one) => { const who = open.get(one.id); return who ? [{ id: one.id, ...who, company: one.company, say: say(one) }] : []; });
  const withOwner = (words: string, owner: string | null) => (owner ? `${words} ${owner} looks after them.` : words);
  const about = (one: EventPerson) => withOwner(one.customer ? "A customer." : one.openDeal !== null ? `Open deal: ${one.openDeal}.` : one.companyId ? "In your CRM." : "Not in your CRM yet.", one.owner);
  const isBefore = !isOver && !anyCame;
  return {
    counts: rows.length === 0 ? null : { invited: sum((one) => one.invited), signedUp: sum((one) => one.signedUp), came: sum((one) => one.came), talked: sum((one) => one.talked) },
    people: rows.length, known: sum((one) => one.companyId !== null), day, isOver, keep: { days, until: until === null ? null : new Date(until).toISOString() }, ai,
    greet: isBefore ? { total: greet.length, rows: show(greet.slice(0, SHOWN), (one) => `${about(one)}${one.signedUp ? " Signed up." : " Invited."}`) } : { total: 0, rows: [] },
    after: anyCame ? groups.map((group) => ({ id: group.id, title: TITLES[group.id], total: group.rows.length, rows: show(group.rows.slice(0, SHOWN), about) })) : null,
  };
}
