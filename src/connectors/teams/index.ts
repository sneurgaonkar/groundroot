// Microsoft Teams: Groundroot posts its own short notes to an address that
// belongs to one workflow, and that workflow posts to one channel. It can't
// read anything there. See docs/decisions/0007-posting-to-slack.md
// https://learn.microsoft.com/en-us/connectors/teams/#when-a-teams-webhook-request-is-received
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { reader } from "../reader.ts";
import { send, throwIfBusy } from "../send.ts";
import type { Connector, ConnectionSettings } from "../types.ts";
import { isSigned, MOST_LINES, MOST_TEXT, WORKFLOW, type TeamsCard } from "./card.ts";

/** Addresses that no longer work, from before Microsoft moved these workflows. */
const OLD = /^https:\/\/[\w.-]+\.(?:logic\.azure\.com|webhook\.office\.com)(?::443)?\/|^https:\/\/outlook\.office\.com\/webhook\//;

/** Whoever has the address can post, so it is a key and is treated as one. Its signature must stay exactly as it was copied. */
export function tidyTeamsAddress(pasted: string): string {
  const address = pasted.trim();
  if (OLD.test(address)) throw new AppError("teams_address_old");
  const [place = "", query, ...more] = address.split("?");
  // The text itself is checked too. A browser would read "%2e" as a dot, and our list should never have to.
  const right = more.length === 0 && query !== undefined && /^[\w.%&=-]+$/.test(query) && WORKFLOW.test(place.replace(".com:443/", ".com/")) && isSigned(new URL(address));
  if (!right) throw new AppError("teams_address_form");
  return address;
}

/** One paragraph for each line. Only an address at the end of a line becomes a link, and it stays readable if Teams doesn't show it as one. */
export function cardOf(text: string): TeamsCard {
  const lines = text.slice(0, MOST_TEXT).split("\n").map((line) => line.trim());
  const body: TeamsCard["attachments"][0]["content"]["body"] = [];
  for (const [i, line] of lines.entries()) {
    if (line === "") continue;
    const [, before = "", url] = /^(|.*?\s)(https:\/\/[^\s"<>]+)$/.exec(line) ?? [];
    body.push({
      type: "RichTextBlock", spacing: i > 0 && lines[i - 1] !== "" ? "None" : "Medium",
      inlines: url === undefined ? [{ type: "TextRun", text: line }] : [...(before === "" ? [] : [{ type: "TextRun" as const, text: before }]), { type: "TextRun", text: url, selectAction: { type: "Action.OpenUrl", url } }],
    });
  }
  return { type: "message", attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", contentUrl: null, content: { $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.2", body: body.slice(0, MOST_LINES) } }] };
}

const refusal = z.object({ error: z.object({ code: z.string() }) });

/** Not repeated by itself: Teams would post it twice. A yes means that the workflow took the note. Whether it then reached the channel, Microsoft doesn't say. */
export async function postToTeams(address: string | undefined, text: string): Promise<void> {
  if (!address) throw new AppError("teams_address_gone");
  // With "Anyone" allowed, Microsoft refuses a request that also carries a key in a header.
  const { status, body, waitSeconds } = await send("teams", tidyTeamsAddress(address), { method: "POST", body: cardOf(text) });
  if (status === 200 || status === 202) return;
  throwIfBusy(status, waitSeconds);
  const code = refusal.safeParse(body).data?.error.code;
  if (code === "WorkflowTriggerIsNotEnabled") throw new AppError("teams_workflow_off");
  if (code === "DirectApiAuthorizationRequired") throw new AppError("teams_needs_anyone");
  if ([401, 403, 404, 410].includes(status)) throw new AppError("teams_address_gone");
  throw new AppError("tool_refused");
}
/** After one of these, only the owner can make notes work again. */
export const STOPS_TEAMS = ["teams_address_gone", "teams_workflow_off", "teams_needs_anyone"];

export function teamsConnector({ key }: ConnectionSettings): Omit<Connector, "describeAccess"> {
  return {
    // As with Slack, the only way to check an address is to post to it.
    connect: () => postToTeams(key, "Groundroot is connected. Notes about failed syncs and missed backups arrive in this channel."),
    status: async () => (key ? { state: "connected" } : { state: "waiting" }),
    read: reader({ count: async () => null }),
    // Only the owner can delete the workflow, in Teams. The access note says so.
    disconnect: async () => {},
  };
}
