// Where a note goes: the one channel that a chat's address leads to, a Slack
// channel that someone picked, or people of the team in a message only they
// see. Who someone is in the CRM comes from src/followups/people.ts. When it
// isn't clear who should get it, nobody does, and the page says so.
import { eq, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { canPickPlace, channelsForNotes, connectedChat, postNote, postToChannel, postToTeammate } from "../connectors/index.ts";
import { TryAgain } from "../connectors/types.ts";
import type { Place } from "../core/api/automations.ts";
import type { Returns } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { companies, deals, leads, user } from "../db/schema.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { readOwners } from "../followups/people.ts";

export type Where = { env: Env; db: Db };
/** `ref`: "chat", "slack" or "teams", a channel's ID, or someone's ID here. */
export type Receiver = { kind: "channel" | "person"; ref: string };
type Shared = "chat" | "slack" | "teams";
export const isShared = (place: Place): boolean => ["chat", "slack", "teams"].includes(place.to);

/** Everyone who gets it, at least one. Throws, with what to do, when it is nobody. */
export async function receiversOf(where: Where, place: Place, ownerIds: readonly string[], sample = false): Promise<Receiver[]> {
  const people = (ids: readonly string[], code: string): Receiver[] => {
    if (ids.length === 0) throw new AppError(code);
    return [...new Set(ids)].map((ref) => ({ kind: "person", ref }));
  };
  switch (place.to) {
    case "channel": return [{ kind: "channel", ref: place.id }];
    case "person": return people([place.id], "automation_no_person");
    case "role": return people((await where.db.select({ id: user.id }).from(user).where(eq(user.role, place.role)).orderBy(user.createdAt, user.id)).map(({ id }) => id), "automation_no_person");
    case "owner": {
      if (ownerIds.length === 0) throw new AppError("automation_no_owner");
      const { owners } = await readOwners(where, sample);
      return people(owners.flatMap((one) => (one.personId && ownerIds.includes(one.id) ? [one.personId] : [])), "automation_owner_unknown");
    }
    default: return [{ kind: "channel", ref: place.to }];
  }
}

/** Sends it once. Who may get it is checked right before, in the connector. */
export async function deliver(where: Where, { kind, ref }: Receiver, text: string, post: typeof postNote = postNote): Promise<void> {
  if (kind === "person") {
    const [found] = await where.db.select({ email: user.email }).from(user).where(eq(user.id, ref));
    if (!found) throw new AppError("automation_no_person");
    return postToTeammate(where, found.email, text);
  }
  if (!["chat", "slack", "teams"].includes(ref)) return postToChannel(where, ref, text);
  if (!(await post(where, text, (ref as Shared) === "chat" ? {} : { tool: ref as "slack" | "teams" }))) throw new AppError("automation_no_slack");
}

/** What to choose from. Without our Slack app, or when Slack doesn't answer, the rest is still there. */
export async function readPlaces(where: Where): Promise<Returns<"automationPlaces">> {
  const { db } = where;
  const own = (column: SQLiteColumn) => db.selectDistinct({ value: sql<string>`${column}` }).from(column.table).where(sql`${column} <> ''`).orderBy(column).limit(MOST_VALUES);
  const [chats, app, people, fromDeals, fromLeads, industries] = await Promise.all([connectedChat(db), canPickPlace(db), db.select({ id: user.id, name: user.name }).from(user).orderBy(user.name, user.id), own(deals.source), own(leads.source), own(companies.segment)]);
  const rest = { chats, app, people, problem: null, sources: [...new Set([...fromDeals, ...fromLeads].map(({ value }) => value))].sort(), industries: industries.map(({ value }) => value) };
  if (!app) return { ...rest, channels: [] };
  try {
    return { ...rest, channels: await channelsForNotes(where) };
  } catch (error) {
    if (!(error instanceof AppError) && !(error instanceof TryAgain)) throw error;
    const { what, next } = new AppError(error instanceof TryAgain ? "automation_no_list" : error.code);
    return { ...rest, channels: [], problem: { what, next } };
  }
}
const MOST_VALUES = 100;

/** The channel as it is called now, checked again: what a browser sends could name any. Everything else stays as it is. */
export async function checkPlace(where: Where, place: Place): Promise<Place> {
  if (place.to === "channel") {
    const found = (await channelsForNotes(where)).find(({ id }) => id === place.id);
    if (!found) throw new AppError("slack_note_channel");
    return { to: "channel", id: found.id, label: found.label };
  }
  if (place.to === "person" && (await where.db.select({ id: user.id }).from(user).where(eq(user.id, place.id))).length === 0) throw new AppError("automation_no_person");
  return place;
}

/** The code of why something didn't work, for the page. */
export async function whyNot(db: Db, error: unknown): Promise<string> {
  // Without an answer in time, the note may be there or not. It isn't sent twice.
  if (error instanceof TryAgain) return error.code === "tool_timeout" ? "automation_stopped" : "automation_slack_busy";
  if (!(error instanceof AppError)) await recordError(db, codeOf(error), "job:automations");
  return codeOf(error);
}
