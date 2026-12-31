// What an AI model answers when a buyer asks it something, through the paid API
// of the company that runs it. Only the question leaves, with nothing about the
// workspace. Only companies whose terms let a customer store the answers are here
// (read on December 30, 2026):
//
// OpenAI: https://openai.com/policies/services-agreement and https://platform.openai.com/docs/guides/tools-web-search
// Anthropic: https://www.anthropic.com/legal/commercial-terms and https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool
// Perplexity: https://www.perplexity.ai/hub/legal/perplexity-api-terms-of-service and https://docs.perplexity.ai/api-reference/agent-post
//
// Google is left out on purpose: its terms for answers grounded in Google Search
// forbid storing and analyzing them. https://ai.google.dev/gemini-api/terms
import { z } from "zod";
import { AppError } from "../../core/errors.ts";
import { reader } from "../reader.ts";
import { expectShape } from "../records.ts";
import { send, throwIfBusy, type Answer } from "../send.ts";
import type { AnswerKind, Choice, Connector, ConnectionSettings } from "../types.ts";

/** One question can cost this much and no more. src/answers/cost.ts counts with the same numbers. */
export const MOST_SEARCHES = 2;
export const MOST_TOKENS_OUT = 3_000;
/** They search the web first, so an answer takes a while. */
const WAIT_MS = 90_000;
const MOST_TEXT = 20_000;
const MOST_CITED = 40;

export type Said = {
  /** With [1] wherever it names the first page of `cited`, and so on. */
  text: string; cited: { url: string; title: string | null }[];
  model: string | null; tokensIn: number; tokensOut: number; searches: number;
};

const API = { openai: "https://api.openai.com/v1", anthropic: "https://api.anthropic.com/v1", perplexity: "https://api.perplexity.ai/v1" } as const;
/** Lists that have nothing to do with answering a question in words. */
const OTHER_WORK = /embed|audio|speech|tts|voice|transcri|translat|realtime|image|video|moderation|guard|safety/i;

const errorBody = z.object({ error: z.object({ code: z.string().nullish(), type: z.string().nullish() }) });
/** Only the code of an error is read. Its message can repeat the question or a part of the key. */
function mustBeOk({ status, body, waitSeconds }: Answer): void {
  if (status === 200) return;
  const error = errorBody.safeParse(body).data?.error;
  if (status === 402 || [error?.code, error?.type].some((code) => code === "insufficient_quota" || code === "billing_error")) throw new AppError("answers_no_credit");
  throwIfBusy(status, waitSeconds);
  if (status === 401) throw new AppError("answers_key_wrong");
  if (status === 403) throw new AppError("answers_not_allowed");
  if (status === 400 || status === 404) throw new AppError("answers_model_refused");
  throw new AppError("tool_refused");
}

function call(kind: AnswerKind, key: string | undefined, path: string, body?: object): Promise<Answer> {
  if (!key) throw new AppError("tool_signed_out");
  return send(kind, `${API[kind]}${path}`, {
    method: body ? "POST" : "GET", key, ...(body && { body, timeoutMs: WAIT_MS }),
    ...(kind === "anthropic" && { keyHeader: "x-api-key" as const, version: "2023-06-01" as const }),
  });
}

const models = z.object({ data: z.array(z.object({
  id: z.string().min(1).max(200), display_name: z.string().max(200).nullish(), created: z.number().nullish(), created_at: z.string().nullish(),
  capabilities: z.object({ server_tools: z.object({ web_search: z.object({ supported: z.boolean() }).nullish() }).nullish() }).nullish(),
})) });
async function choices(kind: AnswerKind, key: string | undefined): Promise<Choice[]> {
  const answer = await call(kind, key, kind === "anthropic" ? "/models?limit=1000" : "/models");
  mustBeOk(answer);
  const made = ({ created, created_at: day }: z.output<typeof models>["data"][number]) => (created ? created * 1_000 : day ? Date.parse(day) || 0 : 0);
  return expectShape(models, answer.body).data
    .filter((one) => !OTHER_WORK.test(one.id) && one.capabilities?.server_tools?.web_search?.supported !== false)
    .sort((a, b) => made(b) - made(a) || (a.id < b.id ? -1 : 1))
    .map(({ id, display_name: label }) => ({ id, label: label || id }));
}

// --- One question ---

/** Pages in the order they are first named, without the marks that tell the page who sent the visitor. */
function citations() {
  const cited: Said["cited"] = [];
  return {
    cited,
    mark(url: string, title: string | null | undefined): string {
      if (!URL.canParse(url) || url.length > 2_000) return "";
      const address = new URL(url);
      if (!/^https?:$/.test(address.protocol)) return "";
      for (const name of [...address.searchParams.keys()]) if (name.startsWith("utm_")) address.searchParams.delete(name);
      let at = cited.findIndex((one) => one.url === address.href);
      if (at < 0) {
        if (cited.length === MOST_CITED) return "";
        at = cited.push({ url: address.href, title: title?.trim().slice(0, 300) || null }) - 1;
      }
      return ` [${at + 1}]`;
    },
  };
}

const usage = z.object({ input_tokens: z.number().nonnegative(), output_tokens: z.number().nonnegative() });
const outputItem = z.object({
  type: z.string(),
  content: z.array(z.object({
    type: z.string(), text: z.string().nullish(),
    annotations: z.array(z.object({ type: z.string(), url: z.string().nullish(), title: z.string().nullish(), start_index: z.number().int().nullish(), end_index: z.number().int().nullish() })).nullish(),
  })).nullish(),
});
const response = z.object({ status: z.string().nullish(), model: z.string().max(200).nullish(), output: z.array(outputItem), usage });

/** The form that OpenAI and Perplexity share. */
function readResponse(body: unknown): Said {
  const answer = expectShape(response, body);
  if (answer.status && answer.status !== "completed") throw new AppError("answers_cut_off");
  const { cited, mark } = citations();
  const texts = answer.output.filter((item) => item.type === "message").flatMap((item) => item.content ?? []).filter((part) => part.type === "output_text").map(({ text, annotations }) => {
    let out = "", at = 0;
    const whole = text ?? "";
    for (const one of (annotations ?? []).filter((note) => note.type === "url_citation" && note.url).sort((a, b) => (a.end_index ?? 0) - (b.end_index ?? 0))) {
      const end = Math.min(Math.max(one.end_index ?? whole.length, at), whole.length), start = Math.min(Math.max(one.start_index ?? end, at), end);
      const span = whole.slice(start, end), number = mark(one.url!, one.title);
      // The words of a link written into the text give way to its number. Words that it only backs up stay.
      out += whole.slice(at, start);
      const isLink = /https?:|\]\(|^\s*[([]/.test(span);
      out += (isLink ? "" : span) + (isLink && out.endsWith(" ") ? number.trimStart() : number);
      at = end;
    }
    return out + whole.slice(at);
  });
  return { text: texts.join("\n\n"), cited, model: answer.model ?? null, tokensIn: answer.usage.input_tokens, tokensOut: answer.usage.output_tokens, searches: answer.output.filter((item) => /search/.test(item.type)).length };
}

const message = z.object({
  model: z.string().max(200).nullish(), stop_reason: z.string().nullish(),
  content: z.array(z.object({ type: z.string(), text: z.string().nullish(), citations: z.array(z.object({ url: z.string().nullish(), title: z.string().nullish() })).nullish() })),
  usage: usage.extend({ server_tool_use: z.object({ web_search_requests: z.number() }).nullish() }),
});
function readMessage(body: unknown): Said {
  const answer = expectShape(message, body);
  if (answer.stop_reason !== "end_turn") throw new AppError("answers_cut_off");
  const { cited, mark } = citations();
  // What it writes before its last search is about searching.
  const from = answer.content.findLastIndex((part) => part.type === "web_search_tool_result");
  const text = answer.content.slice(from + 1).filter((part) => part.type === "text").map((part) => (part.text ?? "") + [...new Set((part.citations ?? []).flatMap((one) => (one.url ? mark(one.url, one.title) : [])))].join("")).join("");
  return { text, cited, model: answer.model ?? null, tokensIn: answer.usage.input_tokens, tokensOut: answer.usage.output_tokens, searches: answer.usage.server_tool_use?.web_search_requests ?? 0 };
}

/** Nothing but the question, the model and the limits. No instruction of ours, because a buyer has none either. */
const bodyOf = (kind: AnswerKind, model: string | undefined, question: string): object => {
  if (kind === "anthropic") return { model, max_tokens: MOST_TOKENS_OUT, messages: [{ role: "user", content: question }], tools: [{ type: "web_search_20250305", name: "web_search", max_uses: MOST_SEARCHES }] };
  if (kind === "perplexity") return { effort: "fast", input: question, tools: [{ type: "web_search" }], max_output_tokens: MOST_TOKENS_OUT, store: false };
  return { model, input: question, tools: [{ type: "web_search", search_context_size: "low" }], max_tool_calls: MOST_SEARCHES, max_output_tokens: MOST_TOKENS_OUT, store: false };
};

export async function askProvider(kind: AnswerKind, { key, choice }: ConnectionSettings, question: string): Promise<Said> {
  if (kind !== "perplexity" && !choice) throw new AppError("answers_model_gone");
  const answer = await call(kind, key, { openai: "/responses", anthropic: "/messages", perplexity: "/agent" }[kind], bodyOf(kind, choice?.id, question));
  mustBeOk(answer);
  const said = (kind === "anthropic" ? readMessage : readResponse)(answer.body);
  // Characters nobody can see could hide something in a text that people and another model read.
  const text = said.text.replace(/\r\n?/g, "\n").replace(/[\p{Cf}\p{Co}\p{Cs}]|(?![\n\t])\p{Cc}/gu, "").trim();
  if (text === "") throw new AppError("tool_bad_answer");
  return { ...said, text: text.length > MOST_TEXT ? `${text.slice(0, MOST_TEXT)} …` : text };
}
/** After one of these, asking again tonight can't work. An owner has to do something. */
export const STOPS_ASKING = ["answers_key_wrong", "answers_no_credit", "answers_not_allowed", "answers_model_refused", "answers_model_gone", "tool_signed_out"];

export function answersConnector(kind: AnswerKind, settings: ConnectionSettings): Omit<Connector, "describeAccess"> {
  const list = () => choices(kind, settings.key);
  return {
    connect: async () => { await list(); },
    status: async () => {
      if (!settings.key) return { state: "waiting" };
      const found = await list();
      return kind !== "perplexity" && !found.some((one) => one.id === settings.choice?.id) ? { state: "broken", code: "answers_model_gone" } : { state: "connected" };
    },
    read: reader({ choices: list, count: async () => null }),
    // Only the owner can delete the key, at the provider. The access note says so.
    disconnect: async () => {},
  };
}
