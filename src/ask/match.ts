// How a search for words is put to the SEARCH database. It imports nothing, so
// that the load test can run the very same question outside the app.

/** Any of the phrases, with all of a phrase's words. Each word is quoted, so nothing typed is read as search syntax. */
export function matchText(phrases: readonly string[]): string | null {
  const groups = phrases
    .map((phrase) => (phrase.normalize("NFKC").match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 6).map((word) => `"${word}"`))
    .filter((words) => words.length > 0)
    .map((words) => `(${words.join(" AND ")})`);
  return groups.length > 0 ? `body : (${groups.join(" OR ")})` : null;
}

/** Bound to matchText() and to the most rows to give. `npm run load` times it too, because searching what people type needs the AI. */
export const BEST_MATCHES = "SELECT kind, ref FROM search_text WHERE search_text MATCH ?1 AND kind IN ('line', 'quote') ORDER BY rank, ref LIMIT ?2";
