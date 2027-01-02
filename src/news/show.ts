// What was found, for each place that shows it: a company's page, its brief,
// Signals and automations. And the two things a person decides: an owner turns
// the look on for a list, and the team puts a piece of news away.
import { and, desc, eq, gt, isNull, sql, type SQL } from "drizzle-orm";
import { aiState } from "../ai/index.ts";
import type { Happened } from "../automations/words.ts";
import { readFacts } from "../brain/index.ts";
import { mayEdit, type Person } from "../brain/person.ts";
import type { z } from "zod";
import type { newsVisit, newsWatch, NewsView } from "../core/api/news.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf, isOwner } from "../core/auth/guard.ts";
import { localDay } from "../core/dates.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Role } from "../core/http.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { accountLists, companies, companyNews, SAMPLE_PREFIX } from "../db/schema.ts";
import { formatValue, readNewsWatch } from "../metrics/index.ts";
import { visitBody, visitId } from "./store.ts";

defineErrors({
  news_sample: { status: 409, what: "These companies belong to the sample, so they have no websites to read.", next: "Turn this on for a list of your own." },
});

type Row = typeof companyNews.$inferSelect;
const MOST_OF_ONE = 20, MOST_IN_SIGNALS = 30;
/** Signals is about what is new. Older news stays on the company's page. */
export const SIGNAL_DAYS = 30;
const isSample = (id: string) => id.startsWith(SAMPLE_PREFIX);

const view = (row: Pick<Row, "id" | "kind" | "title" | "sentence" | "url" | "happenedOn" | "seenAt" | "dismissedAt">, zone: string): NewsView => ({
  id: row.id, kind: row.kind, title: row.title, sentence: row.sentence, url: row.url, day: row.happenedOn ?? localDay(row.seenAt, zone), dayFrom: row.happenedOn ? "page" : "seen",
  dismissed: row.dismissedAt !== null, sample: isSample(row.id),
});
const newest = [desc(sql`coalesce(${companyNews.happenedOn}, date(${companyNews.seenAt} / 1000, 'unixepoch'))`), desc(companyNews.id)];

export async function newsOfCompany(db: Db, workspace: Workspace, companyId: string): Promise<{ watched: boolean; last: z.output<typeof newsVisit> | null; items: NewsView[] }> {
  // One question for all of it, because an evening's briefs ask this for each company, and D1 answers only so many in one run.
  const rows = await db.all<{ watched: number; visit: string | null; visitedAt: number | null; id: string | null; kind: Row["kind"]; title: string; sentence: string; url: string; happenedOn: string | null; seenAt: number }>(sql`
    select exists (select 1 from account_list_companies m join account_lists l on l.id = m.list_id where l.watch_news = 1 and m.company_id = ${companyId}) as watched,
      o.body_json as visit, o.updated_at as visitedAt, n.id, n.kind, n.title, n.sentence, n.url, n.happened_on as happenedOn, n.seen_at as seenAt
    from (select 1) left join outputs o on o.id = ${visitId(companyId)} left join company_news n on n.company_id = ${companyId} and n.dismissed_at is null
    order by coalesce(n.happened_on, date(n.seen_at / 1000, 'unixepoch')) desc, n.id desc limit ${MOST_OF_ONE}`);
  const { watched, visit, visitedAt } = rows[0]!, zone = workspace.timeZone, body = visit === null ? null : visitBody.parse(JSON.parse(visit));
  return {
    watched: watched === 1, last: body && visitedAt !== null ? { on: localDay(new Date(visitedAt), zone), state: body.state, left: body.left } : null,
    items: rows.flatMap(({ id, seenAt, ...one }) => (id === null ? [] : [view({ ...one, id, seenAt: new Date(seenAt), dismissedAt: null }, zone)])),
  };
}

/** For Signals. What someone dismissed is there for the team, to bring it back. */
export async function newsForSignals(db: Db, workspace: Workspace, now: Date, canEdit: boolean): Promise<{ watching: boolean; items: (NewsView & { company: { id: string; name: string } })[] }> {
  // Two queries and no batch(): a batch loses columns that share a name.
  const [[list], rows] = await Promise.all([
    db.select({ id: accountLists.id }).from(accountLists).where(eq(accountLists.watchNews, true)).limit(1),
    db.select({ news: companyNews, name: companies.name }).from(companyNews).innerJoin(companies, eq(companies.id, companyNews.companyId))
      .where(and(gt(companyNews.seenAt, new Date(now.getTime() - SIGNAL_DAYS * 86_400_000)), canEdit ? undefined : isNull(companyNews.dismissedAt))).orderBy(desc(companyNews.seenAt), ...newest).limit(MOST_IN_SIGNALS),
  ]);
  return { watching: list !== undefined, items: rows.map(({ news, name }) => ({ ...view(news, workspace.timeZone), company: { id: news.companyId, name } })) };
}

/** On a list's page: whether it is on, how far it is, and what keeps it from finding more. */
export async function newsOfList({ env, db, now, role }: { env: Env; db: Db; now: Date; role: Role }, listId: string): Promise<z.output<typeof newsWatch>> {
  const [found, ai, personas] = await Promise.all([readNewsWatch(db, listId), role === "reader" ? null : aiState(env, db, now), readFacts(db, { types: ["persona"] })]);
  const count = (value: number) => formatValue(value, "count", null);
  return {
    on: found.on, canSwitch: role === "owner" && !isSample(listId), ai, looked: count(found.looked), waiting: count(found.waiting), found: count(found.found), refused: found.refused, failed: found.failed, noWebsite: found.noWebsite,
    notes: found.on && personas.length === 0 ? ["No approved fact says which teams you serve, so open jobs aren't compared with them. You can add one in Brain, such as persona.office_manager."] : [],
  };
}

export async function watchList(db: Db, by: Person, listId: string, on: boolean): Promise<void> {
  if (isSample(listId)) throw new AppError("news_sample");
  await changeIf(db, { no_access: isOwner(db, by.id), not_found: sql`exists (select 1 from account_lists where id = ${listId})` }, [
    db.update(accountLists).set({ watchNews: on }).where(eq(accountLists.id, listId)),
    auditInsert(db, { actorId: by.id, action: "account_list.watch", targetKind: "account_list", targetId: listId, result: "ok", ipHash: by.ipHash }),
  ]);
}

/** Dismissed news keeps its fingerprint, so it doesn't come back by itself. */
export async function dismissNews(db: Db, by: Person, id: string, dismissed: boolean, now: Date): Promise<void> {
  await changeIf(db, { no_access: mayEdit(db, by), not_found: sql`exists (select 1 from company_news where id = ${id})` }, [
    db.update(companyNews).set({ dismissedAt: dismissed ? now : null }).where(eq(companyNews.id, id)),
    auditInsert(db, { actorId: by.id, action: "company_news.dismiss", targetKind: "company_news", targetId: id, result: "ok", ipHash: by.ipHash }),
  ]);
}

const SAYS: Record<Row["kind"], string> = {
  funding: "A company on your list has new funding.", product: "A company on your list has a new product.", place: "A company on your list opens a new office or starts in a new region.",
  hiring: "A company on your list is hiring for a team you serve.", tool: "A company on your list names a tool you look for in a job ad.", merger: "A company on your list buys, joins or is bought by another one.",
};
/**
 * What an automation can act on: each piece of news once, under the same key
 * however often it is asked for. `say` holds no name, as everywhere, so the
 * company's stands apart. The sentence from the website stays out.
 */
export async function newsEvents(db: Db, { since, sample }: { since: Date; sample: boolean }, most = 100): Promise<(Happened & { kind: Row["kind"]; company: string })[]> {
  const real: SQL | undefined = sample ? undefined : sql`${companyNews.id} not glob ${`${SAMPLE_PREFIX}*`}`;
  const rows = await db.select({ news: companyNews, name: companies.name }).from(companyNews).innerJoin(companies, eq(companies.id, companyNews.companyId))
    .where(and(gt(companyNews.seenAt, since), isNull(companyNews.dismissedAt), real)).orderBy(desc(companyNews.seenAt), desc(companyNews.id)).limit(most);
  return rows.map(({ news, name }) => ({ key: `company_news:${news.id}`, at: news.seenAt, say: SAYS[news.kind], name: null, kind: news.kind, company: name, next: "Open the company under Accounts in Groundroot to read the sentence and its source.", page: `/m/accounts?${new URLSearchParams({ company: news.companyId })}` }));
}
