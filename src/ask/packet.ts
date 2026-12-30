// Gathers what the lookups found and gives each piece an ID. The AI sees the
// packet. The sources stay here and come back when the answer is filled in.
import type { z } from "zod";
import type { Grade, Packet, PacketChange, PacketFact, PacketQuote } from "../ai/verify.ts";
import type { answerSource } from "../core/contract.ts";
import { unsafe } from "./words.ts";

export type Source = Omit<z.output<typeof answerSource>, "id">;
export type FoundFact = PacketFact & {
  source: Source;
  /** An approved sentence or a company's detail, not a number. */
  text?: true;
};
export type Table = { title: string; rows: { label: string; value: string }[] };
/** What one lookup brings back. `missing` is set when there was nothing to find. */
export type Found = {
  facts: FoundFact[];
  quotes: (PacketQuote & { source: Source })[];
  changes: (PacketChange & { source: Source })[];
  notes: string[];
  table?: Table;
  grades: Grade[];
  missing?: { what: string; next: string };
};
export const nothing = (what: string, next: string, notes: string[] = []): Found => ({ facts: [], quotes: [], changes: [], notes, grades: [], missing: { what, next } });

export type Gathered = {
  packet: Packet;
  sources: Map<string, Source>;
  /** Which source each ID came from. */
  from: Map<string, string>;
  textFacts: Set<string>;
  notes: string[]; table: Table | null; grades: Grade[];
};

export function gather(found: readonly Found[]): Gathered {
  const packet: Packet = { facts: {}, quotes: {}, changes: {} };
  const sources = new Map<string, Source>();
  const bySource = new Map<string, string>();
  const from = new Map<string, string>();
  const textFacts = new Set<string>();
  const notes = new Set(found.flatMap((item) => item.notes));
  const sourceId = (source: Source): string => {
    const key = JSON.stringify(source);
    const known = bySource.get(key);
    if (known) return known;
    const id = `s${bySource.size + 1}`;
    bySource.set(key, id);
    sources.set(id, source);
    return id;
  };
  let leftOut = false;
  /** Names and titles from other tools can hold anything too. */
  const safe = (...texts: string[]) => { const bad = texts.some(unsafe); leftOut ||= bad; return !bad; };
  let [f, q, c] = [0, 0, 0];
  const seen = new Set<string>();
  const once = (key: string) => !seen.has(key) && Boolean(seen.add(key));
  for (const { facts, quotes, changes } of found) {
    for (const { source, text, ...fact } of facts) {
      if (!once(`f|${fact.label}|${fact.shown}`) || !safe(fact.label, fact.shown)) continue;
      const id = `f${++f}`;
      packet.facts[id] = fact;
      from.set(id, sourceId(source));
      if (text) textFacts.add(id);
    }
    for (const { source, ...quote } of quotes) {
      if (!once(`q|${quote.text}|${quote.company}`) || !safe(quote.text, quote.company)) continue;
      const id = `q${++q}`;
      packet.quotes[id] = quote;
      from.set(id, sourceId(source));
    }
    for (const { source, ...change } of changes) {
      if (!once(`c|${change.on}|${change.title}`) || !safe(change.title)) continue;
      const id = `c${++c}`;
      packet.changes[id] = change;
      from.set(id, sourceId(source));
    }
  }
  if (leftOut) notes.add(LEFT_OUT);
  return { packet, sources, from, textFacts, notes: [...notes], table: found.find((item) => item.table)?.table ?? null, grades: [...new Set(found.flatMap((item) => item.grades))] };
}
export const LEFT_OUT = "Something was left out, because it held a link, a contact detail or instructions for an AI.";
