// What to write about next. Ideas are worked out each time from search numbers
// and approved answers to buyers' questions, and stored only once a person takes
// or drops one. The fingerprint of a dropped idea stays, so it doesn't come back.
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import { allWords, stem, stemsOf } from "../ai/claims.ts";
import { unsafe } from "../ask/words.ts";
import { readFacts } from "../brain/index.ts";
import { textOf } from "../brain/playbook.ts";
import { mayEdit } from "../brain/person.ts";
import type { studioApi } from "../core/api/studio.ts";
import type { draftView } from "../core/api/write.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import { fingerprint } from "../core/crypto.ts";
import { localDay } from "../core/dates.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Actor } from "../core/http.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { outputs, topics, user } from "../db/schema.ts";
import { readSearchGaps, type SearchGap } from "../metrics/index.ts";
import type { Period } from "../metrics/types.ts";
import { listSitePages, pathOf } from "../site/index.ts";

defineErrors({
  topic_known: { status: 409, what: "This topic is already on the list, or someone dropped it.", next: "Look for it in the list and under Dropped. You can bring a dropped one back." },
  topic_changed: { status: 409, what: "Someone else changed this topic since you opened it, so nothing was saved.", next: "Copy what you typed, reload the page and put in what is missing." },
  topic_taken: { status: 409, what: "This topic already has a draft, or it was dropped or deleted.", next: "Reload the topics to see where it stands." },
  topic_owner: { status: 400, what: "The person you chose can't write drafts here any more.", next: "Choose someone else, or nobody." },
  topic_question_gone: { status: 409, what: "The answer to this buyer's question isn't approved for the public any more, so no draft was started.", next: "Approve it again in the Brain. Or give the topic a title in your own words, then start." },
  topics_full: { status: 409, what: "There are already 500 topics, which is the most we keep.", next: "Delete some that are done, then try again. Keep the dropped ones, or their ideas come back." },
});

const MOST = 500;
const SHOWN = 12;
type By = { env: Env; db: Db; actor: Pick<Actor, "id">; ipHash: string };
type Reading = { env: Env; db: Db; now: Date; workspace: Workspace };
type Row = typeof topics.$inferSelect;

/** The same words in another order, or in the plural, are the same idea. */
export function keyOf(title: string): string {
  const stems = [...stemsOf(title)].sort();
  return stems.length > 0 ? stems.join(" ") : title.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}
const printOf = (env: Env, title: string) => fingerprint(env.ENCRYPTION_SECRET, "topic", keyOf(title));

// --- Does a page say it already? ---

export type Repeats = { title: string; url: string };
type Page = Repeats & { stems: Set<string> };
async function readPages({ db, workspace }: Pick<Reading, "db" | "workspace">): Promise<Page[]> {
  const own = new Set(allWords(workspace.name).map(stem));
  return (await listSitePages(db)).map(({ url, title }) => ({ url, title: title ?? pathOf(url), stems: new Set([...stemsOf(`${title ?? ""} ${pathOf(url)}`)].filter((word) => !own.has(word))) }));
}
/** A guess by words alone: most of what the topic says is in the page's title and address. */
export function repeatOf(title: string, pages: readonly Page[]): Repeats | null {
  const words = [...stemsOf(title)];
  let best: { page: Page; shared: number } | null = null;
  for (const page of pages) {
    const shared = words.filter((word) => page.stems.has(word)).length;
    if (shared < 2 || shared < words.length * 0.6) continue;
    if (!best || shared > best.shared || (shared === best.shared && page.stems.size < best.page.stems.size)) best = { page, shared };
  }
  return best && { title: best.page.title, url: best.page.url };
}

// --- Ideas ---

export type Idea = { origin: "search" | "question"; ref: string; title: string; brief: string; gap: SearchGap | null };
const ABOUT_GAP: Record<SearchGap["kind"], (page: string) => string> = {
  next_page: (page) => `People search for this, and ${page} shows up just below the first page of results. Decide first: make that page a better answer, or write a new one.`,
  rarely_clicked: (page) => `People see ${page} for this search and rarely choose it. A title and an opening that answer the search can be enough.`,
};

async function searchIdeas(ctx: Reading): Promise<{ ideas: Idea[]; sample: boolean; notes: string[]; period: Period } | null> {
  const found = await readSearchGaps(ctx);
  if (!found) return null;
  const seen = new Set<string>();
  // A search can hold anything that someone typed, also an address.
  const ideas = found.gaps.filter(({ query }) => !unsafe(query)).flatMap((gap): Idea[] => {
    const key = keyOf(gap.query);
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ origin: "search", ref: gap.query.slice(0, 500), title: gap.query.slice(0, 200), brief: ABOUT_GAP[gap.kind](gap.page).slice(0, 2_000), gap }];
  });
  return { ideas, sample: found.sample, notes: found.notes, period: found.period };
}

/** Only questions with an answer that may be said outside. */
async function questionIdeas(db: Db): Promise<Idea[]> {
  return (await readFacts(db, { types: ["buyer_question"] })).flatMap((fact) => {
    const question = textOf(fact.valueJson, "question");
    return question && !unsafe(question) ? [{ origin: "question" as const, ref: fact.key, title: question.slice(0, 200), brief: "A question buyers ask. The approved answer is in the Playbook.", gap: null }] : [];
  });
}

export type TopicView = {
  id: string; title: string; brief: string | null; status: Row["status"]; origin: Row["origin"]; dueOn: string | null; late: boolean;
  owner: { id: string; name: string } | null; draft: { id: string; title: string } | null; repeats: Repeats | null; mark: string;
};
export type IdeaView = Omit<Idea, "brief"> & { repeats: Repeats | null };
export type TopicsPage = { topics: TopicView[]; people: { id: string; name: string }[]; search: { ideas: IdeaView[]; more: number; sample: boolean; notes: string[]; period: Period } | null; questions: { ideas: IdeaView[]; more: number }; pages: number };

const title = sql<string>`json_extract(${outputs.bodyJson}, '$.title')`;
export async function readTopics(ctx: Reading): Promise<TopicsPage> {
  const { env, db, now, workspace } = ctx;
  const today = localDay(now, workspace.timeZone);
  const [rows, people, search, questions, pages] = await Promise.all([
    db.select({ row: topics, owner: { id: user.id, name: user.name }, draft: { id: outputs.id, title } }).from(topics).leftJoin(user, eq(user.id, topics.ownerId)).leftJoin(outputs, eq(outputs.id, topics.outputId)).orderBy(sql`${topics.dueOn} is null`, asc(topics.dueOn), asc(topics.title), topics.id).limit(MOST),
    db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.role, ["owner", "editor"])).orderBy(user.name, user.id).limit(200),
    searchIdeas(ctx), questionIdeas(db), readPages(ctx),
  ]);
  const prints = new Set(rows.map(({ row }) => row.fingerprint)), keys = new Set(rows.map(({ row }) => keyOf(row.title)));
  const fresh = async (ideas: Idea[]) => {
    const known = await Promise.all(ideas.map(async (idea) => keys.has(keyOf(idea.title)) || prints.has(await printOf(env, idea.title))));
    const left = ideas.filter((_, i) => !known[i]);
    return { ideas: left.slice(0, SHOWN).map(({ brief: _brief, ...idea }): IdeaView => ({ ...idea, repeats: repeatOf(idea.title, pages) })), more: Math.max(0, left.length - SHOWN) };
  };
  return {
    topics: rows.map(({ row, owner, draft }) => ({
      id: row.id, title: row.title, brief: row.brief, status: row.status, origin: row.origin, dueOn: row.dueOn, late: row.dueOn !== null && row.dueOn < today && row.status !== "done" && row.status !== "dropped",
      owner, draft, repeats: row.status === "done" || row.status === "dropped" ? null : repeatOf(row.title, pages), mark: String(row.updatedAt.getTime()),
    })),
    people, search: search && { ...await fresh(search.ideas), sample: search.sample, notes: search.notes, period: search.period }, questions: await fresh(questions), pages: pages.length,
  };
}

// --- Changes ---

const full = sql`(select count(*) from topics) < ${MOST}`;
const log = ({ db, actor, ipHash }: By, action: string, id: string) => auditInsert(db, { actorId: actor.id, action, targetKind: "topic", targetId: id, result: "ok", ipHash });
/** Set from what one row has at the moment of the change. */
const later = (seen: Date) => new Date(Math.max(Date.now(), seen.getTime() + 1));

type Fields = z.output<(typeof studioApi)["saveTopic"]["body"]>;
export async function saveTopic(by: By, id: string, { mark, ...fields }: Fields): Promise<void> {
  const { env, db, actor, ipHash } = by;
  const next = { ...fields, brief: fields.brief || null };
  const [now] = await db.select().from(topics).where(eq(topics.id, id)).limit(1);
  // The same request again.
  if (now && (["title", "brief", "status", "ownerId", "dueOn"] as const).every((name) => now[name] === next[name])) return;
  if (mark !== (now ? String(now.updatedAt.getTime()) : null)) throw new AppError(now || mark === null ? "topic_changed" : "not_found");
  const checks = { no_access: mayEdit(db, { id: actor.id, ipHash }), topic_owner: sql`(${next.ownerId} is null or exists (select 1 from ${user} where ${user.id} = ${next.ownerId} and ${user.role} in ('owner', 'editor')))` };
  if (now) {
    // With another title it isn't the buyer's question any more, but a person's own words.
    const own = now.title === next.title ? {} : { origin: "person" as const, originRef: null };
    await changeIf(db, { ...checks, topic_changed: sql`exists (select 1 from topics where id = ${id} and updated_at = ${now.updatedAt.getTime()})` }, [
      db.update(topics).set({ ...next, ...own, updatedAt: later(now.updatedAt) }).where(eq(topics.id, id)), log(by, "topic.edit", id),
    ]);
    return;
  }
  const print = await printOf(env, next.title);
  await changeIf(db, { ...checks, topic_known: sql`not exists (select 1 from topics where fingerprint = ${print})`, topics_full: full }, [
    db.insert(topics).values({ id, ...next, origin: "person", fingerprint: print }), log(by, "topic.add", id),
  ]);
}

type Decision = z.output<(typeof studioApi)["decideIdea"]["body"]>;
/** The idea is worked out again here, so what lands in the list is what our data says. */
export async function decideIdea(by: By & Reading, id: string, { origin, ref, to }: Decision): Promise<void> {
  const { env, db, actor, ipHash } = by;
  const ideas = origin === "search" ? (await searchIdeas(by))?.ideas ?? [] : await questionIdeas(db);
  const idea = ideas.find((one) => one.ref === ref);
  if (!idea) throw new AppError("not_found");
  const print = await printOf(env, idea.title);
  const [there] = await db.select({ status: topics.status }).from(topics).where(eq(topics.fingerprint, print)).limit(1);
  // Asked twice, or by two people at once.
  if (there?.status === to) return;
  await changeIf(db, { no_access: mayEdit(db, { id: actor.id, ipHash }), topic_known: sql`not exists (select 1 from topics where fingerprint = ${print})`, topics_full: full }, [
    db.insert(topics).values({ id, title: idea.title, brief: idea.brief, status: to, origin, originRef: ref, fingerprint: print }), log(by, to === "dropped" ? "topic.drop" : "topic.add", id),
  ]);
}

/** Deleting forgets it was ever there. To keep an idea away, a person drops it. */
export async function deleteTopic(by: By, id: string): Promise<void> {
  const { db, actor, ipHash } = by;
  const [there] = await db.select({ id: topics.id }).from(topics).where(eq(topics.id, id)).limit(1);
  if (!there) return;
  await changeIf(db, { no_access: mayEdit(db, { id: actor.id, ipHash }) }, [db.delete(topics).where(eq(topics.id, id)), log(by, "topic.delete", id)]);
}

// --- Its draft ---

export const isFree = (id: string) => sql`exists (select 1 from topics t where t.id = ${id} and t.status <> 'dropped' and t.output_id is null)`;
/** For the same batch as the draft itself, so there is never one without the other. */
export const linkTopic = (db: Db, id: string, outputId: string, now: Date) => db.update(topics).set({ outputId, status: "writing", updatedAt: now }).where(and(eq(topics.id, id), sql`${topics.outputId} is null`));

/** The topic a new draft is for, if it may have one now. */
export async function findLinked({ db }: { db: Db }, id: string): Promise<Pick<Row, "title" | "brief">> {
  const [row] = await db.select().from(topics).where(eq(topics.id, id)).limit(1);
  if (!row || row.outputId !== null || row.status === "dropped") throw new AppError("topic_taken");
  if (row.origin === "question" && !(await questionIdeas(db)).some((idea) => idea.ref === row.originRef)) throw new AppError("topic_question_gone");
  return row;
}
export async function topicFor(db: Db, outputId: string): Promise<z.output<typeof draftView>["topic"]> {
  return (await db.select({ id: topics.id, title: topics.title }).from(topics).where(eq(topics.outputId, outputId)).limit(1))[0] ?? null;
}
