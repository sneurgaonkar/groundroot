// Slack: Groundroot posts its own short notes to an address that belongs to one
// channel. It is the only place where a connector writes, and it can't read
// anything there. See docs/decisions/0007-posting-to-slack.md
// https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks
import { AppError } from "../../core/errors.ts";
import { reader } from "../reader.ts";
import { send, throwIfBusy } from "../send.ts";
import type { Connector, ConnectionSettings } from "../types.ts";

const MAX_TEXT = 3000;
/** Whoever has the address can post, so it is a key and is treated as one. */
const ADDRESS = /^https:\/\/hooks\.slack\.com\/services\/[A-Z0-9]{3,30}\/[A-Z0-9]{3,30}\/[A-Za-z0-9]{10,60}$/;

export function tidySlackAddress(pasted: string): string {
  const address = pasted.trim();
  if (!ADDRESS.test(address)) throw new AppError("slack_address_form");
  return address;
}

/** Slack turns <...> into links and mentions. Written this way, text stays text and can't ping anyone. */
export const plainText = (text: string): string => text.slice(0, MAX_TEXT).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** Not repeated by itself: Slack would post it twice. */
export async function postMessage(address: string | undefined, text: string): Promise<void> {
  if (!address) throw new AppError("slack_address_gone");
  const answer = await send("slack", tidySlackAddress(address), { method: "POST", body: { text: plainText(text), mrkdwn: false, link_names: false, unfurl_links: false, unfurl_media: false } });
  const said = answer.text.trim();
  if (answer.status === 200) {
    if (said !== "ok") throw new AppError("tool_bad_answer");
    return;
  }
  throwIfBusy(answer.status, answer.waitSeconds);
  if (said === "channel_is_archived" || said === "channel_not_found") throw new AppError("slack_channel_gone");
  if (said === "action_prohibited" || said === "posting_to_general_channel_denied") throw new AppError("slack_not_allowed");
  if ([403, 404, 410].includes(answer.status)) throw new AppError("slack_address_gone");
  throw new AppError("tool_refused");
}
/** After one of these, only the owner can make notes work again. */
export const STOPS_NOTES = ["slack_address_gone", "slack_channel_gone", "slack_not_allowed"];

export function slackConnector({ key }: ConnectionSettings): Omit<Connector, "describeAccess"> {
  return {
    // Slack has no way to check an address without posting to it, so the check is a first note.
    connect: () => postMessage(key, "Groundroot is connected. Notes about failed syncs and missed backups arrive in this channel."),
    status: async () => (key ? { state: "connected" } : { state: "waiting" }),
    read: reader({ count: async () => null }),
    // Only the owner can remove the address, in Slack. The access note says so.
    disconnect: async () => {},
  };
}
