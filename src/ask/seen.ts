// What someone may see today of an answer they got earlier. Their role may have
// changed, a page may have been closed to them, or a quote is no longer cleared.
import { and, eq, sql } from "drizzle-orm";
import type { Actor } from "../core/http.ts";
import type { Workspace } from "../core/module.ts";
import { isOpen, withoutClosed, type Page } from "../core/page-list.ts";
import type { Db } from "../db/index.ts";
import { calls, quotes, utterances } from "../db/schema.ts";
import type { Answer } from "./answer.ts";
import { customersOnly, itsCall } from "./words.ts";

/** May they hear what was said on calls, beyond the quotes that someone cleared? */
export const seesCalls = (role: Actor["role"], workspace: Workspace): boolean => role !== "reader" || workspace.readersSeeTranscripts;

const NO_PAGE = "[Your role no longer sees this page]";
const NO_QUOTE = "[Your role no longer sees this quote]";
/** `sawCalls`: it was made for someone who could read calls, so its counts come from them too. */
type Kept = { answer: Answer; sawCalls: boolean };

export async function seenNow(db: Db, role: Actor["role"], workspace: Workspace, pages: readonly Page[], kept: readonly Kept[]): Promise<Answer[]> {
  const sees = seesCalls(role, workspace);
  const cleared = sees ? new Set<string>() : await clearedAmong(db, kept.flatMap(({ answer }) => answer.lines.flat().flatMap((part) => (part.kind === "quote" ? [part.text] : []))));
  return kept.map(({ answer: { page, ...answer }, sawCalls }) => {
    const kinds = new Map(answer.sources.map((source) => [source.id, source.kind]));
    const closed = new Set(answer.sources.filter((source) => source.kind === "page" && !(source.link !== null && isOpen(pages, source.link))).map((source) => source.id));
    const says = (text: string) => [{ kind: "text" as const, text, source: null }];
    const lines = answer.lines.map((line) => {
      if (line.some((part) => part.source !== null && closed.has(part.source))) return says(NO_PAGE);
      const hidden = !sees && line.some((part) => (part.kind === "quote" ? !cleared.has(part.text) : sawCalls && part.source !== null && kinds.get(part.source) === "quote"));
      return hidden ? says(NO_QUOTE) : line;
    });
    const used = new Set(lines.flat().map((part) => part.source));
    const sources = withoutClosed(pages, answer.sources.filter((source) => used.has(source.id)))
      // The name of a call is for those who can open it.
      .map((source) => (source.kind === "quote" && !sees && sawCalls ? { ...source, label: "A customer, marked safe to use", detail: null } : source));
    return { ...answer, lines, sources, ...(page && isOpen(pages, page.link) && { page }) };
  });
}

async function clearedAmong(db: Db, texts: readonly string[]): Promise<Set<string>> {
  if (texts.length === 0) return new Set();
  const rows = await db.select({ text: quotes.text }).from(quotes).leftJoin(utterances, eq(utterances.id, quotes.utteranceId)).leftJoin(calls, itsCall)
    .where(and(eq(quotes.approvedForUse, true), customersOnly, sql`${quotes.text} in (select value from json_each(${JSON.stringify([...new Set(texts)])}))`));
  return new Set(rows.map((row) => row.text));
}
