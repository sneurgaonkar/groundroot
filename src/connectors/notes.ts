// Posts Groundroot's own notes to the team's chat: Slack, Microsoft Teams, or
// both. Each tool gets a note once, also when whoever sends it tries again
// because the other tool didn't take it. At the end, a note to a Slack channel
// or a teammate that an automation names, with another token.
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { CHAT_TOOLS, type ChatTool } from "../core/chat.ts";
import { AppError } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { attempts, sources } from "../db/schema.ts";
import { openSettings } from "./settings.ts";
import { fullMember, noteChannels, noteToChannel, noteToPerson } from "./slack-channels/send-note.ts";
import { postMessage, STOPS_NOTES } from "./slack/index.ts";
import { postToTeams, STOPS_TEAMS } from "./teams/index.ts";
import { TryAgain, type Choice, type SourceRow } from "./types.ts";

const POST: Record<ChatTool, { post: (address: string | undefined, text: string) => Promise<void>; stops: readonly string[] }> = {
  slack: { post: postMessage, stops: STOPS_NOTES }, teams: { post: postToTeams, stops: STOPS_TEAMS },
};
const connected = and(inArray(sources.kind, CHAT_TOOLS), eq(sources.route, "direct"), eq(sources.status, "connected"));

/** The chat tools that notes go to right now. */
export async function connectedChat(db: Db): Promise<ChatTool[]> {
  const rows = await db.selectDistinct({ kind: sources.kind }).from(sources).where(connected);
  return CHAT_TOOLS.filter((kind) => rows.some((row) => row.kind === kind));
}

/** What a tool already took, by the note's own name. It holds IDs and no text. See forgetOldTries for how long it stays. */
const receipt = (note: string, kind: string) => `note:${note}:${kind}`;
/** Did any tool take this note already? */
export async function wasTaken(db: Db, note: string): Promise<boolean> {
  const [row] = await db.select({ key: attempts.key }).from(attempts).where(inArray(attempts.key, CHAT_TOOLS.map((kind) => receipt(note, kind)))).limit(1);
  return row !== undefined;
}

export type NoteOptions = {
  /** A name for this note, for a sender that tries again. Whoever took it already is left out then. Without one, every call posts. */
  note?: string;
  /** Only to this connection, such as for a test note. */
  only?: string;
  /** Only to this tool, if it is connected. */
  tool?: ChatTool;
};

/**
 * Returns false if no chat is connected. If a tool didn't take the note, the others still get it, and then this
 * throws. A tool that gave no answer in time may have the note: that is thrown only if nothing else went wrong, and
 * otherwise it counts as taken, so that trying again for the other tool doesn't post it there twice.
 */
export async function postNote({ env, db }: { env: Env; db: Db }, text: string, { note, only, tool }: NoteOptions = {}): Promise<boolean> {
  const rows = await db.select().from(sources).where(and(connected, only === undefined ? undefined : eq(sources.id, only), tool && eq(sources.kind, tool))).limit(CHAT_TOOLS.length);
  if (rows.length === 0) return false;
  const took = note === undefined ? [] : (await db.select({ key: attempts.key }).from(attempts).where(inArray(attempts.key, rows.map(({ kind }) => receipt(note, kind))))).map(({ key }) => key);
  const waiting = note === undefined ? rows : rows.filter(({ kind }) => !took.includes(receipt(note, kind)));
  const keep = async (kind: string) => { if (note !== undefined) await db.insert(attempts).values({ key: receipt(note, kind), windowStart: new Date(), times: 1 }); };
  const failures = await Promise.all(waiting.map(async (source) => {
    try {
      await postTo(env, db, source, text);
      await keep(source.kind);
      return null;
    } catch (error) {
      return { kind: source.kind, error };
    }
  }));
  const failed = failures.filter((one) => one !== null);
  const late = (error: unknown) => error instanceof TryAgain && error.code === "tool_timeout";
  const sure = failed.find(({ error }) => !late(error));
  if (sure) for (const { kind, error } of failed) if (late(error)) await keep(kind);
  if (failed.length > 0) throw (sure ?? failed[0]!).error;
  return true;
}

async function postTo(env: Env, db: Db, source: SourceRow, text: string): Promise<void> {
  const { post, stops } = POST[source.kind as ChatTool];
  try {
    await post((await openSettings(env, source)).key, text);
  } catch (error) {
    // Nothing else checks on the chat, so this is where the page learns that notes have stopped. Unless someone has just saved a new address.
    if (error instanceof AppError && stops.includes(error.code)) {
      await db.update(sources).set({ status: "needs_attention" }).where(and(eq(sources.id, source.id), eq(sources.secretEncrypted, source.secretEncrypted ?? "")));
    }
    throw error;
  }
}

// --- A channel or a person of your choice ---

const withApp = and(eq(sources.kind, "slack_channels"), eq(sources.route, "direct"), isNotNull(sources.secretEncrypted));
/** Is there a Slack app that may write to a channel or a person? Its token works for that before any channel is picked to be read, too. */
export async function canPickPlace(db: Db): Promise<boolean> {
  const [row] = await db.select({ id: sources.id }).from(sources).where(withApp).limit(1);
  return row !== undefined;
}
async function appKey({ env, db }: { env: Env; db: Db }): Promise<string> {
  const [source] = await db.select().from(sources).where(withApp).limit(1);
  const settings = source && await openSettings(env, source);
  const key = settings?.key ?? settings?.waiting?.key;
  if (!key) throw new AppError("slack_note_off");
  return key;
}
type Where = { env: Env; db: Db };
/** The channels to pick from. */
export const channelsForNotes = async (where: Where): Promise<Choice[]> => noteChannels(await appKey(where));
/** Throws, with what to do, when a note to this teammate would be refused. It sends them nothing. */
export const checkTeammate = async (where: Where, email: string): Promise<void> => void await fullMember(await appKey(where), email);
/** Both look first at who would get it, every time. Neither tries again by itself. */
export const postToChannel = async (where: Where, channel: string, text: string): Promise<void> => noteToChannel(await appKey(where), channel, text);
export const postToTeammate = async (where: Where, email: string, text: string): Promise<void> => noteToPerson(await appKey(where), email, text);
