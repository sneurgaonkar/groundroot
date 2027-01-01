// Which visits come from an AI assistant. Analytics tools put many of them under
// "Referral" or under no channel at all, so the website a visit came from decides.
// A visit without any source, such as from a phone app, can't be told apart.
import { REST } from "./tools.ts";

export const AI_CHANNEL = "AI assistants";

/** Whole source names, in small letters. A link with a tag often has only the assistant's name. */
const SOURCES: Record<string, readonly string[]> = {
  ChatGPT: ["chatgpt.com", "chat.openai.com", "chatgpt"],
  Perplexity: ["perplexity.ai", "perplexity"],
  Gemini: ["gemini.google.com", "bard.google.com", "gemini"],
  Copilot: ["copilot.microsoft.com", "edgeservices.bing.com", "copilot"],
  Claude: ["claude.ai", "claude"],
  DeepSeek: ["chat.deepseek.com", "deepseek.com", "deepseek"],
  Grok: ["grok.com", "grok"],
  "Meta AI": ["meta.ai"],
  "Le Chat": ["chat.mistral.ai"],
  "You.com": ["you.com"],
  Poe: ["poe.com"],
};
const NAMES = new Map(Object.entries(SOURCES).flatMap(([name, sources]) => sources.map((source) => [source, name] as const)));

/** The assistant's name, or null if the source isn't one we know. */
export const assistantOf = (source: string): string | null => NAMES.get(source.slice(0, 200).trim().toLowerCase().replace(/^www\./, "")) ?? null;
/** What the tool itself calls an AI assistant and we don't know by name. */
export const OTHER_ASSISTANT = REST;
/** The same list as one pattern, so that only these visits are asked for. */
export const SOURCE_PATTERN = `^(www\\.)?(${[...NAMES.keys()].map((source) => source.replaceAll(".", "\\.")).join("|")})$`;
/** Google's own channel for them, since May 2026: https://support.google.com/analytics/answer/9756891 */
export const isAssistantChannel = (name: string): boolean => /^ai assistants?$/i.test(name.trim());
