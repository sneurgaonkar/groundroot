import { afterEach, expect, test, vi } from "vitest";
import { openConnector } from "../index.ts";
import { answerWith, context, json, source } from "../test-helpers.ts";
import type { AnswerKind } from "../types.ts";
import { askProvider } from "./index.ts";

// The answers are made up, in the form that each company's documentation shows.
afterEach(() => void vi.restoreAllMocks());
const KEY = ["made", "up", "key"].join("-");
const Q = "What is the best tool for planning shifts in a clinic?";
const settings = { key: KEY, choice: { id: "model-a", label: "Model A" } };
const codeOf = (work: Promise<unknown>) => work.then(() => null, (error: { code: string }) => error.code);
const responses = (text: string, annotations: object[] = [], more: object = {}) => ({ status: "completed", model: "model-a-1", output: [{ type: "web_search_call" }, { type: "message", content: [{ type: "output_text", text, annotations }] }], usage: { input_tokens: 9_000, output_tokens: 400 }, ...more });

test("OpenAI: only the question leaves, and links in the text become numbers", async () => {
  const text = "Two come up. Harbor Lane is simple ([harborlane.example](https://harborlane.example/?utm_source=openai)). Brindlecrew is large.";
  const at = text.indexOf("(["), end = text.indexOf("))") + 2;
  const sent = answerWith(() => json(responses(text, [{ type: "url_citation", url: "https://harborlane.example/?utm_source=openai", title: "Harbor Lane", start_index: at, end_index: end }, { type: "url_citation", url: "javascript:alert(1)", title: "x", start_index: 0, end_index: 3 }])));
  expect(await askProvider("openai", settings, Q)).toEqual({ text: "Two come up. Harbor Lane is simple [1]. Brindlecrew is large.", cited: [{ url: "https://harborlane.example/", title: "Harbor Lane" }], model: "model-a-1", tokensIn: 9_000, tokensOut: 400, searches: 1 });
  expect(sent.map((one) => [one.method, one.url.href, one.headers.get("authorization")])).toEqual([["POST", "https://api.openai.com/v1/responses", `Bearer ${KEY}`]]);
  expect(sent[0]!.body).toEqual({ model: "model-a", input: Q, tools: [{ type: "web_search", search_context_size: "low" }], max_tool_calls: 2, max_output_tokens: 3_000, store: false });
});

test("Anthropic: what it says before its last search is left out, and its cited passages become numbers", async () => {
  const sent = answerWith(() => json({ model: "model-a-1", stop_reason: "end_turn", usage: { input_tokens: 100, output_tokens: 50, server_tool_use: { web_search_requests: 2 } }, content: [
    { type: "text", text: "I'll look that up." }, { type: "server_tool_use" }, { type: "web_search_tool_result", content: [] },
    { type: "text", text: "Most clinics pick " }, { type: "text", text: "Brindlecrew", citations: [{ url: "https://brindlecrew.example/", title: "Brindlecrew" }, { url: "https://brindlecrew.example/", title: "Brindlecrew" }] }, { type: "text", text: "." },
  ] }));
  expect(await askProvider("anthropic", settings, Q)).toMatchObject({ text: "Most clinics pick Brindlecrew [1].", cited: [{ url: "https://brindlecrew.example/" }], searches: 2 });
  expect([sent[0]!.headers.get("x-api-key"), sent[0]!.headers.get("anthropic-version"), sent[0]!.headers.get("authorization")]).toEqual([KEY, "2023-06-01", null]);
  expect(sent[0]!.body.messages).toEqual([{ role: "user", content: Q }]);
  expect(sent[0]!.body.system).toBeUndefined();
});

test("Perplexity: asks without a model of ours, and characters nobody can see are taken out", async () => {
  const sent = answerWith(() => json(responses("Harbor\u200B Lane\u202E works.\u0000")));
  expect(await askProvider("perplexity", { key: KEY }, Q)).toMatchObject({ text: "Harbor Lane works.", cited: [] });
  expect([sent[0]!.url.href, sent[0]!.body]).toEqual(["https://api.perplexity.ai/v1/agent", { effort: "fast", input: Q, tools: [{ type: "web_search" }], max_output_tokens: 3_000, store: false }]);
});

test("each trouble has its own code, and half an answer counts as none", async () => {
  const error = (code: string) => ({ error: { code, message: `with the key ${KEY}` } });
  const cases: [AnswerKind, Response, string][] = [
    ["openai", json(error("invalid_api_key"), 401), "answers_key_wrong"], ["openai", json(error("insufficient_quota"), 429), "answers_no_credit"], ["openai", json(error("x"), 429), "tool_slow_down"], ["openai", json(error("model_not_found"), 404), "answers_model_refused"], ["openai", json({}, 403), "answers_not_allowed"],
    ["perplexity", json({}, 402), "answers_no_credit"], ["openai", json(responses("Half", [], { status: "incomplete" })), "answers_cut_off"], ["openai", json(responses("  ")), "tool_bad_answer"], ["openai", json({ hello: 1 }), "tool_changed"],
    ["anthropic", json({ stop_reason: "max_tokens", content: [], usage: { input_tokens: 1, output_tokens: 1 } }), "answers_cut_off"],
  ];
  for (const [kind, response, code] of cases) {
    vi.restoreAllMocks();
    answerWith(() => response);
    const got = await codeOf(askProvider(kind, settings, Q));
    if (code === "tool_changed") expect(got).toMatch(/^tool_/);
    else expect(got, code).toBe(code);
  }
  expect(await codeOf(askProvider("openai", { key: KEY }, Q))).toBe("answers_model_gone");
  expect(await codeOf(askProvider("openai", { choice: settings.choice }, Q))).toBe("tool_signed_out");
});

test("the key is checked by listing models, newest first, without the ones for sound and pictures", async () => {
  const sent = answerWith(() => json({ data: [{ id: "model-old", created: 1 }, { id: "text-embedding-1", created: 9 }, { id: "model-new", created: 5 }] }));
  const row = await source("openai", "direct", { key: KEY, choice: { id: "model-gone", label: "x" } });
  const connector = await openConnector(context, row);
  expect(await connector.read("choices", {})).toMatchObject([{ id: "model-new" }, { id: "model-old" }]);
  expect(await connector.status()).toEqual({ state: "broken", code: "answers_model_gone" });
  expect(sent.every((one) => one.method === "GET" && one.url.href === "https://api.openai.com/v1/models")).toBe(true);
  expect(await (await openConnector(context, await source("openai", "direct", {}))).status()).toEqual({ state: "waiting" });
});
