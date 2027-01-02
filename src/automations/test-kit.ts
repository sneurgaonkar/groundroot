// A stand-in for the AI, for tests of routines and of the box.
import { env } from "cloudflare:workers";

const EMPTY = { kind: "metric", metric: null, period: null, from: null, to: null, compare: null, part: null, weeks: null, words: null, topic: null, text: null, fact_type: null };
export const plan = (...lookups: object[]) => ({ refuse: null, missing: null, lookups: lookups.map((one) => ({ ...EMPTY, ...one })) });
export type Call = { messages: { role: string; content: string }[] };
export const material = (call: Call | undefined) => JSON.parse(call!.messages[1]!.content.split("\n")[1]!);
export const idOf = (packet: any, label: string): string => {
  const found = Object.entries<any>(packet.packet.facts).find(([, fact]) => fact.label.includes(label));
  if (!found) throw new Error(`no fact "${label}" in ${JSON.stringify(packet.packet.facts)}`);
  return found[0];
};
/** The real path with a model that gives these answers in turn. */
export function setUp(...answers: unknown[]): { env: Env; sent: Call[] } {
  const sent: Call[] = [];
  const AI = { run: async (_model: string, body: Call) => {
    // The search by meaning isn't there, so it finds lines by their words alone.
    if (!body.messages) throw new Error("no such model");
    const answer = answers[sent.length];
    sent.push(structuredClone(body));
    if (answer === undefined) throw new Error("no more answers");
    const said = typeof answer === "function" ? await answer(material(body)) : answer;
    return { choices: [{ message: { content: typeof said === "string" ? said : JSON.stringify(said) }, finish_reason: "stop" }], usage: { prompt_tokens: 900, completion_tokens: 200 } };
  } };
  return { env: { ...env, AI } as unknown as Env, sent };
}
