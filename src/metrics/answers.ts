// How often the AI models name you, in one month of answers. Answers are
// counted, never mentions: one that says a name five times is one answer. Each
// company's model counts by itself, because they aren't asked equally often.
export type AnswerRow = { provider: string; questionId: string; named: { name: string; own: boolean }[]; citesUs: boolean };
export type AnswerCount = { provider: string; answers: number; namesUs: number; firstUs: number; citesUs: number; before: { answers: number; namesUs: number } | null };
export type NameCount = { name: string; own: boolean; answers: number };

/** `before` is the month before, for the questions that were answered in both, so that a new question doesn't look like a change. */
export function countAnswers(now: readonly AnswerRow[], earlier: readonly AnswerRow[]): AnswerCount[] {
  const us = (rows: readonly AnswerRow[]) => rows.filter((row) => row.named.some((one) => one.own)).length;
  return [...new Set(now.map((row) => row.provider))].sort().map((provider) => {
    const rows = now.filter((row) => row.provider === provider);
    const asked = new Set(rows.map((row) => row.questionId));
    const then = earlier.filter((row) => row.provider === provider && asked.has(row.questionId));
    return { provider, answers: rows.length, namesUs: us(rows), firstUs: rows.filter((row) => row.named[0]?.own).length, citesUs: rows.filter((row) => row.citesUs).length, before: then.length === rows.length ? { answers: then.length, namesUs: us(then) } : null };
  });
}

/** In how many of all answers each company comes up. Your own is always there, and first among equals. */
export function countNames(rows: readonly AnswerRow[], own: string): NameCount[] {
  const found = new Map<string, NameCount>([[own, { name: own, own: true, answers: 0 }]]);
  for (const row of rows) {
    for (const one of new Map(row.named.map((name) => [name.own ? own : name.name, name.own])).entries()) {
      const count = found.get(one[0]) ?? { name: one[0], own: one[1], answers: 0 };
      found.set(one[0], { ...count, answers: count.answers + 1 });
    }
  }
  return [...found.values()].sort((a, b) => b.answers - a.answers || Number(b.own) - Number(a.own) || (a.name < b.name ? -1 : 1));
}
