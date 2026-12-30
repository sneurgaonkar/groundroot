// Only for tests: a pretend Vectorize and a pretend AI model for it. Words with
// the same meaning in SAME get the same numbers, and that is all it knows.
import { env } from "cloudflare:workers";
import { MEANING } from "../ai/models.ts";

const SAME = [["pricey", "expensive", "costs"], ["rota", "schedule", "schedules"], ["confusing", "unclear"]];

function numbers(text: string): number[] {
  const list: number[] = Array(MEANING.dimensions).fill(0);
  for (const word of text.replace(/^(?:task: .*? \| query|title: none \| text): /, "").toLowerCase().match(/[a-z]{4,}/g) ?? []) {
    const known = SAME.find((group) => group.includes(word))?.[0] ?? word;
    let place = 7;
    for (const letter of known) place = (place * 31 + letter.charCodeAt(0)) % MEANING.dimensions;
    list[place]! += 1;
  }
  return list;
}
const close = (a: number[], b: number[]) => { const dot = (x: number[], y: number[]) => x.reduce((sum, value, i) => sum + value * y[i]!, 0); return dot(a, b) / (Math.sqrt(dot(a, a) * dot(b, b)) || 1); };

export function pretendMeaning({ down = false } = {}) {
  const held = new Map<string, { values: number[]; namespace?: string }>();
  const state = { down, held, saved: [] as unknown[], embedded: 0 };
  const works = () => { if (state.down) throw new Error("Vectorize says: odalys@vantrell.example"); };
  const VECTORS = {
    upsert: async (rows: { id: string; values: number[]; namespace?: string }[]) => { works(); state.saved.push(...rows); for (const { id, ...row } of rows) held.set(id, row); return { mutationId: "m" }; },
    deleteByIds: async (ids: string[]) => { works(); for (const id of ids) held.delete(id); return { mutationId: "m" }; },
    query: async (values: number[], { topK, namespace }: { topK: number; namespace: string }) => {
      works();
      const matches = [...held].filter(([, row]) => row.namespace === namespace).map(([id, row]) => ({ id, score: close(values, row.values) })).sort((a, b) => b.score - a.score).slice(0, topK);
      return { matches, count: matches.length };
    },
  };
  const AI = { run: async (_model: string, { input }: { input: string[] }) => { state.embedded += input.length; return { data: input.map((text) => ({ embedding: numbers(text) })), usage: { prompt_tokens: input.length * 10 } }; } };
  return { ...state, state, env: { ...env, VECTORS, AI } as unknown as Env };
}
export const listed = async (): Promise<string[]> => (await env.SEARCH.prepare("SELECT ref FROM vectors ORDER BY ref").all<{ ref: string }>()).results.map(({ ref }) => ref);
