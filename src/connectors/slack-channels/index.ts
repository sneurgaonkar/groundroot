// Slack channels: reads the channels that an owner picked and that the owner's
// own Slack app was invited to. It never asks for direct messages. Apart from
// slack/, which only posts: this one has a token, and that one an address.
//
// A channel is read only from the moment its notice was posted. Only sentences
// that `pick` returns leave this file, so the rest of a channel is never saved.
// https://docs.slack.dev/reference/methods/conversations.history
import { z } from "zod";
import { utcRange } from "../../core/dates.ts";
import { AppError } from "../../core/errors.ts";
import { reader } from "../reader.ts";
import { collect, expectShape } from "../records.ts";
import { stateOf } from "../status.ts";
import { messageRecord, type Choice, type Connector, type ConnectionSettings, type MessageRecord, type Page, type Reads, type Skipped } from "../types.ts";
import { askSlack, flag, listChannels, next, nextOf } from "./call.ts";
import { CHANNEL_ID, CHANNEL_NOTICE } from "./notice.ts";

export { tidySlackToken } from "./call.ts";

const ask = askSlack("slack_channels");

/** Finds the sentences worth keeping. src/current/pick.ts makes it from the facts. */
export type Pick = (text: string) => string[];

export const channelsOf = ({ choice }: ConnectionSettings): string[] => choice?.id.split(" ").filter((id) => CHANNEL_ID.test(id)) ?? [];
export const channelChoice = (ids: readonly string[]): Choice => ({ id: ids.join(" "), label: ids.length === 1 ? "1 channel" : `${ids.length} channels` });

/** Posts the one fixed text. Throws TryAgain when nobody can tell whether it arrived, unless Slack only asked us to slow down. */
export async function postChannelNotice(settings: ConnectionSettings, channel: string): Promise<void> {
  if (!channelsOf(settings).includes(channel)) throw new AppError("tool_action_refused");
  await ask(settings.key, "chat.postMessage", { body: { channel, text: CHANNEL_NOTICE, mrkdwn: false, unfurl_links: false, unfurl_media: false } });
}

const history = next.extend({ messages: z.array(z.unknown()) });
const message = z.object({ type: z.literal("message"), subtype: z.string().optional(), bot_id: z.string().optional(), user: z.string().regex(/^[UW][A-Z0-9]{2,30}$/), text: z.string(), ts: z.string().regex(/^\d{10}\.\d{6}$/), thread_ts: z.string().regex(/^\d{10}\.\d{6}$/).optional() });
type Message = z.output<typeof message>;
const PLAIN = [undefined, "thread_broadcast", "file_share", "me_message"];
const person = z.object({ user: z.object({ is_bot: flag, is_stranger: flag, is_restricted: flag, is_ultra_restricted: flag, profile: z.object({ email: z.string().max(254).optional() }).optional() }) });

const address = z.string().regex(/^https:\/\/[a-z0-9.-]+\.slack\.com\/$/);
/** Which channel comes next, the address of this Slack, and Slack's own place in the channel. */
const place = z.tuple([z.number().int().nonnegative(), address, z.string().nullable()]);
const PAGE_SIZE = "200";

async function readMessages(settings: ConnectionSettings, pick: Pick, { position, from, to }: Reads["messages.page"]["params"]): Promise<Page<MessageRecord>> {
  const { key, channels = {} } = settings;
  const ids = channelsOf(settings);
  if (ids.length === 0) throw new AppError("slack_no_channel");
  const [at, home, cursor] = position ? expectShape(place, JSON.parse(position)) : [0, expectShape(z.object({ url: address }), await ask(key, "auth.test")).url, null];
  const id = ids[at];
  if (!id) return { records: [], skipped: [], next: null };
  const go = (more: string | null) => (more ? JSON.stringify([at, home, more]) : at + 1 < ids.length ? JSON.stringify([at + 1, home, null]) : null);
  const leave = (why: string): Page<MessageRecord> => ({ records: [], skipped: [{ ref: `Channel ${at + 1}`, why }], next: go(null) });
  const picked = channels[id];
  if (picked?.notice !== "posted" || !picked.at) return leave("Its notice isn't posted yet, so it isn't read. Post it under Connections.");

  const label = (await listChannels(key)).find((one) => one.id === id)?.label;
  if (!label) return leave("The app isn't in this channel any more, or the channel is archived or shared with another company. So it isn't read, and its sentences are gone from here.");
  const range = utcRange({ from, to }), oldest = Math.max(range.from.getTime(), Date.parse(picked.at));
  const answer = expectShape(history, await ask(key, "conversations.history", { query: { channel: id, oldest: (oldest / 1000).toFixed(6), latest: (range.to.getTime() / 1000).toFixed(6), limit: PAGE_SIZE, ...(cursor && { cursor }) } }));

  const authors = new Map<string, string | null | false>();
  /** Their email, null without one, or false for a program or someone who isn't on the team. */
  const authorOf = async (user: string) => {
    if (!authors.has(user)) {
      const { user: found } = expectShape(person, await ask(key, "users.info", { query: { user } }));
      authors.set(user, found.is_bot || found.is_stranger || found.is_restricted || found.is_ultra_restricted ? false : found.profile?.email ?? null);
    }
    return authors.get(user)!;
  };
  const records: MessageRecord[] = [], skipped: Skipped[] = [];
  for (const raw of answer.messages) {
    const one = message.safeParse(raw).data;
    if (!one || one.bot_id || !PLAIN.includes(one.subtype) || Number(one.ts) * 1000 < oldest) continue; // people joining, programs, or nothing we could use
    const said = pick(plainWords(one.text));
    if (said.length === 0) continue;
    const authorEmail = await authorOf(one.user);
    if (authorEmail === false) continue;
    const read = collect(said, messageRecord, (text) => ({ externalId: `${id}:${one.ts}:${said.indexOf(text as string)}`, channel: label, text, link: linkTo(home, id, one), saidAt: new Date(Number(one.ts) * 1000).toISOString(), authorEmail }), () => "message");
    records.push(...read.records);
    skipped.push(...read.skipped);
  }
  return { records, skipped, next: go(nextOf(answer)) };
}

const linkTo = (home: string, channel: string, { ts, thread_ts }: Message): string =>
  `${home}archives/${channel}/p${ts.replace(".", "")}${thread_ts && thread_ts !== ts ? `?thread_ts=${thread_ts}&cid=${channel}` : ""}`;

/** Slack writes links, people and channels as <...>. People become "someone", because a name has no use here. */
function unmarked(inside: string): string {
  const [target = "", label = ""] = inside.split("|", 2);
  return target.startsWith("@") ? "someone" : target.startsWith("!") ? "" : target.startsWith("#") ? `#${label}` : label;
}
const SIGNS: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&amp;": "&" };
export const plainWords = (text: string): string => text
  .replaceAll(/<([^<>]*)>/g, (_all, inside: string) => unmarked(inside))
  .replaceAll(/```[^]*?```/g, "\n").replaceAll(/[*_~`]/g, "").replaceAll(/:[a-z0-9_+-]+:/g, "").replaceAll(/&(?:lt|gt|amp);/g, (sign) => SIGNS[sign]!);

export function channelsConnector(settings: ConnectionSettings, pick: () => Promise<Pick>): Omit<Connector, "describeAccess"> {
  const check = async () => { await ask(settings.key, "auth.test"); };
  return {
    connect: async () => { await check(); await listChannels(settings.key); },
    status: () => stateOf(check),
    read: reader({ "messages.page": async (params) => readMessages(settings, await pick(), params), choices: () => listChannels(settings.key), count: async () => null }),
    // Only the owner can delete the app, in Slack. The access note says so.
    disconnect: async () => {},
  };
}
