// Slack: the owner picks one channel, and Groundroot posts its own short notes
// there. It is the only place where a connector writes. See docs/decisions/0007-posting-to-slack.md
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { callTool, type Line } from "../platform/call.ts";
import type { PlatformLine } from "../platform/index.ts";
import { reader } from "../reader.ts";
import { expectShape } from "../records.ts";
import type { Choice, Connector } from "../types.ts";

const MAX_TEXT = 3000;
const channelId = /^[CG][A-Z0-9]{2,30}$/;
const channels = z.object({
  channels: z.array(z.object({ id: z.string().regex(channelId), name: z.string(), is_archived: z.boolean().optional() })),
  response_metadata: z.object({ next_cursor: z.string().optional() }).nullish(),
});
const posted = z.object({ ok: z.literal(true) });

export const slackReads = (line: PlatformLine): Connector["read"] => reader({ choices: () => readChannels(line), count: async () => null });

async function readChannels(line: PlatformLine): Promise<Choice[]> {
  const found: Choice[] = [];
  let cursor: string | undefined;
  do {
    const page = expectShape(channels, await callTool(await line.open(), "channels.list", { exclude_archived: true, types: "public_channel,private_channel", limit: 200, ...(cursor ? { cursor } : {}) }));
    found.push(...page.channels.filter((channel) => !channel.is_archived).map(({ id, name }) => ({ id, label: `#${name}` })));
    const next = page.response_metadata?.next_cursor || undefined;
    if (next && next === cursor) throw new AppError("tool_bad_answer");
    cursor = next;
  } while (cursor);
  return found.sort((a, b) => a.label.localeCompare(b.label));
}

/** Slack turns <...> into links and mentions. Written this way, text stays text and can't ping anyone. */
export const plainText = (text: string): string => text.slice(0, MAX_TEXT).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** Not repeated by itself: Slack would post it twice. */
export async function postMessage(line: Line, channel: string, text: string): Promise<void> {
  if (!channelId.test(channel)) throw new AppError("tool_choice_gone");
  expectShape(posted, await callTool(line, "messages.post", {
    channel, text: plainText(text), mrkdwn: false, parse: "none", link_names: false, unfurl_links: false, unfurl_media: false,
  }, { noteTo: channel }));
}
