// Emails, calls, meetings and tasks: that they took place. Only the fields named
// here are asked for, and what was written isn't among them. allowed.ts refuses
// the fields that hold it. Notes are left out: most of them are files of their
// own in Salesforce, so a list of them would look complete and not be.
import { instantText, collect, shortText } from "../records.ts";
import { activityRecord, MissingRight, type ActivityKind, type ActivityRecord, type Page, type Reads } from "../types.ts";
import { every, idOf, moment, part, quoted, type Question } from "./ask.ts";
import { NotVisible, type Row, type SalesforceApi } from "./call.ts";
import { shortId } from "./ids.ts";
import { link, refOf, startOf } from "./map.ts";

/** Every ID of a page is named in the next question. */
const PAGE = 200;
type Params = Reads["activity_email.page"]["params"];
type Made = Omit<ActivityRecord, "externalId" | "kind" | "happenedAt"> & { happenedAt: string | null };
type Read = { rows: Row[]; next: string | null };

const isPerson = (id: string | null): id is string => id !== null && /^(?:003|00Q)/.test(id);
const isCompany = (id: string | null): id is string => id?.startsWith("001") ?? false;
const isDeal = (id: string | null): id is string => id?.startsWith("006") ?? false;
/** Each once, and the first stays the first. */
const unique = (ids: (string | null)[]): string[] => [...new Set(ids.filter(isPerson))];

/** null if this Salesforce doesn't have such records, or the user may not see them. */
const ifThere = async <T>(work: Promise<T>): Promise<T | null> => work.catch((error: unknown) => { if (error instanceof NotVisible) return null; throw error; });
const must = <T>(found: T | null): T => { if (found === null) throw new MissingRight(); return found; };

export function activityReads(api: SalesforceApi, zoneOf: () => Promise<string>) {
  const since = (from: string | null) => (from ? [`SystemModstamp >= ${moment(from)}`] : []);

  /** Everyone who took part, if the company lets a task or an event have several people. */
  async function others(what: "Task" | "Event", ids: readonly string[]): Promise<Map<string, string[]>> {
    const rows = ids.length === 0 ? [] : await ifThere(every(api, { fields: [`${what}Id`, "RelationId"], from: `${what}Relation`, where: [`${what}Id IN ${quoted(ids)}`] })) ?? [];
    const found = new Map<string, string[]>();
    for (const row of rows) {
      const id = link(row[`${what}Id`]), who = link(row.RelationId);
      if (id && isPerson(who)) found.set(id, [...(found.get(id) ?? []), who]);
    }
    return found;
  }

  const finish = (kind: ActivityKind, { rows, next }: Read, make: (row: Row) => Made, from: string): Page<ActivityRecord> => {
    const { records, skipped } = collect(rows, activityRecord, (item) => ({ externalId: `${kind}:${shortId(idOf(item as Row))}`, kind, ...make(item as Row) }), refOf);
    // A task is asked for by any of its three dates, and only one of them counts.
    return { records: records.filter((one) => one.happenedAt >= new Date(from).toISOString()), skipped, next };
  };

  const TASK = ["Subject", "Status", "CallType", "CallDisposition", "ActivityDate", "CompletedDateTime", "CreatedDate", "WhoId", "WhatId", "AccountId", "OwnerId"];
  async function tasks(kind: "call" | "task" | "email", { position, from, since: changed }: Params): Promise<Page<ActivityRecord>> {
    const subtype = { call: "Call", task: "Task", email: "Email" }[kind];
    const question: Question = { fields: TASK, from: "Task", where: [
      `TaskSubtype = '${subtype}'`, "IsRecurrence = false", `(ActivityDate >= ${from.slice(0, 10)} OR CompletedDateTime >= ${moment(from)} OR CreatedDate >= ${moment(from)})`,
      // A call that is only planned hasn't taken place.
      ...(kind === "task" ? [] : ["IsClosed = true"]), ...since(changed),
    ] };
    const zone = await zoneOf();
    const read = must(await ifThere(part(api, question, position, PAGE)));
    // With Salesforce's newer emails, each one is there twice: as an email and as a task.
    const twice = new Set(kind !== "email" || read.rows.length === 0 ? [] : (await ifThere(every(api, { fields: ["ActivityId"], from: "EmailMessage", where: [`ActivityId IN ${quoted(read.rows.map(idOf))}`] })) ?? []).map((row) => link(row.ActivityId)));
    const rows = read.rows.filter((row) => !twice.has(shortId(idOf(row))));
    const withThem = await others("Task", rows.map(idOf));
    return finish(kind, { rows, next: read.next }, (row) => ({
      direction: kind !== "call" ? null : row.CallType === "Inbound" ? "in" : row.CallType === "Outbound" ? "out" : null,
      outcome: kind === "call" ? shortText(row.CallDisposition) : kind === "task" ? shortText(row.Status) : null, subject: shortText(row.Subject),
      happenedAt: instantText(row.CompletedDateTime) ?? startOf(row.ActivityDate, zone) ?? instantText(row.CreatedDate),
      ownerExternalId: link(row.OwnerId), ...about(row, withThem.get(shortId(idOf(row)))),
    }), from);
  }

  const about = (row: Row, people: readonly string[] = []) => {
    const what = link(row.WhatId);
    return { companyExternalId: link(row.AccountId) ?? (isCompany(what) ? what : null), dealExternalId: isDeal(what) ? what : null, contactExternalIds: unique([link(row.WhoId), ...people]) };
  };

  async function meetings({ position, from, since: changed }: Params): Promise<Page<ActivityRecord>> {
    const read = must(await ifThere(part(api, { fields: ["Subject", "StartDateTime", "ActivityDate", "IsAllDayEvent", "WhoId", "WhatId", "AccountId", "OwnerId"], from: "Event", where: [
      // The same meeting stands in the calendar of each colleague. A private one is nobody's business.
      "IsChild = false", "IsPrivate = false", "IsRecurrence = false", `(StartDateTime >= ${moment(from)} OR ActivityDate >= ${from.slice(0, 10)})`, ...since(changed),
    ] }, position, PAGE)));
    const zone = await zoneOf();
    const withThem = await others("Event", read.rows.map(idOf));
    return finish("meeting", read, (row) => ({
      direction: null, outcome: null, subject: shortText(row.Subject), happenedAt: row.IsAllDayEvent === true ? startOf(row.ActivityDate, zone) : instantText(row.StartDateTime),
      ownerExternalId: link(row.OwnerId), ...about(row, withThem.get(shortId(idOf(row)))),
    }), from);
  }

  /** The company that each of these people or deals belongs to. */
  async function companiesOf(what: "Contact" | "Opportunity", ids: readonly string[]): Promise<Map<string, string>> {
    const all = [...new Set(ids)], found = new Map<string, string>();
    for (let at = 0; at < all.length; at += PAGE) {
      for (const row of must(await ifThere(every(api, { fields: ["AccountId"], from: what, where: [`Id IN ${quoted(all.slice(at, at + PAGE))}`] })))) {
        const company = link(row.AccountId);
        if (company) found.set(shortId(idOf(row)), company);
      }
    }
    return found;
  }

  async function emails({ position, from, since: changed }: Params): Promise<Page<ActivityRecord> | null> {
    const read = await ifThere(part(api, { fields: ["Subject", "Incoming", "MessageDate", "RelatedToId", "CreatedById"], from: "EmailMessage", where: [
      // Not a draft, and not one about a support case.
      `MessageDate >= ${moment(from)}`, "Status != '5'", "ParentId = null", ...since(changed),
    ] }, position, PAGE));
    if (!read) return null;
    const ids = read.rows.map(idOf);
    const sides = ids.length === 0 ? [] : must(await ifThere(every(api, { fields: ["EmailMessageId", "RelationId", "RelationType"], from: "EmailMessageRelation", where: [`EmailMessageId IN ${quoted(ids)}`, "RelationId != null"] })));
    const sidesOf = new Map<string, Row[]>();
    for (const side of sides) { const id = link(side.EmailMessageId); if (id) sidesOf.set(id, [...(sidesOf.get(id) ?? []), side]); }
    /** Who it came from, or whom it went to, comes first. */
    const partners = (row: Row, first: "FromAddress" | "ToAddress") => (sidesOf.get(shortId(idOf(row))) ?? []).toSorted((a, b) => Number(b.RelationType === first) - Number(a.RelationType === first)).map((side) => link(side.RelationId));
    const [firmOfPerson, firmOfDeal] = await Promise.all([
      companiesOf("Contact", sides.flatMap((side) => { const id = link(side.RelationId); return id?.startsWith("003") ? [id] : []; })),
      companiesOf("Opportunity", read.rows.flatMap((row) => { const id = link(row.RelatedToId); return isDeal(id) ? [id] : []; })),
    ]);
    return finish("email", read, (row) => {
      const incoming = row.Incoming === true, what = link(row.RelatedToId);
      const people = unique(partners(row, incoming ? "FromAddress" : "ToAddress"));
      const colleague = partners(row, incoming ? "ToAddress" : "FromAddress").find((id) => id?.startsWith("005"));
      return {
        direction: incoming ? "in" : "out", outcome: null, subject: shortText(row.Subject), happenedAt: instantText(row.MessageDate), ownerExternalId: colleague ?? link(row.CreatedById),
        companyExternalId: isCompany(what) ? what : firmOfDeal.get(what ?? "") ?? people.map((id) => firmOfPerson.get(id)).find((id) => id !== undefined) ?? null,
        dealExternalId: isDeal(what) ? what : null, contactExternalIds: people,
      };
    }, from);
  }

  return {
    /** First Salesforce's own emails, and then the ones that are only there as a task. */
    "activity_email.page": async (params: Params): Promise<Page<ActivityRecord>> => {
      const { position } = params;
      if (!position?.startsWith("task:")) {
        const page = await emails({ ...params, position: position?.slice("mail:".length) || null });
        if (page) return { ...page, next: page.next ? `mail:${page.next}` : "task:" };
      }
      const page = await tasks("email", { ...params, position: position?.startsWith("task:") ? position.slice("task:".length) || null : null });
      return { ...page, next: page.next && `task:${page.next}` };
    },
    "activity_call.page": (params: Params) => tasks("call", params),
    "activity_task.page": (params: Params) => tasks("task", params),
    "activity_meeting.page": meetings,
  };
}
