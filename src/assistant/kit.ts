// What every tool for an assistant is made of: one answer as lines of text,
// with its date in front and its sources at the end.
import type { z } from "zod";
import type { AskContext } from "../ask/answer.ts";
import { LEFT_OUT } from "../ask/packet.ts";
import { unsafe } from "../ask/words.ts";
import { formatDateTime } from "../core/dates.ts";
import type { Role } from "../core/http.ts";
import type { ToolAnswer } from "./mcp.ts";

export type ToolContext = Pick<AskContext, "env" | "db" | "workspace" | "role" | "now" | "doors"> & { /** Where this Groundroot lives, for links. */ origin: string; /** Who asks, for what is only theirs. */ personId: string };
export type Tool = {
  name: string; title: string; description: string; input: z.ZodObject;
  /** Left out: everyone. To anyone else the tool isn't there. */
  roles?: readonly Role[];
  run: (ctx: ToolContext, input: never) => Promise<ToolAnswer>;
};

/** About 5,000 tokens, which every assistant has room for. */
export const MOST_CHARACTERS = 20_000;

/** Checks the input's types against the tool's own `run`. */
export const tool = <S extends z.ZodObject>(definition: Omit<Tool, "input" | "run"> & { input: S; run: (ctx: ToolContext, input: z.output<S>) => Promise<ToolAnswer> }): Tool => definition;

/** Names and titles come from other tools and can hold anything. */
export const checked = (text: string): string => (unsafe(text) ? LEFT_OUT : text);
export const wrong = (text: string): ToolAnswer => ({ text, isError: true });
export const shared = ({ workspace }: ToolContext, asOf: string | null): string => (asOf ? `As of ${formatDateTime(new Date(asOf), workspace.timeZone)}, when the connected tools last shared this.` : "No connected tool says how new this is.");
export const LATE = " Late: the newest days may be missing.";

const SAMPLE = "Sample data is loaded, so some or all of this is made up.";
/** One line each, whatever a name holds. What doesn't fit is left out from the end of the list, never from the sources. */
export function page({ asOf, sample, lines, after }: { asOf: string | null; sample: boolean; lines: string[]; after: string[] }): ToolAnswer {
  const flat = (text: string) => text.replace(/\s+/g, " ").trim();
  const top = [...(asOf ? [asOf] : []), ...(sample ? [SAMPLE] : [])];
  const bottom = after.map(flat);
  let left = MOST_CHARACTERS - [...top, ...bottom].join("\n").length - 200;
  const kept: string[] = [];
  for (const line of lines.map((text) => `- ${flat(text)}`)) {
    left -= line.length + 1;
    if (left < 0) break;
    kept.push(line);
  }
  const cut = kept.length < lines.length ? ["Note: this answer was too long, so the rest was left out. Ask for less at once."] : [];
  return { text: [...top, ...kept, ...cut, ...bottom].join("\n"), isError: false };
}
