// What the page "Internal links" shows.
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { aiState } from "../ai/index.ts";
import { PER_ROUND } from "../core/api/links.ts";
import type { ReadContext } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { linkSuggestions, SAMPLE_PREFIX, user } from "../db/schema.ts";
import { countRound } from "../metrics/links.ts";
import type { LinksBody } from "../modules/write/output.ts";
import { listSitePages } from "../site/index.ts";
import { pageNotes, startedAt } from "./store.ts";

const MOST = 1_000;
const isSample = sql`${linkSuggestions.id} glob ${`${SAMPLE_PREFIX}*`}`;
/** Your own as soon as your website's pages are known, and the sample's until then. Never both. */
export async function suggestions(db: Db, status?: "approved") {
  const pages = await listSitePages(db), sample = pages.every((page) => page.sample);
  const rows = await db.select({ row: linkSuggestions, by: user.name }).from(linkSuggestions).leftJoin(user, eq(user.id, linkSuggestions.decidedBy))
    .where(and(sample ? isSample : sql`not ${isSample}`, status && inArray(linkSuggestions.status, [status]))).orderBy(linkSuggestions.fromUrl, desc(linkSuggestions.createdAt), linkSuggestions.id).limit(MOST);
  return { sample, pages, rows: rows.map(({ row, by }) => ({ ...row, by })), titles: new Map(pages.map((page) => [page.url, page.title])) };
}

export async function readLinks({ env, db, now, role }: ReadContext): Promise<LinksBody> {
  const canEdit = role !== "reader";
  const [{ sample, pages, rows, titles }, ai, notes, started] = await Promise.all([suggestions(db, canEdit ? undefined : "approved"), aiState(env, db, now), pageNotes(db), startedAt(db)]);
  const { left, ...round } = countRound(sample ? [] : pages.map((page) => page.url), notes, started, PER_ROUND);
  const live = new Set(notes.flatMap((note) => note.live.map((to) => `${note.url} ${to}`))), gone = new Set(notes.flatMap((note) => note.gone.map((to) => `${note.url} ${to}`)));
  const page = (url: string) => ({ url, title: titles.get(url) ?? null });
  return {
    page: "links", canEdit, ai: canEdit ? ai : null, sample,
    round: { ...round, left: left.length, startedAt: started?.toISOString() ?? null, untitled: sample ? 0 : pages.filter((one) => !one.title).length },
    links: rows.map((one) => ({
      id: one.id, from: page(one.fromUrl), to: page(one.toUrl), phrase: one.phrase, sentence: one.sentence, state: one.status, by: one.by, at: one.decidedAt?.toISOString() ?? null,
      onSite: one.status !== "approved" ? null : live.has(`${one.fromUrl} ${one.toUrl}`) ? "there" : gone.has(`${one.fromUrl} ${one.toUrl}`) ? "gone" : "not_yet",
    })),
  };
}
