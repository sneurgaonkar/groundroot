// Visits the websites of companies on a list that an owner switched on: the
// list of news, the careers page and a few pages below each. Once a week per
// company, and never more pages in one night than the limit. What a page says
// is only ever material: our own rules pick sentences, and the AI points.
import { and, eq, sql } from "drizzle-orm";
import { aiState, type AskModel } from "../ai/index.ts";
import { readFacts } from "../brain/index.ts";
import { gate, publicAddress, type Fetch } from "../brain/website.ts";
import { phrase } from "../ai/verify.ts";
import { PAGES_A_COMPANY, PAGES_A_NIGHT, type NewsKind } from "../core/api/news.ts";
import { localDay } from "../core/dates.ts";
import { FREE_MAIL } from "../core/domains.ts";
import { idFrom } from "../core/ids.ts";
import type { JobContext } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { moduleSettings, outputs, SAMPLE_PREFIX } from "../db/schema.ts";
import { readRivals } from "../metrics/said-on-deals.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { holds, JOB_AD_TOOLS, jobsOn, newsOn, titleOf, type About, type Candidate } from "./find.ts";
import { jobBoard, listPages, ownPages, pageKey, pagesBelow, readNewsPage, type NewsPage } from "./page.ts";
import { AT_ONCE, pickNews } from "./pick.ts";
import { MODULE, printOf, saveVisit, VISIT, visitBody, type Visit } from "./store.ts";

export const NEWS_TABLES = ["account_lists", "account_list_companies", "company_news", "companies", "people", "owners", "user", "facts", "fact_sources", "decisions", "outputs", "ai_runs", "workspace", "module_settings"];
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** A little under a week, so that the same night comes around. */
const AGAIN = 7 * DAY - 6 * HOUR;
/** A website that doesn't want programs is asked for its rules again after this long, and for nothing else. */
const REFUSED_AGAIN = 90 * DAY;
/** News older than this goes. */
export const KEEP_NEWS_DAYS = 365;
export const NIGHT = { pages: PAGES_A_NIGHT, atOnce: 4, allMs: 240_000 };
const COMPANY_MS = 90_000, BELOW = 2;

export type Tools = { env: Env; db: Db; ask: AskModel; fetcher: Fetch; now: Date; zone: string };
type Company = { id: string; name: string; domain: string; body: string | null };
type Result = { companies: number; found: number; /** Why it stopped early. */ code: string | null };

const real = sql.raw(`not glob '${SAMPLE_PREFIX}*'`);
/** Companies on a list with the switch on. The sample's companies have no website. */
const watched = sql`select m.company_id from account_list_companies m join account_lists l on l.id = m.list_id where l.watch_news = 1 and l.id ${real}`;
/** Your personas by name: "persona.office_manager" is an office manager. */
export const teamsOf = (facts: readonly { key: string }[]): string[] => facts.map(({ key }) => key.slice(key.indexOf(".") + 1).replace(/[._]/g, " ").trim()).filter((name) => name.length >= 3);

export async function lookAtNight({ env, db, now, workspace }: JobContext, ask: AskModel, fetcher: Fetch = (url, init) => fetch(url, init), size = NIGHT): Promise<Result> {
  const none: Result = { companies: 0, found: 0, code: null };
  await db.run(sql`delete from company_news where seen_at < ${now.getTime() - KEEP_NEWS_DAYS * DAY} and id ${real}`);
  await db.delete(outputs).where(and(eq(outputs.module, MODULE), eq(outputs.kind, VISIT), sql`${outputs.id} ${real}`, sql`${outputs.subjectRef} not in (${watched})`));
  const [setting] = await db.select({ enabled: moduleSettings.enabled }).from(moduleSettings).where(eq(moduleSettings.id, MODULE));
  if (setting?.enabled === false) return none;
  const due = await db.all<Company>(sql`select c.id, c.name, c.domain, o.body_json as body from companies c left join outputs o on o.id = c.id || '_news_visit'
    where c.id in (${watched}) and c.id ${real} and coalesce(c.domain, '') <> ''
      and (o.id is null or o.updated_at < ${now.getTime()} - iif(o.body_json ->> '$.state' = 'refused', ${REFUSED_AGAIN}, ${AGAIN}))
    order by o.updated_at, c.id limit ${size.pages}`);
  // Without the AI nobody could say what is news, so nobody is visited.
  if (due.length === 0 || (await aiState(env, db, now)) !== "on") return none;

  const [personas, rivals] = await Promise.all([readFacts(db, { types: ["persona"] }), readRivals(db, false)]);
  const about = { teams: teamsOf(personas.filter(({ id }) => !id.startsWith(SAMPLE_PREFIX))), tools: [...new Set([...JOB_AD_TOOLS, ...rivals.map((one) => one.name)])] };
  const tools: Tools = { env, db, ask, fetcher, now, zone: workspace.timeZone };
  const deadline = Date.now() + size.allMs;
  let left = size.pages, companies = 0, found = 0, code: string | null = null;
  for (let at = 0; at < due.length && code === null && Date.now() < deadline;) {
    const many = Math.min(size.atOnce, Math.floor(left / PAGES_A_COMPANY));
    if (many === 0) break;
    const some = due.slice(at, at + many);
    at += many;
    for (const [i, one] of (await Promise.allSettled(some.map((company) => lookAt(tools, company, { company: company.name, ...about })))).entries()) {
      // A visit that broke off may have used all its pages.
      left -= one.status === "fulfilled" ? one.value.pages : PAGES_A_COMPANY;
      if (one.status === "fulfilled") { companies++; found += one.value.found; continue; }
      const why = codeOf(one.reason);
      // The AI won't answer the next one either. This company is first in line next time.
      if (why === "ai_off" || why === "ai_limit") { code = why; continue; }
      await recordError(db, why, "job:company_news");
      await saveVisit(db, some[i]!.id, { ...before(some[i]!), state: "failed" }, now);
    }
  }
  return { companies, found, code };
}

const before = ({ body }: Company): Visit => visitBody.catch({ state: "ok", left: [], read: [], judged: [] }).parse(body === null ? null : JSON.parse(body));

async function lookAt(tools: Tools, company: Company, about: About): Promise<{ pages: number; found: number }> {
  const { db, now, fetcher } = tools;
  const old = before(company), deadline = Date.now() + COMPANY_MS;
  // A CRM can hold the address of someone's mailbox as the company's website. What Gmail publishes isn't news about that company.
  const start = FREE_MAIL.has(company.domain.toLowerCase().replace(/^www\./, "")) ? null : publicAddress(company.domain), mine = ownPages(start?.hostname ?? "");
  const door = gate(fetcher, undefined, deadline);
  let pages = 0;
  const readOne = async (url: URL, may: (url: URL) => boolean) => {
    if (pages >= PAGES_A_COMPANY || Date.now() >= deadline) return { state: "failed" as const };
    pages++;
    return readNewsPage(fetcher, url.href, may, door, deadline);
  };
  const home = start ? await readOne(start, mine) : { state: "failed" as const };
  if (home.state !== "ok") { await saveVisit(db, company.id, { ...old, state: home.state, left: [] }, now); return { pages, found: 0 }; }

  const today = localDay(now, tools.zone), { news, careers } = listPages(home.page, mine);
  const found: { page: NewsPage; candidates: Candidate[] }[] = [];
  const left: Visit["left"] = [], read = new Set(old.read);
  const fresh: string[] = [];
  /** The newest pages below a list that weren't read before. */
  const below = async (list: NewsPage, may: (url: URL) => boolean, take: (page: NewsPage) => Candidate[]) => {
    let more = BELOW;
    for (const url of pagesBelow(list, may)) {
      const print = await printOf(pageKey(url));
      if (read.has(print)) continue;
      if (more-- === 0) break;
      const one = await readOne(url, may);
      if (one.state === "ok") { fresh.push(print); found.push({ page: one.page, candidates: take(one.page) }); }
    }
  };
  if (news) {
    const list = await readOne(news, mine);
    if (list.state === "refused") left.push("news");
    if (list.state === "ok") {
      // The article first: its sentence says more than a headline in a list.
      await below(list.page, mine, (page) => newsOn(page, about, today));
      found.push({ page: list.page, candidates: newsOn(list.page, about, today) });
    }
  }
  if (careers && about.teams.length + about.tools.length > 0) {
    const list = await readOne(careers, mine);
    if (list.state === "refused") left.push("careers");
    if (list.state === "ok") {
      found.push({ page: list.page, candidates: jobsOn(list.page, about, false) });
      const board = jobBoard(list.page), posted = board ? await readOne(board.url, board.mine) : null;
      if (posted?.state === "ok") found.push({ page: posted.page, candidates: jobsOn(posted.page, about, false) });
      const [jobs, may] = posted?.state === "ok" ? [posted.page, board!.mine] : [list.page, mine];
      await below(jobs, may, (page) => jobsOn(page, about, true));
    }
  }
  const visit: Visit = { state: "ok", left, read: [...old.read, ...fresh], judged: old.judged };
  try {
    const count = await judge(tools, company, found, visit);
    await saveVisit(db, company.id, visit, now);
    return { pages, found: count };
  } catch (error) {
    // No answer that makes sense, twice. The same pages are read again in a week.
    if (codeOf(error) !== "ai_unreadable") throw error;
    await saveVisit(db, company.id, { ...old, state: "unclear", left }, now);
    return { pages, found: 0 };
  }
}

/** Asks about sentences nobody judged yet, and keeps what holds. */
async function judge(tools: Tools, company: Company, found: readonly { page: NewsPage; candidates: Candidate[] }[], visit: Visit): Promise<number> {
  const { env, db, now, ask } = tools;
  const judged = new Set(visit.judged), open: { candidate: Candidate; page: NewsPage; print: string }[] = [];
  for (const { page, candidates } of found) for (const candidate of candidates) {
    const print = await printOf(candidate.sentence);
    if (judged.has(print)) continue;
    judged.add(print);
    open.push({ candidate, page, print });
  }
  const known = await peopleIn(db, open.map(({ candidate }) => candidate.sentence).join("\n"));
  const asked = open.filter(({ candidate }) => !known.some((name) => phrase(name).test(candidate.sentence)));
  let count = 0;
  for (let at = 0; at < asked.length; at += AT_ONCE) {
    const some = asked.slice(at, at + AT_ONCE);
    for (const { candidate, kind } of await pickNews({ env, db, now }, ask, company.name, some.map((one) => one.candidate))) {
      const { page } = some.find((one) => one.candidate === candidate)!;
      if (holds(candidate, kind, page, company.name)) count += await keep(db, company.id, candidate, kind, now);
    }
  }
  visit.judged = [...visit.judged, ...open.map(({ print }) => print)];
  return count;
}

/** Everyone your CRM or Groundroot knows whose name stands in these sentences. */
async function peopleIn(db: Db, text: string): Promise<string[]> {
  if (text === "") return [];
  const lower = text.toLowerCase();
  const rows = await db.all<{ name: string }>(sql`select distinct name from (select name from people union all select name from owners union all select name from user) where length(name) >= 4 and instr(${lower}, lower(name)) > 0`);
  return rows.map(({ name }) => name);
}

/** The same event is kept once: of one kind on one day, or the same open job, or the same tool. Turned off in the meantime, nothing is kept. */
async function keep(db: Db, companyId: string, { sentence, url, day, name }: Candidate, kind: NewsKind, now: Date): Promise<number> {
  const fingerprint = await idFrom("", companyId, kind, kind === "tool" ? name : day ?? sentence.toLowerCase());
  const at = now.getTime();
  const { meta } = await db.run(sql`insert into company_news (id, created_at, updated_at, company_id, kind, title, sentence, url, happened_on, seen_at, fingerprint)
    select ${fingerprint}, ${at}, ${at}, ${companyId}, ${kind}, ${titleOf(kind, name)}, ${sentence}, ${url}, ${day}, ${at}, ${fingerprint}
    where ${companyId} in (${watched}) and exists (select 1 from companies where id = ${companyId}) on conflict do nothing`);
  return meta.changes;
}
