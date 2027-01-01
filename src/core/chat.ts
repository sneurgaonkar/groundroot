// Where the team gets Groundroot's notes: Slack, Microsoft Teams, or both.
// Every sentence about notes takes the name from here.
import { z } from "zod";

export const CHAT_TOOLS = ["slack", "teams"] as const;
export const chatTool = z.enum(CHAT_TOOLS);
export type ChatTool = z.output<typeof chatTool>;
const NAMES: Record<ChatTool, string> = { slack: "Slack", teams: "Teams" };

export const isChat = (kind: string): kind is ChatTool => (CHAT_TOOLS as readonly string[]).includes(kind);
export const chatName = (kind: ChatTool): string => NAMES[kind];
/** What is connected, by name. With nothing connected, either could be. */
export const chatNames = (connected: readonly ChatTool[], word: "and" | "or" = "and"): string =>
  (connected.length === 0 ? "Slack or Teams" : connected.map(chatName).join(` ${word} `));
/** What to say when there is nowhere to post. */
export const NO_CHAT = "Neither Slack nor Teams is connected";
