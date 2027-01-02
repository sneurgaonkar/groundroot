// Everything that writes a campaign. Each change reads the row, works out what
// is new, and saves it only if nobody else changed the row in between.
import { and, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { z } from "zod";
import { mayEdit, type Person } from "../brain/person.ts";
import { publicAddress } from "../brain/website.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, personExists } from "../core/auth/guard.ts";
import type { campaignPlan, campaignsApi } from "../core/api/campaigns.ts";
import { setExpiry } from "../events/store.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { idFrom, newId } from "../core/ids.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { campaigns, outputs, changes, SAMPLE_PREFIX } from "../db/schema.ts";
import { readCampaignResults } from "../metrics/index.ts";
import { PLACES, TAG, tagOf, type Place } from "./links.ts";

defineErrors({
  campaign_changed: { status: 409, what: "Someone else changed this campaign while you had it open.", next: "Your text is still here. Save again to keep yours, or cancel to see theirs." },
  campaign_moved: { status: 409, what: "This campaign has already moved on, so nothing was changed.", next: "Reload the page to see where it stands." },
  campaign_tag_used: { status: 409, what: "Another campaign already uses this link tag.", next: "Pick another tag. Two campaigns with one tag would share their numbers." },
  campaign_owner: { status: 409, what: "The owner you chose isn't in this workspace any more.", next: "Choose someone else as the owner." },
  campaign_full: { status: 409, what: "This list is as long as it can get.", next: "Remove something you no longer need, then try again." },
  campaign_not_running: { status: 409, what: "This campaign isn't in your ad report's last four weeks any more, or it already has a plan.", next: "Reload the page to see what is there now." },
  change_not_yours: { status: 409, what: "This change came from a tool, so it can't be removed here.", next: "Only changes that someone noted by hand can be removed." },
});

type Row = typeof campaigns.$inferSelect;
type Plan = z.output<typeof campaignPlan>;
export type Status = Row["status"];

/** What most launches need. People add their own and remove what doesn't fit. */
export const FIRST_STEPS = [
  "The landing page is live and says the same as the ad",
  "Every link is tagged and opens the right page",
  "The form works, and a test lead shows up in the CRM",
  "Sales knows it's coming and what to say",
  "The budget and the last day are set in the ad tool",
  "Someone will look at the numbers after the first two days",
] as const;
const MOST_STEPS = 40;
const MOST_LINKS = 100;

/** Which statuses each one can come from. */
const FROM: Record<"running" | "paused" | "ended", readonly Status[]> = { running: ["planned", "paused", "ended"], paused: ["running"], ended: ["running", "paused"] };

const note = (db: Db, by: Person, action: string, targetId: string, targetKind = "campaign") =>
  auditInsert(db, { actorId: by.id, action, targetKind, targetId, result: "ok", ipHash: by.ipHash });
const wrong = (field: string, why: string) => new AppError("bad_input", { [field]: why });
/** A row that belongs to a campaign of the sample goes when the sample goes. */
const idLike = (campaignId: string) => `${campaignId.startsWith(SAMPLE_PREFIX) ? SAMPLE_PREFIX : ""}${newId()}`;
const steps = (texts: readonly string[]) => texts.map((text) => ({ id: newId(), text, done: false }));

/** The tag to save. An empty one is made from the name. */
function readTag(plan: Plan): string {
  const tag = plan.linkTag || tagOf(plan.name);
  if (!tag) throw wrong("linkTag", "Type a tag. We couldn't make one from this name.");
  if (!TAG.test(tag)) throw wrong("linkTag", `Use small letters, digits and "-", without spaces.${tagOf(tag) ? ` For example: ${tagOf(tag)}` : ""}`);
  return tag;
}
function checkDays({ startsOn, endsOn }: Pick<Plan, "startsOn" | "endsOn">): void {
  if (startsOn && endsOn && endsOn < startsOn) throw wrong("endsOn", "The last day is before the first one.");
}
/** One name for two campaigns would share out their numbers by chance, so the second one is refused. */
async function checkNames(db: Db, id: string, { matchRules = [] }: Plan): Promise<string[]> {
  const names = [...new Map(matchRules.map((name) => [tagOf(name), name])).values()];
  if (names.length === 0) return names;
  if (names.some((name) => !tagOf(name))) throw wrong("matchRules", "Each name needs a letter or a digit.");
  const others = await db.select({ id: campaigns.id, name: campaigns.name, linkTag: campaigns.linkTag, matchRules: campaigns.matchRules }).from(campaigns);
  for (const other of others) {
    if (other.id === id || other.id.startsWith(SAMPLE_PREFIX) !== id.startsWith(SAMPLE_PREFIX)) continue;
    const taken = new Set([other.name, other.linkTag ?? "", ...(other.matchRules ?? [])].map(tagOf));
    const twice = names.find((name) => taken.has(tagOf(name)));
    if (twice) throw wrong("matchRules", `"${twice}" already belongs to the campaign "${other.name}".`);
  }
  return names;
}
/** The sample's campaigns and real ones may share a tag: their numbers never mix. */
const tagIsFree = (tag: string, id: string) =>
  sql`not exists (select 1 from ${campaigns} where ${campaigns.linkTag} = ${tag} and ${campaigns.id} <> ${id} and (${campaigns.id} glob ${`${SAMPLE_PREFIX}*`}) = ${id.startsWith(SAMPLE_PREFIX) ? 1 : 0})`;
const checks = (db: Db, by: Person, plan: Plan, tag: string, id: string) => ({
  no_access: mayEdit(db, by),
  ...(plan.ownerId && { campaign_owner: personExists(db, plan.ownerId) }),
  campaign_tag_used: tagIsFree(tag, id),
});

async function find(db: Db, id: string): Promise<Row> {
  const [row] = await db.select().from(campaigns).where(eq(campaigns.id, id)).limit(1);
  if (!row) throw new AppError("not_found");
  return row;
}

/** Always later than the version before it, so two changes in one millisecond still differ. */
const nextVersion = (row: Row) => new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1));
const TRIES = 5;
/** `make` gives the new values, or null when there is nothing left to do. Someone else's change in between means starting over with their row. */
async function change(db: Db, by: Person, id: string, action: string, make: (row: Row) => { set: Partial<Row>; also?: BatchItem<"sqlite">[] } | null): Promise<void> {
  for (let left = TRIES; ; left--) {
    const row = await find(db, id);
    const made = make(row);
    if (!made) return;
    try {
      return await changeIf(db, { no_access: mayEdit(db, by), campaign_changed: sameVersion(row) }, [
        db.update(campaigns).set({ ...made.set, updatedAt: nextVersion(row) }).where(eq(campaigns.id, id)),
        ...(made.also ?? []),
        note(db, by, action, id),
      ]);
    } catch (error) {
      if (left <= 1 || !(error instanceof AppError) || error.code !== "campaign_changed") throw error;
    }
  }
}
const sameVersion = (row: Row) => sql`exists (select 1 from ${campaigns} where ${campaigns.id} = ${row.id} and ${campaigns.updatedAt} = ${row.updatedAt.getTime()})`;

export async function addCampaign(db: Db, by: Person, plan: Plan, { currency }: Workspace): Promise<{ id: string }> {
  checkDays(plan);
  const id = newId();
  const linkTag = readTag(plan), matchRules = await checkNames(db, id, plan);
  await changeIf(db, checks(db, by, plan, linkTag, id), [
    db.insert(campaigns).values({ id, ...plan, matchRules, linkTag, currency, status: "planned", checklistJson: steps(FIRST_STEPS), linksJson: [] }),
    note(db, by, "campaign.add", id),
  ]);
  return { id };
}

export async function editCampaign(db: Db, by: Person, id: string, { seen, ...plan }: Plan & { seen: number }): Promise<void> {
  checkDays(plan);
  const row = await find(db, id);
  const linkTag = readTag(plan);
  const set = { ...plan, linkTag, ...(plan.matchRules && { matchRules: await checkNames(db, id, plan) }) };
  // Lists are compared by what is in them. null and an empty one are the same.
  const same = (a: unknown, b: unknown) => b === undefined || a === b || (Array.isArray(b) && JSON.stringify(a ?? []) === JSON.stringify(b));
  if ((Object.keys(set) as (keyof typeof set)[]).every((key) => same(row[key], set[key]))) return;
  if (linkTag !== row.linkTag && (row.linksJson ?? []).length > 0) throw wrong("linkTag", `The saved links carry "${row.linkTag}". Remove them first, or people who use them would no longer be counted here.`);
  await changeIf(db, { ...checks(db, by, plan, linkTag, id), campaign_changed: sql`${sameVersion(row)} and ${row.updatedAt.getTime()} = ${seen}` }, [
    db.update(campaigns).set({ ...set, updatedAt: nextVersion(row) }).where(eq(campaigns.id, id)),
    // The people of an event go so many days after it, and its day may have moved.
    setExpiry(db, id),
    note(db, by, "campaign.edit", id),
  ]);
}

/** As the weekly review will quote it. */
const happened = (name: string, from: Status, to: Status): string =>
  `"${name}" ${to === "paused" ? "was paused" : to === "ended" ? "ended" : from === "planned" ? "started" : "was started again"}`;

/** The status and the line in the log of changes are saved together, so the weekly review can't miss one or see it twice. */
export async function moveCampaign(db: Db, by: Person, id: string, to: "running" | "paused" | "ended", on: string, today: string): Promise<void> {
  if (on > today) throw wrong("on", "Pick today or an earlier day.");
  await change(db, by, id, "campaign.move", (row) => {
    if (row.status === to) return null;
    if (!FROM[to].includes(row.status)) throw new AppError("campaign_moved");
    if (row.status !== "planned" && row.startsOn && on < row.startsOn) throw wrong("on", "Pick a day on or after the campaign's first day.");
    const dates = to === "ended" ? { endsOn: on }
      : row.status === "planned" ? { startsOn: on, ...(row.endsOn && row.endsOn < on && { endsOn: null }) }
      : row.status === "ended" ? { endsOn: null } : {};
    return { set: { status: to, ...dates }, also: [db.insert(changes).values({ id: idLike(id), happenedOn: on, kind: "campaign", title: happened(row.name, row.status, to), channel: row.channel, origin: "manual" }), setExpiry(db, id)] };
  });
}

/** What it changed while it ran stays in the log of changes: that happened. */
export async function deleteCampaign(db: Db, by: Person, id: string): Promise<void> {
  await find(db, id);
  await changeIf(db, { no_access: mayEdit(db, by) }, [db.delete(outputs).where(and(eq(outputs.module, "campaigns"), eq(outputs.subjectRef, id))), db.delete(campaigns).where(eq(campaigns.id, id)), note(db, by, "campaign.delete", id)]);
}

const OURS = new Set(["utm_source", "utm_medium", "utm_campaign"]);

/** The address with the three tags. Everything else in it stays as it was typed. null if it isn't a public https address. */
export function tagLink(typed: string, place: Place, tag: string): string | null {
  const address = publicAddress(typed);
  if (!address) return null;
  // publicAddress drops what follows "#", which a visitor needs.
  const hash = typed.includes("#") ? typed.slice(typed.indexOf("#")) : "";
  const kept = address.search.slice(1).split("&").filter((part) => part !== "" && !OURS.has(part.split("=")[0]!.toLowerCase()));
  const { source, medium } = PLACES[place];
  address.search = [...kept, `utm_source=${source}`, `utm_medium=${medium}`, `utm_campaign=${tag}`].join("&");
  address.hash = hash;
  return address.href;
}

export const addStep = (db: Db, by: Person, id: string, text: string | null) => change(db, by, id, "campaign.checklist", (row) => {
  const list = row.checklistJson ?? [];
  const more = (text === null ? FIRST_STEPS : [text]).filter((one) => !list.some((step) => step.text === one));
  if (more.length === 0) return null;
  if (list.length + more.length > MOST_STEPS) throw new AppError("campaign_full");
  return { set: { checklistJson: [...list, ...steps(more)] } };
});
export const tickStep = (db: Db, by: Person, id: string, step: string, done: boolean) => change(db, by, id, "campaign.checklist", (row) => {
  const found = row.checklistJson?.find((one) => one.id === step);
  if (!found) throw new AppError("not_found");
  return found.done === done ? null : { set: { checklistJson: row.checklistJson!.map((one) => (one === found ? { ...one, done } : one)) } };
});
export const removeStep = (db: Db, by: Person, id: string, step: string) => change(db, by, id, "campaign.checklist", (row) =>
  row.checklistJson?.some((one) => one.id === step) ? { set: { checklistJson: row.checklistJson.filter((one) => one.id !== step) } } : null);

export async function addLink(db: Db, by: Person, id: string, address: string, place: Place): Promise<{ url: string }> {
  let url = "";
  await change(db, by, id, "campaign.link", (row) => {
    const linkTag = row.linkTag ?? tagOf(row.name);
    if (!linkTag) throw wrong("address", "This campaign has no link tag yet. Edit the campaign and give it one first.");
    const made = tagLink(address, place, linkTag);
    if (!made) throw wrong("address", "Enter the full address of a public page that starts with https, such as https://quillmere.example/demo.");
    url = made;
    const list = row.linksJson ?? [];
    if (list.some((one) => one.url === made)) return null;
    if (list.length >= MOST_LINKS) throw new AppError("campaign_full");
    return { set: { linkTag, linksJson: [...list, { id: newId(), label: PLACES[place].label, url: made }] } };
  });
  return { url };
}
export const removeLink = (db: Db, by: Person, id: string, link: string) => change(db, by, id, "campaign.link", (row) =>
  row.linksJson?.some((one) => one.id === link) ? { set: { linksJson: row.linksJson.filter((one) => one.id !== link) } } : null);

/** A campaign the ad tool already runs. It gets no line in the log of changes, because nothing changed today. */
export async function adoptCampaign(db: Db, by: Person, asked: { label: string; platform: string }, workspace: Workspace, now: Date): Promise<{ id: string }> {
  const planned = await db.select().from(campaigns);
  const { unplanned } = await readCampaignResults({ db, workspace, now }, planned);
  const found = unplanned.find((one) => one.label === asked.label && one.platform === asked.platform);
  const ids = await Promise.all(["", SAMPLE_PREFIX].map((prefix) => idFrom(`${prefix}ad_`, asked.platform, asked.label)));
  const known = planned.find((row) => ids.includes(row.id));
  if (known) return { id: known.id };
  if (!found) throw new AppError("campaign_not_running");
  const id = ids[found.sample ? 1 : 0]!;
  const linkTag = TAG.test(found.label) ? found.label : tagOf(found.label) || null;
  await changeIf(db, { no_access: mayEdit(db, by) }, [
    db.insert(campaigns).values({ id, name: found.label.slice(0, 100), channel: found.channel, startsOn: found.firstDay, currency: found.currency, linkTag, status: "running", checklistJson: [], linksJson: [] }),
    note(db, by, "campaign.add", id),
  ]);
  return { id };
}

export async function logChange(db: Db, by: Person, input: z.output<typeof campaignsApi.logChange.body>, today: string): Promise<{ id: string }> {
  if (input.happenedOn > today) throw wrong("happenedOn", "Pick today or an earlier day. A plan for later belongs in a campaign.");
  const id = await idFrom("note_", input.kind, input.title, input.happenedOn, input.channel);
  const [known] = await db.select({ id: changes.id }).from(changes).where(eq(changes.id, id)).limit(1);
  if (known) return { id };
  await changeIf(db, { no_access: mayEdit(db, by) }, [db.insert(changes).values({ id, ...input, origin: "manual" }), note(db, by, "change.log", id, "change")]);
  return { id };
}

export async function removeChange(db: Db, by: Person, id: string): Promise<void> {
  const [row] = await db.select({ origin: changes.origin }).from(changes).where(eq(changes.id, id)).limit(1);
  if (!row) return; // Someone else, or the same click twice.
  if (row.origin !== "manual") throw new AppError("change_not_yours");
  await changeIf(db, { no_access: mayEdit(db, by) }, [db.delete(changes).where(and(eq(changes.id, id), eq(changes.origin, "manual"))), note(db, by, "change.remove", id, "change")]);
}
