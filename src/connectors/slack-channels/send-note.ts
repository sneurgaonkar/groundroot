// Sends one note to a channel or to one person, with the token of the app that
// an owner made for "Slack channels". Everyone who can get a note is checked
// right before it leaves: a channel must be the company's own, and a person a
// full member of this very Slack. A guest, a program, someone of another
// company or a shared channel never gets one.
// https://docs.slack.dev/reference/methods/users.lookupByEmail
// https://docs.slack.dev/reference/methods/conversations.open
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { expectShape } from "../records.ts";
import { plainText } from "../slack/index.ts";
import { TryAgain, type Choice } from "../types.ts";
import { askSlack, flag, listChannels } from "./call.ts";
import { PERSON_ID, DIRECT_ID } from "./notice.ts";

const ask = askSlack("slack_notes");
const team = z.object({ team_id: z.string().min(1) });
const member = z.object({ user: z.object({ id: z.string(), team_id: z.string().optional(), deleted: flag, is_bot: flag, is_restricted: flag, is_ultra_restricted: flag, is_stranger: flag, is_external: flag }) });
const opened = z.object({ channel: z.object({ id: z.string().regex(DIRECT_ID) }) });

/** Nothing was posted yet, so even without an answer it is sure that no note arrived. */
async function before<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof TryAgain && error.code === "tool_timeout") throw new TryAgain("tool_unavailable");
    if (error instanceof AppError && error.code === "tool_no_permission") throw new AppError("slack_note_right");
    throw error;
  }
}
async function post(key: string, channel: string, text: string): Promise<void> {
  try {
    await ask(key, "chat.postMessage", { body: { channel, text: plainText(text), mrkdwn: false, link_names: false, unfurl_links: false, unfurl_media: false } });
  } catch (error) {
    if (error instanceof AppError && error.code === "tool_no_permission") throw new AppError("slack_note_right");
    if (error instanceof AppError && error.code === "slack_not_in_channel") throw new AppError("slack_note_channel");
    throw error;
  }
}

/** The channels a note can go to: those the app was invited to, without any that another company shares. */
export const noteChannels = (key: string): Promise<Choice[]> => before(() => listChannels(key, ask));

export async function noteToChannel(key: string, channel: string, text: string): Promise<void> {
  if (!(await noteChannels(key)).some(({ id }) => id === channel)) throw new AppError("slack_note_channel");
  await post(key, channel, text);
}

/** Who has this email in the company's own Slack. Throws when it is nobody, a guest, a program or someone of another company. Only a clear "no" from Slack counts. */
export async function fullMember(key: string, email: string): Promise<string> {
  const [{ team_id: home }, { user }] = await before(async () => [expectShape(team, await ask(key, "auth.test")), expectShape(member, await ask(key, "users.lookupByEmail", { query: { email } }))] as const);
  const isFull = PERSON_ID.test(user.id) && user.team_id === home && [user.deleted, user.is_bot, user.is_restricted, user.is_ultra_restricted].every((one) => one === false) && !user.is_stranger && !user.is_external;
  if (!isFull) throw new AppError("slack_person_outside");
  return user.id;
}

export async function noteToPerson(key: string, email: string, text: string): Promise<void> {
  const users = await fullMember(key, email);
  const { channel } = await before(async () => expectShape(opened, await ask(key, "conversations.open", { body: { users } })));
  await post(key, channel.id, text);
}
