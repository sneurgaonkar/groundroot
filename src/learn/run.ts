// Sets up the Brain in the background: reads the website, the help docs and the
// files, then looks at what others say. It only adds drafts. Its row in
// `outputs` says how far it is, and each step writes only its own part of it,
// so a step that runs twice counts once.
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { aiState, askModel, type AskModel } from "../ai/index.ts";
import { searchWeb, type SearchWeb } from "../ai/search.ts";
import { SECTIONS } from "../brain/sections.ts";
import type { Fetch } from "../brain/website.ts";
import { publicAddress } from "../brain/website.ts";
import { auditInsert } from "../core/audit.ts";
import type { API } from "../core/contract.ts";
import type { learnRun } from "../core/api/learn.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import { openDb, type Db } from "../db/index.ts";
import { jobs, outputs, type Json } from "../db/schema.ts";
import type { RunStep } from "../ops/backup.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { finishFailed, finishOk, keepLock, takeLock } from "../ops/locks.ts";
import { dropFiles, openFile } from "./files.ts";
import { planPages, readPages, type Place, type Text } from "./pages.ts";
import { addRival, countAdded, findFacts, MOST_OF, saveRival, type ReadContext, type Rival } from "./read.ts";
import { learnFromOthers, learnRival, learnWho, lookUp, MOST_RIVALS } from "./research.ts";

defineErrors({
  learn_running: { status: 409, what: "Groundroot is already reading for the Brain.", next: "Wait until it's done, then add more." },
  learn_not_started: { status: 503, what: "The setup of the Brain couldn't be started.", next: "Nothing was read. Try again in a few minutes." },
  search_nobody: { status: 409, what: "We couldn't tell your company's name and kind of product from your first page, so we didn't search the web.", next: "Add your competitors by hand." },
  learn_stopped: { status: 500, what: "The setup of the Brain stopped before it was done.", next: "What it found until then is kept as drafts. Start it again, and it goes on with what is missing." },
});

export const LOCK = "learn";
const LOCK_MINUTES = 30;
const KIND = "learn";
const PAGES_PER_STEP = 12;
/** A file in more than one step: this stands in the name of each one after the first. */
const MORE = ", more";

export type LearnWork = { work: "learn" };
type Start = z.output<typeof API.startLearning.body>;

const sourceRow = z.object({ kind: z.enum(["person", "website", "document", "call", "import", "web"]), ref: z.string(), quote: z.string().optional() });
const rivalRow = z.object({ name: z.string(), statement: z.string(), sources: z.array(sourceRow) });
const stepRow = z.object({ part: z.enum(["website", "docs", "files", "web"]), read: z.number(), dropped: z.number(), unread: z.array(z.object({ ref: z.string(), why: z.string() })), rivals: z.array(rivalRow) });
const state = z.object({
  asked: z.object({ website: z.string().nullable(), docs: z.string().nullable(), files: z.array(z.string()), teamOnly: z.boolean(), web: z.boolean() }),
  fileNames: z.array(z.string()),
  at: z.enum(["website", "docs", "files", "web", "done"]),
  totals: z.record(z.string(), z.object({ total: z.number(), left: z.number() })),
  /** By the name of the step, so that a second try takes the place of the first. */
  steps: z.record(z.string(), stepRow),
  /** Why a whole part was left out. */
  skipped: z.record(z.string(), z.string()),
  // A change to null takes the field out, because that is how json_patch reads it.
  finishedAt: z.number().nullable().default(null), code: z.string().nullable().default(null),
});
type State = z.output<typeof state>;
type Step = State["steps"][string];

const read = async (db: Db, id: string): Promise<{ state: State; createdAt: Date }> => {
  const [row] = await db.select().from(outputs).where(eq(outputs.id, id)).limit(1);
  const known = state.safeParse(row?.bodyJson);
  if (!row || !known.success) throw new AppError("learn_stopped");
  return { state: known.data, createdAt: row.createdAt };
};
/** Only the given parts change, in one statement, so that two steps can't undo each other. */
const save = (db: Db, id: string, change: Record<string, Json>) =>
  db.update(outputs).set({ bodyJson: sql`json_patch(${outputs.bodyJson}, ${JSON.stringify(change)})`, updatedAt: new Date() }).where(eq(outputs.id, id));

/** Starts reading. What is wrong with an address is said now, and not when nobody is looking any more. */
export async function startLearning(env: Env, db: Db, asked: Start, by: { id: string; ipHash: string }, own: string, now: Date): Promise<void> {
  const fields = Object.fromEntries((["website", "docs"] as const).filter((name) => asked[name] !== null && !publicAddress(asked[name]!, own)).map((name) => [name, "Enter the address of a public page that starts with https, such as https://quillmere.example."]));
  if (Object.keys(fields).length > 0) throw new AppError("website_address", fields);
  const ai = await aiState(env, db, now);
  if (ai !== "on") throw new AppError(ai === "off" ? "ai_off" : "ai_limit");
  const files = await Promise.all(asked.files.map((id) => openFile(env, id)));
  const id = `learn-${newId()}`;
  if (!(await takeLock(db, LOCK, id, now, LOCK_MINUTES))) throw new AppError("learn_running");
  const body: State = {
    asked: { ...asked, website: asked.website && publicAddress(asked.website, own)!.href, docs: asked.docs && publicAddress(asked.docs, own)!.href, web: asked.web && asked.website !== null },
    fileNames: files.map(({ name }) => name), at: asked.website ? "website" : asked.docs ? "docs" : "files", totals: {}, steps: {}, skipped: {}, finishedAt: null, code: null,
  };
  try {
    await db.batch([
      db.insert(outputs).values({ id, module: "brain", kind: KIND, bodyJson: body as Json, sourcesJson: [], status: "draft", createdBy: by.id, createdAt: now, updatedAt: now }),
      auditInsert(db, { actorId: by.id, action: "brain.learn", targetKind: "brain", targetId: id, result: "ok", ipHash: by.ipHash }),
    ]);
    await env.BACKUP.create({ id, params: { work: "learn" } });
  } catch (error) {
    await fail(db, id, codeOf(error), now);
    throw new AppError("learn_not_started");
  }
}
async function fail(db: Db, id: string, code: string, now: Date): Promise<void> {
  await recordError(db, code, "job:learn");
  await save(db, id, { code, finishedAt: now.getTime() });
  await finishFailed(db, LOCK, id, code);
}

export type LearnTools = { ask: AskModel; search: SearchWeb; fetcher: Fetch; recipe: (db: Db) => Promise<string>; now?: () => Date; timeoutMs?: number };
/** Why one part can be left out while the others go on. Anything else ends the run. */
const LEAVES_OUT = (code: string): boolean => /^(?:website|search)_/.test(code) || code.startsWith("ai_") || code === "learn_file_gone";
const STOPS = ["ai_off", "ai_limit"];

export async function runLearn(env: Env, id: string, step: RunStep, tools: LearnTools): Promise<{ bytes: number }> {
  const db = openDb(env), { ask, search, fetcher, now = () => new Date(), timeoutMs } = tools;
  // Every step asks whether this run still holds the lock, and gives no one's words back, because Cloudflare keeps what a step returns.
  const begin = async (): Promise<{ body: State; ctx: ReadContext }> => {
    if (!(await keepLock(db, LOCK, id, now(), LOCK_MINUTES))) throw new AppError("learn_stopped");
    const { state: body, createdAt } = await read(db, id);
    return { body, ctx: { env, db, ask, recipe: await tools.recipe(db), since: createdAt, timeoutMs } };
  };
  /** A reason to leave a part out is an answer and not an error. Otherwise Cloudflare would try the step four more times. */
  type Answer = { code: string | null; urls?: string[]; more?: boolean };
  const tryStep = (name: string, part: Step["part"], work: (from: Awaited<ReturnType<typeof begin>>) => Promise<Omit<Answer, "code"> & { code?: string | null }>): Promise<Answer> => step(name, async (): Promise<Answer> => {
    const from = await begin();
    try {
      const answer = await work(from);
      if (answer.code) throw new AppError(answer.code);
      return { ...answer, code: null };
    } catch (error) {
      const code = codeOf(error);
      if (!LEAVES_OUT(code)) throw error;
      await save(db, id, { skipped: { [part]: code } });
      return { code };
    }
  });
  const keep = (name: string, done: Step) => save(db, id, { steps: { [name]: done } });
  /** Reads some texts and keeps the count. Answers why nothing more can be read, if the AI is off or used up. */
  const take = async (name: string, part: Step["part"], ctx: ReadContext, texts: Text[], unread: Step["unread"], kind: "website" | "import", internal: boolean): Promise<{ code: string | null }> => {
    const { dropped, rivals, failed } = await findFacts(ctx, texts, { kind, internal }, codeOf);
    const lost = failed.flatMap(({ refs, code }) => refs.map((ref) => ({ ref, why: code })));
    await keep(name, { part, read: texts.length - lost.length, dropped, unread: [...unread, ...lost], rivals });
    return { code: failed.find(({ code }) => STOPS.includes(code))?.code ?? null };
  };

  try {
    const asked = await step("begin", async () => (await begin()).body.asked);
    // The AI is off or used up, so the rest can't be read either.
    let over = false;
    for (const part of ["website", "docs"] as const satisfies Place[]) {
      const address = asked[part];
      if (address === null || over) continue;
      const plan = await tryStep(`plan ${part}`, part, async () => {
        await save(db, id, { at: part });
        const { urls, left } = await planPages(fetcher, address, undefined, part);
        await save(db, id, { totals: { [part]: { total: urls.length, left } } });
        return { urls };
      });
      const urls = plan.urls ?? [];
      for (let at = 0; at < urls.length && !over; at += PAGES_PER_STEP) {
        const name = `read ${part} ${at / PAGES_PER_STEP + 1}`;
        const { code } = await tryStep(name, part, async ({ ctx }) => {
          const { texts, unread } = await readPages(fetcher, urls.slice(at, at + PAGES_PER_STEP), undefined);
          return take(name, part, ctx, texts, unread, "website", false);
        });
        over = code !== null && STOPS.includes(code);
      }
    }
    for (const [i, file] of asked.files.entries()) {
      if (over) break;
      for (let at = 0, more = true; more && !over; at += PAGES_PER_STEP) {
        const name = `read file ${i + 1}${at > 0 ? `${MORE} ${at / PAGES_PER_STEP}` : ""}`;
        const done = await tryStep(name, "files", async ({ ctx }) => {
          await save(db, id, { at: "files", totals: { files: { total: asked.files.length, left: 0 } } });
          const { name: title, texts, cut, skipped } = await openFile(env, file);
          const notes = at > 0 ? [] : [...(cut ? [{ ref: title, why: "cut" }] : []), ...(skipped > 0 ? [{ ref: `${title} (${skipped})`, why: "packed" }] : [])];
          return { ...await take(name, "files", ctx, texts.slice(at, at + PAGES_PER_STEP), notes, "import", asked.teamOnly), more: texts.length > at + PAGES_PER_STEP };
        });
        over = done.code !== null && STOPS.includes(done.code);
        more = done.more ?? false;
      }
    }
    if (asked.web && asked.website && !over) {
      const home = asked.website, name = "search the web";
      const first = await tryStep(name, "web", async ({ ctx, body }) => {
        await save(db, id, { at: "web", totals: { web: { total: 1, left: 0 } } });
        const page = (await readPages(fetcher, [home], undefined)).texts[0];
        const us = page ? await learnWho(ctx, page) : null;
        if (!us) throw new AppError("search_nobody");
        const all = { ...ctx, search, fetcher, own: undefined, home };
        const texts = await lookUp(all, [`${us.name} ${us.category}`, `${us.name} reviews`, `${us.name} alternatives`, `best ${us.category}`], new Set());
        const { rivals, dropped, failed } = await learnFromOthers(all, us, texts, codeOf);
        const lost = failed.flatMap(({ refs, code }) => refs.map((ref) => ({ ref, why: code })));
        await keep(name, { part: "web", read: texts.length - lost.length, dropped, unread: lost, rivals });
        await save(db, id, { totals: { web: { total: 1 + Math.min(mergeRivals([...rivalsIn(body), ...rivals]).length, MOST_RIVALS), left: 0 } } });
        return {};
      });
      for (let i = 0, more = first.code === null; i < MOST_RIVALS && more; i++) {
        const turn = `competitor ${i + 1}`;
        const done = await tryStep(turn, "web", async ({ ctx, body }) => {
          const rival = mergeRivals(rivalsIn(body))[i];
          if (!rival) return { more: false };
          const all = { ...ctx, search, fetcher, own: undefined, home };
          const texts = await lookUp(all, [`${rival.name} official website product`, `${rival.name} reviews pros and cons`], new Set());
          const { dropped } = await learnRival(all, rival, texts);
          await keep(turn, { part: "web", read: texts.length, dropped, unread: [], rivals: [] });
          return { more: true };
        });
        more = done.more ?? false;
      }
    }
    await step("finish", async () => {
      // A second try may only have the lock left to give back.
      if ((await read(db, id)).state.finishedAt !== null) { await finishOk(db, LOCK, id, now()); return true; }
      const { body } = await begin();
      // Whoever wasn't looked at closer still becomes a draft. Nothing that was found gets lost.
      for (const rival of mergeRivals(rivalsIn(body)).slice(0, MOST_OF.competitor)) await saveRival(db, rival, null);
      await dropFiles(env, asked.files);
      // When nothing could be read, the reason is the result.
      const why = Object.values(body.steps).every((one) => one.read === 0) ? Object.values(body.skipped)[0] ?? Object.values(body.steps).flatMap((one) => one.unread).find((one) => one.why.startsWith("ai_"))?.why ?? "website_unreachable" : null;
      await save(db, id, { at: "done", finishedAt: now().getTime(), code: why, steps: Object.fromEntries(Object.keys(body.steps).map((name) => [name, { rivals: [] }])) });
      await finishOk(db, LOCK, id, now());
      return true;
    });
    return { bytes: 0 };
  } catch (error) {
    const code = codeOf(error);
    await step("record failure", async () => {
      // Competitors wait for a closer look before they are saved. Now they won't get one.
      for (const rival of mergeRivals(rivalsIn((await read(db, id)).state)).slice(0, MOST_OF.competitor)) await saveRival(db, rival, null);
      await fail(db, id, code, now());
      return true;
    });
    throw error;
  }
}

const rivalsIn = (body: State): Rival[] => Object.values(body.steps).flatMap((one) => one.rivals);
/** One for each company, those with the most pages behind them first. What our own website says about it comes first, because it was read first. */
function mergeRivals(all: readonly Rival[]): Rival[] {
  const merged: Rival[] = [];
  for (const rival of all) addRival(merged, rival);
  return merged.sort((a, b) => b.sources.length - a.sources.length);
}

// --- How it stands, for the page ---

const WHY = { refused: "The website asks programs not to read these", failed: "These didn't open, or hold no text", cut: "Too long, so only the first part was read", packed: "In a .zip we read only text, Markdown and web pages. Add the other files on their own" };
const some = (refs: string[]): string => refs.length <= 3 ? refs.join(", ") : `${refs.slice(0, 3).join(", ")} and ${refs.length - 3} more`;
function notesOf({ steps, totals, skipped }: State, part: Step["part"]): string[] {
  const unread = Object.values(steps).filter((one) => one.part === part).flatMap((one) => one.unread);
  const by = (why: string) => unread.filter((one) => one.why === why).map(({ ref }) => ref);
  const code = skipped[part], left = totals[part]?.left ?? 0;
  const problem = code ? new AppError(code) : null;
  return [
    ...(problem ? [`${problem.what} ${problem.next}`] : []),
    ...(left > 0 ? [`${left.toLocaleString("en-US")} more ${left === 1 ? "page was" : "pages were"} left out. Groundroot reads the ones that say most about your product.`] : []),
    ...(["refused", "failed", "cut", "packed"] as const).flatMap((why) => (by(why).length > 0 ? [`${WHY[why]}: ${some(by(why))}.`] : [])),
    ...[...new Set(unread.filter(({ why }) => why.startsWith("ai_")).map(({ why }) => why))].map((why) => `${new AppError(why).what} Not read: ${some(by(why))}.`),
  ];
}

export async function latestRun(db: Db, now: Date): Promise<z.output<typeof learnRun> | null> {
  const [[row], [job]] = await Promise.all([
    db.select().from(outputs).where(and(eq(outputs.module, "brain"), eq(outputs.kind, KIND))).orderBy(desc(outputs.createdAt)).limit(1),
    db.select().from(jobs).where(eq(jobs.name, LOCK)).limit(1),
  ]);
  const known = state.safeParse(row?.bodyJson);
  if (!row || !known.success) return null;
  const body = known.data, { asked, at } = body;
  const holds = job?.lockToken === row.id && job.lockedUntil !== null && job.lockedUntil > now;
  const code = body.code ?? (body.finishedAt === null && !holds ? "learn_stopped" : null);
  const running = body.finishedAt === null && holds;
  const order = ["website", "docs", "files", "web", "done"] as const;
  const wanted = ([["website", asked.website], ["docs", asked.docs], ["files", asked.files.length > 0 ? body.fileNames.join(", ") : null], ["web", asked.web ? "What others say about you and your competitors" : null]] as const).filter(([, about]) => about !== null);
  const added = await countAdded(db, row.createdAt);
  const problem = code ? new AppError(code) : null;
  return {
    id: row.id, state: running ? "running" : code ? "failed" : "done", startedAt: row.createdAt.toISOString(), finishedAt: body.finishedAt === null ? null : new Date(body.finishedAt).toISOString(),
    parts: wanted.map(([part, about]) => {
      const mine = Object.entries(body.steps).filter(([, one]) => one.part === part), total = body.totals[part]?.total ?? 0;
      const through = part === "files" || part === "web" ? mine.filter(([name]) => !name.includes(MORE)).length : mine.reduce((sum, [, one]) => sum + one.read + one.unread.length, 0);
      const turn = order.indexOf(part) - order.indexOf(at);
      return {
        part, about: about!, read: Math.min(through, total), total, notes: notesOf(body, part),
        state: body.skipped[part] ? "skipped" as const : turn < 0 ? (mine.length > 0 ? "done" as const : "skipped" as const) : turn === 0 && running ? "reading" as const : turn === 0 || !running ? "skipped" as const : "waiting" as const,
      };
    }),
    found: SECTIONS.map(({ id, types }) => ({ section: id, drafts: types.reduce((sum, type) => sum + (added.get(type) ?? 0), 0) })).filter(({ drafts }) => drafts > 0),
    dropped: Object.values(body.steps).reduce((sum, one) => sum + one.dropped, 0),
    problem: problem && { what: problem.what, next: problem.next },
  };
}

export const realTools = (recipe: LearnTools["recipe"]): LearnTools => ({ ask: askModel, search: searchWeb, fetcher: (url, init) => fetch(url, init), recipe });
