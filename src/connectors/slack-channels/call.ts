// How the two users of the bot's token ask Slack: the one that reads channels,
// and the one that sends a note to a channel or a person. Each has its own row
// in allowed.ts, so neither can do what only the other may.
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { expectShape } from "../records.ts";
import { send, throwIfBusy, type Request } from "../send.ts";
import { TryAgain, type Choice } from "../types.ts";
import { CHANNEL_ID } from "./notice.ts";

export function tidySlackToken(pasted: string): string {
  const token = pasted.trim();
  if (!/^xoxb-[A-Za-z0-9-]{20,250}$/.test(token)) throw new AppError("slack_token_form");
  return token;
}

const SIGNED_OUT = ["invalid_auth", "not_authed", "account_inactive", "token_revoked", "token_expired"];
const NO_RIGHT = ["missing_scope", "no_permission", "not_allowed_token_type", "access_denied", "ekm_access_denied", "team_access_not_granted"];
const NOT_A_PERSON = ["users_not_found", "user_not_found", "user_not_visible", "user_disabled"];
const NOT_THERE = ["not_in_channel", "channel_not_found", "is_archived"];
const BUSY = ["internal_error", "fatal_error", "service_unavailable", "request_timeout"];

/** Slack says 200 for almost everything, and in the answer whether it worked. */
export const askSlack = (service: "slack_channels" | "slack_notes") => async (key: string | undefined, method: string, { query, body }: { query?: Record<string, string>; body?: object } = {}): Promise<unknown> => {
  const request: Request = { method: query ? "GET" : "POST", key: tidySlackToken(key ?? ""), ...(!query && { body: body ?? {} }) };
  const { status, body: answer, waitSeconds } = await send(service, `https://slack.com/api/${method}${query ? `?${new URLSearchParams(query)}` : ""}`, request);
  throwIfBusy(status, waitSeconds);
  const { ok, error } = expectShape(z.object({ ok: z.boolean(), error: z.string().optional() }), answer);
  if (ok) return answer;
  if (error === "ratelimited" || error === "rate_limited") throw new TryAgain("tool_slow_down", waitSeconds);
  if (BUSY.includes(error!)) throw new TryAgain("tool_unavailable");
  throw new AppError(SIGNED_OUT.includes(error!) ? "tool_signed_out" : NO_RIGHT.includes(error!) ? "tool_no_permission" : NOT_THERE.includes(error!) ? "slack_not_in_channel" : NOT_A_PERSON.includes(error!) ? "slack_person_unknown" : "tool_refused");
};

export const next = z.object({ response_metadata: z.object({ next_cursor: z.string().optional() }).nullish() });
export const nextOf = (answer: z.output<typeof next>): string | null => answer.response_metadata?.next_cursor || null;
export const flag = z.boolean().optional();
const channelList = next.extend({ channels: z.array(z.object({ id: z.string(), name: z.string().optional(), is_private: flag, is_im: flag, is_mpim: flag, is_archived: flag, is_ext_shared: flag, is_pending_ext_shared: flag, is_ext_ws_shared: flag })) });
const MOST_LISTS = 20;

/** Channels that the app was invited to. One shared with another company is left out: its people never agreed to this. */
export async function listChannels(key: string | undefined, ask = askSlack("slack_channels")): Promise<Choice[]> {
  const found: Choice[] = [];
  let cursor: string | null = null;
  for (let n = 0; n < MOST_LISTS; n++) {
    const answer = expectShape(channelList, await ask(key, "users.conversations", { query: { types: "public_channel,private_channel", exclude_archived: "true", limit: "200", ...(cursor && { cursor }) } }));
    for (const one of answer.channels) {
      if (!CHANNEL_ID.test(one.id) || one.is_im || one.is_mpim || one.is_archived || one.is_ext_shared || one.is_pending_ext_shared || one.is_ext_ws_shared) continue;
      found.push({ id: one.id, label: `#${(one.name ?? one.id).slice(0, 80)}${one.is_private ? " (private)" : ""}` });
    }
    cursor = nextOf(answer);
    if (!cursor) break;
  }
  return found.sort((a, b) => a.label.localeCompare(b.label));
}
