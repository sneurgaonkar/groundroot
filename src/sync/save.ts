// Turns the records a connector gives into rows. Saving the same page twice
// leaves the same rows. sample/generate.ts writes deal history in the same way,
// because the Numbers page reads both.
import { saveMessages } from "../current/messages.ts";
import { matchCompanies, outsiders } from "../connectors/company-match.ts";
import { isActivity, type ActivityRecord, type CompanyRecord, type ContactRecord, type DayRecord, type DealRecord, type FormRecord, type InvoiceRecord, type SubscriptionRecord, type MeetingRecord, type MessageRecord, type ObjectName, type OwnerRecord, type Page, type LinkRecord, type PipelineRecord, type SearchRecord, type SettingRecord, type SignupRecord, type TicketRecord } from "../connectors/types.ts";
import { AppError } from "../core/errors.ts";
import { emailFingerprint, encryptText, fingerprint } from "../core/crypto.ts";
import { domainOf } from "../core/domains.ts";
import { newId } from "../core/ids.ts";
import { jsonChunks, markSeen, saveKnown, saveRows } from "../db/bulk.ts";
import { activities, companies, dailyMetrics, dealEvents, deals, forms, leads, meetings, owners, people, pipelines, settingsSnapshots, stages } from "../db/schema.ts";
import { openDb } from "../db/index.ts";
import { markDeals } from "../metrics/left-out.ts";
import { saveTickets } from "./tickets.ts";
import { saveSignups } from "../signups/save.ts";
import { guardActivity, guardContacts, guardGuests, guardNames, guardOwners, guardWords } from "../your-data/forgotten.ts";
import { saveDealPeople, movePeople } from "./deal-people.ts";
import { ownersByName } from "./owner-names.ts";
import { saveInvoices, saveSubscriptions } from "./revenue.ts";
import { saveLinks, saveSearches } from "./searches.ts";
import { newNames, renameStages } from "./rename.ts";

export type SaveContext = { env: Pick<Env, "DB" | "ENCRYPTION_SECRET">; sourceId: string; /** The source's kind. */ tool: string; now: Date; /** Email domains of the workspace's own team. */ ownDomains: ReadonlySet<string>; /** The saved records came by another route, which may word the same thing differently. */ rerouted: boolean };

/** If a record comes twice in one page, the last one counts. */
const once = <T>(records: readonly T[], idOf: (record: T) => string): T[] => [...new Map(records.map((record) => [idOf(record), record])).values()];

/** The statements that save a page. They run in one batch with the new position. */
export async function savePage(context: SaveContext, object: ObjectName, records: readonly unknown[], { settings = [], days = [] }: Pick<Page<unknown>, "settings" | "days"> = {}): Promise<D1PreparedStatement[]> {
  if (records.length === 0) return [...saveSettings(context, settings), ...saveDays(context, days)];
  if (isActivity(object)) return saveActivity(context, records as ActivityRecord[]);
  switch (object) {
    case "pipelines": return savePipelines(context, records as PipelineRecord[]);
    case "owners": return saveOwners(context, records as OwnerRecord[]);
    case "forms": return saveForms(context, records as FormRecord[]);
    case "companies": return saveCompanies(context, records as CompanyRecord[]);
    case "contacts": return saveContacts(context, records as ContactRecord[]);
    case "deals": return saveDeals(context, records as DealRecord[]);
    case "days": return [...saveDays(context, records as DayRecord[]), ...saveSettings(context, settings)];
    case "searches": return saveSearches(context, records as SearchRecord[]);
    case "links": return saveLinks(context, records as LinkRecord[]);
    case "meetings": return saveMeetings(context, records as MeetingRecord[]);
    case "messages": return saveMessages(context.env, context.sourceId, records as MessageRecord[], context.now);
    case "signups": return [...await saveSignups(context, records as SignupRecord[]), ...saveDays(context, days)];
    case "tickets": return saveTickets(context, records as TicketRecord[]);
    case "subscriptions": return saveSubscriptions(context, records as SubscriptionRecord[]);
    case "invoices": return saveInvoices(context, records as InvoiceRecord[]);
    case "events": return saveDays(context, records as DayRecord[]);
    // A call can still turn out to be nobody's customer, so run.ts saves calls with src/calls/save.ts.
    case "calls": throw new AppError("internal");
  }
}

const synced = ({ sourceId, now }: SaveContext, externalId: string, id = newId()) => ({ id, sourceId, externalId, updatedAt: now });

async function saveCompanies(context: SaveContext, records: CompanyRecord[]): Promise<D1PreparedStatement[]> {
  const all = once(records, (one) => one.externalId), { refOf, save } = await ownersByName(context, all);
  const rows = all.map((one) => ({
    ...synced(context, one.externalId), name: one.name, domain: one.domain, employees: one.employees, segment: one.segment,
    ownerId: refOf(one), region: one.region, contractStartsOn: one.contractStartsOn, renewsOn: one.renewsOn, extraJson: one.extra,
  }));
  const ids = rows.map((row) => row.externalId);
  return [
    ...save, ...markSeen(context.env.DB, companies, context.sourceId, ids, context.now), ...saveKnown(context.env.DB, companies, rows, { links: { ownerId: owners } }),
    ...(await guardNames(context.env, context.tool, "companies", context.sourceId, ids)), ...(await guardWords(context.env, context.tool, "companies", context.sourceId, ids)),
  ];
}

/** One that is new under a name we knew is the same pipeline or stage, so its deals and their history get the new name too. */
async function savePipelines(context: SaveContext, records: PipelineRecord[]): Promise<D1PreparedStatement[]> {
  const { env: { DB }, sourceId, now } = context;
  const all = once(records, (one) => one.externalId);
  const stageRows = once(all.flatMap(({ externalId: pipelineId, stages: of, isActive }) => of.map((one) => ({ ...one, pipelineId, isActive: isActive && one.isActive }))), (one) => one.externalId);
  const [ids, stageIds] = [all, stageRows].map((rows) => rows.map((one) => one.externalId)) as [string[], string[]];
  return [
    ...renameStages(DB, await newNames(DB, sourceId, stageRows)),
    ...markSeen(DB, pipelines, sourceId, ids, now), ...saveRows(DB, pipelines, all.map(({ stages: _stages, externalId, ...one }) => ({ ...synced(context, externalId), ...one }))),
    ...markSeen(DB, stages, sourceId, stageIds, now), ...saveRows(DB, stages, stageRows.map(({ externalId, ...one }) => ({ ...synced(context, externalId), ...one })), { links: { pipelineId: pipelines } }),
    // The name of a stage that was deleted still stands in old deals.
    DB.prepare("UPDATE stages SET is_active = 0 WHERE source_id = ?1 AND is_active = 1 AND external_id NOT IN (SELECT value FROM json_each(?3)) AND pipeline_id IN (SELECT id FROM pipelines WHERE source_id = ?1 AND external_id IN (SELECT value FROM json_each(?2)))")
      .bind(sourceId, JSON.stringify(ids), JSON.stringify(stageIds)),
  ];
}

async function saveOwners(context: SaveContext, records: OwnerRecord[]): Promise<D1PreparedStatement[]> {
  const { env, sourceId, now, tool } = context;
  const all = once(records, (one) => one.externalId);
  const rows = await Promise.all(all.map(async ({ externalId, name, email, isActive }) => ({ ...synced(context, externalId), name, emailHash: email && await emailFingerprint(env.ENCRYPTION_SECRET, email), isActive })));
  return [
    ...markSeen(env.DB, owners, sourceId, all.map((one) => one.externalId), now), ...saveRows(env.DB, owners, rows), ...(await guardOwners(env, tool, sourceId, all)),
    // From here on the tool says who owns what, and no longer a file with only their names.
    env.DB.prepare("UPDATE owners SET is_active = 0 WHERE source_id = ?1 AND is_active = 1 AND external_id GLOB 'name:*'").bind(sourceId),
  ];
}

function saveForms(context: SaveContext, records: FormRecord[]): D1PreparedStatement[] {
  const rows = once(records, (one) => one.externalId).map(({ externalId, ...one }) => ({ ...synced(context, externalId), ...one }));
  return [...markSeen(context.env.DB, forms, context.sourceId, rows.map((row) => row.externalId), context.now), ...saveRows(context.env.DB, forms, rows)];
}

/** Whoever asked to be forgotten is left out by the caller, as with contacts. */
async function saveActivity(context: SaveContext, records: ActivityRecord[]): Promise<D1PreparedStatement[]> {
  const { env, sourceId, now, tool } = context;
  const all = once(records, (one) => one.externalId);
  const rows = all.map(({ externalId, kind, direction, happenedAt, ownerExternalId, companyExternalId, dealExternalId, contactExternalIds, outcome, subject }) => ({
    ...synced(context, externalId), kind, direction, happenedAt: new Date(happenedAt), ownerId: ownerExternalId, companyId: companyExternalId, dealId: dealExternalId, personId: contactExternalIds[0] ?? null, outcome, subject,
  }));
  const ids = rows.map((row) => row.externalId);
  return [
    ...markSeen(env.DB, activities, sourceId, ids, now), ...saveRows(env.DB, activities, rows, { links: { ownerId: owners, companyId: companies, dealId: deals, personId: people } }),
    ...(await guardNames(env, tool, "activities", sourceId, ids)), ...(await guardActivity(env, tool, sourceId, all)),
  ];
}

/** Whoever asked to be forgotten is left out by the caller. The guard at the end is for someone who asks while this page is being saved. */
async function saveContacts(context: SaveContext, records: ContactRecord[]): Promise<D1PreparedStatement[]> {
  const { env: { DB, ENCRYPTION_SECRET: secret }, sourceId, tool, now, ownDomains } = context;
  const contacts = once(records, (one) => one.externalId);
  const ids = contacts.map((one) => one.externalId);
  const saved = await readSaved<{ external_id: string; id: string; opted_out_at: number | null }>(DB, "SELECT external_id, id, opted_out_at FROM people", sourceId, ids);
  const { refOf, save } = await ownersByName(context, contacts);
  const personRows = await Promise.all(contacts.map(async (one) => {
    const { externalId, name, email, companyExternalId } = one;
    // The encrypted email opens only together with its own row's id, so a known person keeps theirs.
    const row = synced(context, externalId, saved.get(externalId)?.id);
    return {
      ...row, companyId: companyExternalId, name,
      emailHash: email && await emailFingerprint(secret, email),
      emailEncrypted: email && await encryptText(secret, `person:${row.id}`, email),
      isInternal: email !== null && ownDomains.has(domainOf(email)),
      jobTitle: one.jobTitle, ownerId: refOf(one),
      // No tool says since when. So it is the day we first saw it, and it stays that day.
      optedOutAt: one.optedOut === undefined ? undefined : one.optedOut ? new Date(saved.get(externalId)?.opted_out_at ?? now) : null,
    };
  }));
  const leadRows = contacts.map((one) => ({
    ...synced(context, one.externalId), companyId: one.companyExternalId, createdOn: new Date(one.createdAt), qualifiedOn: one.qualifiedAt && new Date(one.qualifiedAt),
    source: one.source, campaign: one.campaign, createdByImport: one.createdByImport,
    personId: one.externalId, ownerId: refOf(one),
  }));
  // A merge makes one contact of several, under a new ID. Its old leads would count the same person again.
  const here = new Set(ids);
  const merged = [...new Set(contacts.flatMap((one) => one.mergedFrom))].filter((id) => !here.has(id));
  // The old people go too, and what they did is theirs under the new ID. The rest of the batch comes first, because the new one may not be there yet.
  const moved = contacts.flatMap((one) => one.mergedFrom.filter((id) => !here.has(id)).map((id) => [id, one.externalId]));
  // Salesforce knows when a lead was converted, and not what a file said before about how good it was or where it came from.
  // Attio and Pipedrive have a place for these only if the company made one.
  const keepIfEmpty = tool === "salesforce" ? ["qualifiedOn", "campaign"] : tool === "attio" || tool === "pipedrive" ? ["qualifiedOn", "campaign", "source"] : [];
  return [
    ...[...jsonChunks(merged)].map((chunk) => DB.prepare("DELETE FROM leads WHERE source_id = ?1 AND external_id IN (SELECT value FROM json_each(?2))").bind(sourceId, chunk)),
    ...save, ...markSeen(DB, people, sourceId, ids, now), ...saveKnown(DB, people, personRows, { links: { companyId: companies, ownerId: owners }, noisy: ["emailEncrypted"] }),
    ...markSeen(DB, leads, sourceId, ids, now), ...saveKnown(DB, leads, leadRows, { links: { companyId: companies, personId: people, ownerId: owners }, keepIfEmpty }),
    ...movePeople(DB, sourceId, moved), ...(await guardWords(context.env, tool, "people", sourceId, ids)),
    ...(await guardContacts(context.env, context.tool, contacts.map(({ externalId, email, mergedFrom }, i) => ({ externalId, email, mergedFrom, ids: [leadRows[i]!.id, ...(saved.has(externalId) ? [] : [personRows[i]!.id])] })))),
  ];
}

type SavedDeal = { external_id: string; stage: string; amount: number | null; close_date: string | null; owner_ref: string | null; owner: string | null; is_open: number; is_won: number; deleted_at: number | null };
type Field = "created" | "stage" | "amount" | "close_date" | "owner";
type Change = { field: Field; oldValue: string | null; newValue: string | null; happenedAt: Date; origin: "crm" | "upload" };

async function saveDeals(context: SaveContext, records: DealRecord[]): Promise<D1PreparedStatement[]> {
  const { env: { DB }, sourceId, tool, now, rerouted } = context;
  const all = await withNames(context, once(records, (one) => one.externalId));
  const ids = all.map((one) => one.externalId);
  const saved = await readSaved<SavedDeal>(DB, "SELECT external_id, stage, amount, close_date, owner_ref, (SELECT o.external_id FROM owners o WHERE o.id = deals.owner_id) AS owner, is_open, is_won, deleted_at FROM deals", sourceId, ids);
  const rows = all.map((one) => ({
    ...synced(context, one.externalId), companyId: one.companyExternalId, name: one.name, ownerRef: one.ownerRef, stage: one.stage, amount: one.amount, currency: one.currency,
    createdOn: new Date(one.createdAt), closedAt: one.closedAt && new Date(one.closedAt), closeDate: one.closeDate, source: one.source, isOpen: one.isOpen, isWon: one.isWon,
    ownerId: one.ownerExternalId ?? null, pipelineId: one.pipelineExternalId ?? null, stageId: one.stageExternalId ?? null, closeReason: one.closeReason, extraJson: one.extra,
  }));
  const eventId = (deal: DealRecord, { field, happenedAt }: Pick<Change, "field" | "happenedAt">) => `${deal.externalId}|${field}|${happenedAt.toISOString()}`;
  const events = all.flatMap((deal) => {
    const changes = deal.history ? [...fromHistory(deal, deal.history, !ownerIsToday(deal) || !saved.get(deal.externalId)?.owner_ref), ...ownerChange(deal, saved.get(deal.externalId), now, rerouted)] : fromComparing(deal, saved.get(deal.externalId), now, rerouted);
    // Two changes of one field in the same moment are one change.
    return once(changes, (one) => `${one.field}|${one.happenedAt.getTime()}`).map((one) => ({ ...synced(context, eventId(deal, one)), dealId: deal.externalId, ...one }));
  });
  // Two stages can get the same name, or a deal can move to the stage of that name in another pipeline. That is no change any more.
  const known = new Set(events.map((one) => one.externalId));
  const noChange = all.flatMap((deal) => (deal.history ?? []).map((one) => eventId(deal, { field: one.field, happenedAt: new Date(one.happenedAt) }))).filter((id) => !known.has(id));
  const removeEvents = (where: string, of: string[]) => [...jsonChunks(of)].map((chunk) =>
    DB.prepare(`DELETE FROM deal_events WHERE ${where} AND deal_id IN (SELECT id FROM deals WHERE source_id = ?1 AND external_id IN (SELECT value FROM json_each(?2)))`).bind(sourceId, chunk));
  return [
    // A deal that is back was never really gone.
    ...removeEvents("field = 'deleted'", ids.filter((id) => saved.get(id)?.deleted_at != null)),
    // What an upload could only guess at gives way to the tool's own history.
    ...removeEvents("origin = 'upload' AND field <> 'owner'", all.filter((one) => one.history && saved.has(one.externalId)).map((one) => one.externalId)),
    ...removeEvents("origin = 'upload' AND field = 'owner'", all.filter((one) => one.history && one.ownerHistory === undefined && saved.has(one.externalId)).map((one) => one.externalId)),
    // Some tools keep changes of the owner only for a while. What we knew of the time before that stays, unless the tool knows the first owner too.
    ...[...jsonChunks(all.flatMap((one) => { const first = one.ownerHistory && saved.has(one.externalId) ? one.history?.find(({ field }) => field === "owner") : undefined; return first ? [[one.externalId, first.happenedAt <= one.createdAt ? 0 : Date.parse(first.happenedAt)]] : []; }))].map((chunk) =>
      DB.prepare("DELETE FROM deal_events WHERE origin = 'upload' AND field = 'owner' AND EXISTS (SELECT 1 FROM json_each(?2) j JOIN deals d ON d.source_id = ?1 AND d.external_id = j.value ->> 0 WHERE d.id = deal_events.deal_id AND deal_events.happened_at >= j.value ->> 1)").bind(sourceId, chunk)),
    ...[...jsonChunks(noChange)].map((chunk) => DB.prepare("DELETE FROM deal_events WHERE source_id = ?1 AND external_id IN (SELECT value FROM json_each(?2))").bind(sourceId, chunk)),
    ...markSeen(DB, deals, sourceId, ids, now), ...saveKnown(DB, deals, rows, {
      links: { companyId: companies, ownerId: owners, pipelineId: pipelines, stageId: stages },
      // Every deal in Salesforce, Attio and Pipedrive has an owner. None here means that the user may not see names, and then the last one we knew stays.
      keepIfEmpty: tool === "salesforce" || tool === "attio" || tool === "pipedrive" ? ["ownerRef"] : [],
    }),
    ...(await guardNames(context.env, context.tool, "deals", sourceId, ids)), ...(await guardWords(context.env, tool, "deals", sourceId, ids)),
    ...saveDealPeople(DB, sourceId, all),
    // Back if it was deleted, and left out if that is what an owner chose.
    ...[...jsonChunks(ids)].map((chunk) => { const { sql, params } = markDeals(openDb(context.env), sourceId, chunk).toSQL(); return DB.prepare(sql).bind(...params); }),
    // A tool may send only the newest part of a long history. Then the first change has no old value, and the saved one is better.
    ...saveRows(DB, dealEvents, events, { links: { dealId: deals }, keepIfEmpty: ["oldValue"] }),
  ];
}

/**
 * Stages and owners are matched by the tool's own ID. Their names are the ones we have now, for today's value and
 * for the whole history, so a new name is never a change. A stage that was deleted at the tool keeps its last name.
 */
async function withNames({ env: { DB }, sourceId }: SaveContext, all: readonly DealRecord[]): Promise<DealRecord[]> {
  const refs = (own: (deal: DealRecord) => string | null | undefined, field: "stage" | "owner") =>
    [...new Set(all.flatMap((deal) => [own(deal), ...(deal.history ?? []).map((one) => (one.field === field ? one.ref : null))]).filter((ref) => ref != null))];
  const stageRefs = refs((deal) => deal.stageExternalId, "stage"), ownerRefs = refs((deal) => deal.ownerExternalId, "owner");
  if (stageRefs.length + ownerRefs.length === 0) return [...all];
  type Named = { external_id: string; name: string | null };
  const [stageNames, ownerNames] = await Promise.all([
    readSaved<Named>(DB, "SELECT external_id, name FROM stages", sourceId, stageRefs), readSaved<Named>(DB, "SELECT external_id, name FROM owners", sourceId, ownerRefs),
  ]);
  const nameOf = (names: Map<string, Named>, ref: string | null | undefined, instead: string | null) => (ref == null ? instead : names.get(ref)?.name ?? instead);
  return all.map((deal) => ({
    ...deal, stage: nameOf(stageNames, deal.stageExternalId, deal.stage)!, ownerRef: nameOf(ownerNames, deal.ownerExternalId, deal.ownerRef),
    history: deal.history && deal.history.map((one) => (one.field === "stage" || one.field === "owner" ? { ...one, value: nameOf(one.field === "stage" ? stageNames : ownerNames, one.ref, one.value) } : one)),
  }));
}

const currentValues = (deal: DealRecord): [Exclude<Field, "created">, string | null][] =>
  [["stage", deal.stage], ["amount", deal.amount === null ? null : String(deal.amount)], ["close_date", deal.closeDate], ["owner", deal.ownerRef]];

const ownerIsToday = (deal: DealRecord): boolean => deal.ownerHistory === false;
/** For a tool that says only who the owner is now: another one than last time is a change. Owners are compared by their ID, so a new name is none. */
function ownerChange(deal: DealRecord, saved: SavedDeal | undefined, now: Date, rerouted: boolean): Change[] {
  if (!ownerIsToday(deal) || rerouted || deal.ownerRef === null || !saved?.owner_ref || saved.owner_ref === deal.ownerRef || (saved.owner !== null && saved.owner === deal.ownerExternalId)) return [];
  return [{ field: "owner", oldValue: saved.owner_ref, newValue: deal.ownerRef, happenedAt: now, origin: "crm" }];
}

/** `ownerToo`: false if what is saved about the owner is more than the tool says. */
function fromHistory(deal: DealRecord, history: NonNullable<DealRecord["history"]>, ownerToo: boolean): Change[] {
  const created = new Date(deal.createdAt);
  // A field the tool has no history for has held its value since the start.
  const start = currentValues(deal).filter(([field]) => (field !== "owner" || ownerToo) && !history.some((one) => one.field === field)).map(([field, value]) => ({ field, value, when: created }));
  const steps = [...start, ...history.map((one) => ({ field: one.field, value: one.value, when: new Date(one.happenedAt) }))].sort((a, b) => a.when.getTime() - b.when.getTime());
  const state = new Map<string, string | null>();
  const changes: Change[] = [{ field: "created", oldValue: null, newValue: null, happenedAt: created, origin: "crm" }];
  for (const { field, value, when } of steps) {
    const before = state.get(field) ?? null;
    if (value !== before) changes.push({ field, oldValue: before, newValue: value, happenedAt: when, origin: "crm" });
    state.set(field, value);
  }
  return changes;
}

/** For a route without history: what is different from the deal we saved last time. */
function fromComparing(deal: DealRecord, saved: SavedDeal | undefined, now: Date, rerouted: boolean): Change[] {
  if (!saved) {
    const created = new Date(deal.createdAt);
    // Of a closed deal we know when it reached its last stage, and that wasn't the day it was created.
    const starts = (field: Field) => (field === "stage" && deal.closedAt ? new Date(deal.closedAt) : created);
    return [
      { field: "created", oldValue: null, newValue: null, happenedAt: created, origin: "upload" },
      ...currentValues(deal).filter(([, value]) => value !== null).map(([field, value]): Change => ({ field, oldValue: null, newValue: value, happenedAt: starts(field), origin: "upload" })),
    ];
  }
  const before = { stage: saved.stage, amount: saved.amount === null ? null : String(saved.amount), close_date: saved.close_date, owner: saved.owner_ref };
  const sameState = deal.isOpen === (saved.is_open === 1) && deal.isWon === (saved.is_won === 1);
  const isNews = (field: Field): boolean => {
    // An owner we didn't know before isn't a change of owner.
    if (field === "owner") return before.owner !== null && !rerouted;
    // One route gives a stage's id and another its label. Only a deal that opened, closed or was won surely moved.
    return field !== "stage" || !rerouted || !sameState;
  };
  return currentValues(deal).filter(([field, value]) => value !== before[field] && isNews(field)).map(([field, value]) => ({ field, oldValue: before[field], newValue: value, happenedAt: now, origin: "upload" }));
}

function saveDays(context: SaveContext, records: readonly DayRecord[]): D1PreparedStatement[] {
  const rows = once(records.map((one) => {
    const dimensions = Object.entries(one.dimensions).sort(([a], [b]) => (a < b ? -1 : 1));
    return {
      ...synced(context, JSON.stringify([one.day, one.source, one.metric, ...dimensions.flat()])),
      day: one.day, source: one.source, metric: one.metric, dimensionsJson: Object.fromEntries(dimensions), value: one.value, isFinal: one.isFinal,
    };
  }), (row) => row.externalId);
  return [...markSeen(context.env.DB, dailyMetrics, context.sourceId, rows.map((row) => row.externalId), context.now), ...saveRows(context.env.DB, dailyMetrics, rows)];
}

/** Kept day by day and never removed by a later sync, because only two different days show a change. The reference starts with the platform, and src/metrics/settings.ts reads it from there. */
function saveSettings(context: SaveContext, records: readonly SettingRecord[]): D1PreparedStatement[] {
  const rows = once(records.map(({ day, source, campaignId, name, status, budget, currency }) => {
    const campaignRef = `${source}|${campaignId}`;
    return { ...synced(context, JSON.stringify([day, campaignRef])), day, campaignRef, name, status, budget, currency: budget === null ? null : currency };
  }), (row) => row.externalId);
  // A second file on the same day may leave a column out.
  return rows.length === 0 ? [] : saveRows(context.env.DB, settingsSnapshots, rows, { keepIfEmpty: ["status", "budget", "currency"] });
}

/** What a meeting is called while we don't know the company. Its real title could be private, and nothing here would use it. */
export const UNTITLED = "Meeting";

/** Only meetings with someone from outside. A guest is kept as a one-way fingerprint, and never as an address. */
async function saveMeetings(context: SaveContext, records: MeetingRecord[]): Promise<D1PreparedStatement[]> {
  const { env: { DB, ENCRYPTION_SECRET: secret }, sourceId, tool, ownDomains, now } = context;
  const all = once(records, (one) => one.externalId).map((one) => ({ ...one, guests: outsiders(one.guests, ownDomains) })).filter((one) => one.guests.length > 0);
  const companyIds = await matchCompanies(DB, all.map((one) => one.guests), ownDomains);
  const rows = await Promise.all(all.map(async ({ externalId, startsAt, title, guests }, i) => ({
    // A calendar's own ID can hold someone's address.
    ...synced(context, await fingerprint(secret, "meeting", externalId)), companyId: companyIds[i]!, startsAt: new Date(startsAt), title: companyIds[i] ? title : UNTITLED,
    guestsHashJson: await Promise.all(guests.map((email) => emailFingerprint(secret, email))),
  })));
  const ids = rows.map((row) => row.externalId);
  return [
    ...markSeen(DB, meetings, sourceId, ids, now), ...saveRows(DB, meetings, rows),
    ...(await guardNames(context.env, tool, "meetings", sourceId, ids)),
    ...(await guardGuests(context.env, sourceId, all.flatMap(({ guests }, i) => guests.map((email, n) => ({ externalId: ids[i]!, email, hash: rows[i]!.guestsHashJson[n]! }))))),
  ];
}

async function readSaved<T extends { external_id: string }>(db: D1Database, select: string, sourceId: string, ids: string[]): Promise<Map<string, T>> {
  const found = new Map<string, T>();
  for (const chunk of jsonChunks(ids)) {
    const { results } = await db.prepare(`${select} WHERE source_id = ?1 AND external_id IN (SELECT value FROM json_each(?2))`).bind(sourceId, chunk).all<T>();
    for (const row of results) found.set(row.external_id, row);
  }
  return found;
}
