// Only for tests: a small CRM with activity, and the people who use it.
import { env } from "cloudflare:workers";
import { emailFingerprint } from "../core/crypto.ts";
import { openDb } from "../db/index.ts";
import { activities, calls, companies, deals, leads, meetings, owners, people, sources, syncCursors, user, workspace } from "../db/schema.ts";
import type { Role } from "../core/http.ts";
import type { ListContext } from "./list.ts";

export const db = openDb(env);
/** A Wednesday, in the middle of the day. */
export const NOW = new Date("2027-03-10T16:00:00Z");
export const ZONE = "America/New_York";
/** "03-05 14:00" in New York, where it is winter until March 14, and so five hours behind UTC. */
export const at = (text: string): Date => new Date(`2027-${text.replace(" ", "T")}:00-05:00`);
const hash = (name: string) => emailFingerprint(env.ENCRYPTION_SECRET, `${name}@quillmere.example`);

/** Four people here, three of them with a role each, and two owners in the CRM who are known by their email. */
export async function addTeam(): Promise<void> {
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts", timeZone: ZONE });
  for (const role of ["owner", "editor", "reader"] as const) await db.insert(user).values({ id: `person-${role}`, name: `Mock ${role}`, email: `${role}@quillmere.example`, role });
  await db.insert(user).values({ id: "person-new", name: "Mock newcomer", email: "new@quillmere.example", role: "editor" });
  await db.insert(sources).values([
    { id: "crm", kind: "hubspot", route: "direct", label: "HubSpot", status: "connected", allowedActions: [], activityKinds: ["email", "call", "meeting"], lastOkAt: NOW },
    { id: "cal", kind: "google_calendar", route: "direct", label: "Calendar", status: "connected", allowedActions: [], lastOkAt: NOW },
  ]);
  await read(NOW);
  await db.insert(owners).values([
    { ...of("ed"), name: "Ed Mock", emailHash: await hash("editor") }, { ...of("rea"), name: "Rea Mock", emailHash: await hash("reader") }, { ...of("zoe"), name: "Zoe Mock", emailHash: await hash("nobody-here") },
  ]);
}
const of = (id: string, sourceId = "crm") => ({ id, sourceId, externalId: id });
/** Up to when the CRM told everything. */
export const read = async (through: Date) => {
  for (const kind of ["email", "call", "meeting"]) await db.insert(syncCursors).values({ id: `cursor-${kind}`, sourceId: "crm", object: `activity_${kind}`, updatedThrough: through }).onConflictDoUpdate({ target: syncCursors.id, set: { updatedThrough: through } });
};

/** A company with one contact and one open deal, all three under the same name. */
export async function addCompany(name: string, more: { owner?: string | null; domain?: string; deal?: Partial<typeof deals.$inferInsert> | false; created?: Date } = {}): Promise<void> {
  await db.insert(companies).values({ ...of(`c-${name}`), name: `${name} Clinic`, domain: more.domain ?? `${name}.example` });
  await addPerson(name, `c-${name}`);
  if (more.deal !== false) await addDeal(name, { companyId: `c-${name}`, ownerId: more.owner === undefined ? "ed" : more.owner, createdOn: more.created ?? at("01-04 09:00"), ...more.deal });
}
export const addPerson = (name: string, companyId: string | null, more: Partial<typeof people.$inferInsert> = {}) => db.insert(people).values({ ...of(`p-${name}`), companyId, name: `${name} contact`, emailHash: `hash-${name}`, ...more });
/** Someone who is new in the CRM, without a company unless told otherwise. */
export async function addLead(name: string, when: string, { companyId = null, ...more }: Partial<typeof leads.$inferInsert> = {}): Promise<void> {
  await addPerson(name, companyId);
  await db.insert(leads).values({ ...of(`p-${name}`), companyId, source: "Website", createdOn: at(when), ...more });
}
export const addDeal = (name: string, more: Partial<typeof deals.$inferInsert>) => db.insert(deals).values({ ...of(`d-${name}`), name: `${name} deal`, stage: "Proposal", createdOn: at("01-04 09:00"), isOpen: true, isWon: false, ...more });

type Activity = typeof activities.$inferInsert;
let count = 0;
/** Something in the CRM with this customer. */
export async function add(kind: Activity["kind"], when: string, name: string, more: Partial<Activity> = {}): Promise<string> {
  const id = `a${++count}`;
  await db.insert(activities).values({ ...of(id), kind, direction: kind === "email" ? "out" : null, happenedAt: at(when), ownerId: "ed", companyId: `c-${name}`, dealId: `d-${name}`, personId: `p-${name}`, subject: "About the plan", ...more });
  return id;
}
/** Something in a calendar. */
export const addToCalendar = (id: string, when: string, guests: string[], more: Partial<typeof meetings.$inferInsert> = {}) =>
  db.insert(meetings).values({ ...of(id, "cal"), companyId: null, startsAt: at(when), title: "Planning", guestsHashJson: guests.map((name) => `hash-${name}`), ...more });
export const addCall = (id: string, when: string, more: Partial<typeof calls.$inferInsert>) => db.insert(calls).values({ ...of(id), title: "Call", startedAt: at(when), ...more });

export const as = async (role: Role, { now = NOW, id = `person-${role}` } = {}): Promise<ListContext> => ({ env, db, workspace: (await db.select().from(workspace))[0]!, now, person: { id, role, ipHash: "ip" } });
