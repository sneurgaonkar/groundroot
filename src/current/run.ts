// Looks at what is new after the nightly sync and suggests what may have to
// change in the Brain. It has no way to approve anything: a suggestion is a row
// that a person decides about, and a contradiction is a question.
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { askModel, type AskModel } from "../ai/index.ts";
import { openDecision, readOption, type DecisionOption } from "../brain/decisions.ts";
import { stateOf } from "../brain/playbook.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { newId } from "../core/ids.ts";
import { openDb, type Db } from "../db/index.ts";
import { decisions, outputs, proposedChanges, SAMPLE_PREFIX, workspace, type Json } from "../db/schema.ts";
import type { RunStep } from "../ops/backup.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { finishFailed, finishOk, keepLock, takeLock } from "../ops/locks.ts";
import { chunksOf } from "../voices/read.ts";
import { alike, checkChange, CURRENT_RULES, currentSchema, printOf, refOf, SAME, savedChange, type Change, type Doubt, type Idea } from "./check.ts";
import { readRefs, shownBy, showRefs } from "./refs.ts";
import { halfOf, MESSAGES, newCalls, readCallItems, readKnown, readMessages, readRecords, RECORDS, unreadPages, windowOf, type Half, type Item, type State } from "./gather.ts";

defineErrors({
  current_not_started: { status: 503, what: "The look at what is new couldn't be started.", next: "Nothing is lost. It is tried again tomorrow." },
  current_full: { status: 409, what: "Many suggestions for the Brain are waiting already.", next: "Decide about some of them. The rest is read the night after." },
  current_lost_lock: { status: 500, what: "The look at what is new took too long and was stopped.", next: "Nothing is lost. It is tried again tomorrow." },
});

export const LOCK = "keep_current";
const LOCK_MINUTES = 30;
/** What people haven't decided about yet. With this many waiting, more would only be noise. */
const MOST_OPEN = 40;
const CALLS_PER_STEP = 4;
export type CurrentWork = { work: "current" };
/** Everything a night touches. The job that starts it names them, and so does the work itself. */
export const CURRENT_TABLES = ["jobs", "outputs", "calls", "utterances", "team_messages", "people", "owners", "user", "facts", "changes", "stages", "pipelines", "forms", "sources", "quotes", "watched_pages", "proposed_changes", "decisions", "ai_runs", "workspace", "module_settings"];

const STATE_ID = "keep_current_state";
const stored = z.object({ since: z.number(), seen: z.record(z.string(), z.number()), unread: z.array(z.object({ what: z.string(), why: z.string() })) });
const idOf = ({ sample }: Half) => (sample ? SAMPLE_PREFIX : "") + STATE_ID;
export async function readState(db: Db, half: Half): Promise<{ state: State; at: Date } | null> {
  const [row] = await db.select({ body: outputs.bodyJson, at: outputs.updatedAt }).from(outputs).where(eq(outputs.id, idOf(half))).limit(1);
  const read = stored.safeParse(row?.body);
  return row && read.success ? { state: read.data, at: row.at } : null;
}
const saveState = async (db: Db, half: Half, state: State, now: Date): Promise<void> => {
  await db.insert(outputs).values({ id: idOf(half), module: "brain", kind: "keep_current", bodyJson: state, sourcesJson: [], status: "draft", createdAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: outputs.id, set: { bodyJson: state, updatedAt: now } });
};

type Units = { units: { id: string; newest: number }[]; more: number; moreSaid: number; since: number; pages: string[] };
async function look(db: Db, now: Date): Promise<Units & { half: Half; last: State | null }> {
  const half = await halfOf(db), last = (await readState(db, half))?.state ?? null, since = windowOf(last, now);
  const [{ calls, more }, records, chat, pages] = await Promise.all([newCalls(db, since, last, now, half), readRecords(db, since, half), readMessages(db, since, last, half), unreadPages(db, half)]);
  return { half, last, since, pages, more, moreSaid: chat.more, units: [...(records.length > 0 ? [{ id: RECORDS, newest: now.getTime() }] : []), ...(chat.items.length > 0 ? [{ id: MESSAGES, newest: chat.newest }] : []), ...calls] };
}

/** On a day without anything new, nothing starts and nothing is said. */
export async function startCurrent(env: Env, db: Db, now: Date): Promise<string | null> {
  const { units } = await look(db, now);
  if (units.length === 0) return null;
  const id = `current-${newId()}`;
  if (!(await takeLock(db, LOCK, id, now, LOCK_MINUTES))) return null; // Yesterday's is still at it, and takes this along.
  try {
    await env.BACKUP.create({ id, params: { work: "current" } });
  } catch (error) {
    await fail(db, id, codeOf(error));
    throw new AppError("current_not_started");
  }
  return id;
}
async function fail(db: Db, id: string, code: string): Promise<void> {
  await recordError(db, code, "job:keep_current");
  await finishFailed(db, LOCK, id, code);
}

const WHY: Record<string, string> = { ai_off: "The AI is switched off.", ai_limit: "This month's AI limit is used up.", ai_unavailable: "The AI didn't answer.", ai_unreadable: "The AI's answer didn't pass our checks.", current_full: `${MOST_OPEN} suggestions wait for you already. Once you decide about some, the rest is read.` };
type Read = { seen: Record<string, number>; failed: { id: string; code: string }[]; stopped: string | null };

/** Every step can run twice: a suggestion that is there already isn't added again. No step returns anyone's words, because Cloudflare keeps what a step returns. */
export async function runCurrent(env: Env, id: string, step: RunStep, ask: AskModel = askModel, now = () => new Date(), timeoutMs?: number): Promise<{ bytes: number }> {
  const db = openDb(env);
  const mine = async () => { if (!(await keepLock(db, LOCK, id, now(), LOCK_MINUTES))) throw new AppError("current_lost_lock"); };
  try {
    const began = await step("look", async () => {
      await mine();
      const { units, more, moreSaid, since, pages, half } = await look(db, now());
      await dropStale(db);
      return { units, more, moreSaid, since, pages, sample: half.sample, timeZone: (await db.select({ zone: workspace.timeZone }).from(workspace).limit(1))[0]?.zone ?? "UTC", at: now().getTime() };
    });
    const half = { sample: began.sample };
    const all: Read = { seen: {}, failed: [], stopped: null };
    for (let at = 0; at < began.units.length; at += CALLS_PER_STEP) {
      const some = began.units.slice(at, at + CALLS_PER_STEP);
      if (all.stopped) { all.failed.push(...some.map(({ id: unit }) => ({ id: unit, code: all.stopped! }))); continue; }
      const read = await step(`read ${at / CALLS_PER_STEP + 1}`, async (): Promise<Read> => {
        const done: Read = { seen: {}, failed: [], stopped: null };
        for (const unit of some) {
          await mine();
          try {
            if (done.stopped) throw new AppError(done.stopped);
            const chat = unit.id === MESSAGES ? await readMessages(db, began.since, (await readState(db, half))?.state ?? null, half) : null;
            await readUnit({ env, db, now: now(), ask, half, timeZone: began.timeZone, timeoutMs }, chat ? chat.items : unit.id === RECORDS ? await readRecords(db, began.since, half) : await readCallItems(db, unit.id));
            if (unit.id !== RECORDS) done.seen[unit.id] = chat?.newest ?? unit.newest;
          } catch (error) {
            const code = codeOf(error);
            if (!code.startsWith("ai_") && code !== "current_full") throw error;
            if (code !== "ai_unreadable") done.stopped = code;
            done.failed.push({ id: unit.id, code });
          }
        }
        return done;
      });
      Object.assign(all.seen, read.seen);
      all.failed.push(...read.failed);
      all.stopped = read.stopped;
    }
    await step("finish", async () => {
      await mine();
      const before = (await readState(db, half))?.state;
      const calls = all.failed.filter((one) => one.id !== RECORDS && one.id !== MESSAGES).length + began.more;
      const why = WHY[all.failed[0]?.code ?? ""] ?? "The AI didn't answer.";
      const unread = [
        ...(all.failed.some((one) => one.id === RECORDS) ? [{ what: "Your notes, new CRM settings and your own web pages", why }] : []),
        ...(calls > 0 ? [{ what: calls === 1 ? "1 call" : `${calls} calls`, why: all.failed.some((one) => one.id !== RECORDS && one.id !== MESSAGES) ? why : "There were more than fit in one night." }] : []),
        ...(all.failed.some((one) => one.id === MESSAGES) ? [{ what: "Sentences from your team chat", why }] : began.moreSaid > 0 ? [{ what: `${began.moreSaid} ${began.moreSaid === 1 ? "sentence" : "sentences"} from your team chat`, why: "There were more than fit in one night." }] : []),
        ...began.pages.map((url) => ({ what: url, why: "The page didn't open, or asks programs not to read it." })),
      ];
      // What wasn't read stays inside the window, so that the next night finds it again.
      const whole = all.failed.length === 0 && began.more === 0 && began.moreSaid === 0;
      const since = whole ? began.at : before?.since ?? began.since;
      const seen = Object.fromEntries(Object.entries({ ...before?.seen, ...all.seen }).filter(([, newest]) => newest >= windowOf({ since, seen: {}, unread: [] }, now())));
      await saveState(db, half, { since, seen, unread }, now());
      await finishOk(db, LOCK, id, now());
      return true;
    });
    return { bytes: 0 };
  } catch (error) {
    const code = codeOf(error);
    await step("record failure", async () => { await fail(db, id, code); return true; });
    throw error;
  }
}

/** A suggestion about a version that isn't in use any more would undo what someone changed since. */
const dropStale = (db: Db) => db.run(sql`delete from proposed_changes where status = 'open' and kind <> 'new' and not exists (select 1 from facts f where f.id = proposed_changes.fact_id and f.status = 'approved')`);

type Context = { env: Env; db: Db; now: Date; ask: AskModel; half: Half; timeZone: string; timeoutMs?: number };
export async function readUnit(ctx: Context, items: readonly Item[]): Promise<void> {
  const { env, db, now, ask, timeoutMs } = ctx;
  for (const chunk of chunksOf(items.map((item, i) => ({ ...item, n: i + 1 })))) {
    // Read anew for each piece, so that two calls about one thing give one suggestion.
    const [known, ideas] = await Promise.all([readKnown(db, ctx.half), readIdeas(db)]);
    if (ideas.filter((idea) => idea.open).length >= MOST_OPEN) throw new AppError("current_full"); // Not read, so it must not count as read.
    const facts = known.map((fact, i) => ({ ...fact, ref: `f${i + 1}` }));
    const { changes } = await ask({ env, db, now, timeoutMs }, {
      job: "brain.current", module: "brain", instruction: CURRENT_RULES, schema: currentSchema,
      material: { facts: facts.map(({ ref, type, statement, valueJson }) => ({ id: ref, type, says: statement, ...(type === "feature" && { state: stateOf(valueJson) }) })), lines: chunk.map(({ n, who, text }) => ({ n, who, text })) },
    });
    for (const raw of changes) {
      const checked = checkChange(raw, { items: chunk, facts, ideas });
      if (typeof checked === "string") continue;
      if ("fact" in checked) await openDoubt(db, ctx.timeZone, checked);
      else {
        await saveChange(db, checked, ctx.half);
        ideas.push({ ...ideaOf(checked), open: true });
      }
    }
  }
}

type KnownIdea = Idea & { open: boolean };
const ideaOf = ({ kind, factId, change, evidence }: Change): Idea => ({ factId, type: change.type, kind, statement: change.statement, state: change.type === "feature" ? stateOf(change.value) : null, refs: evidence.map(refOf) });
async function readIdeas(db: Db): Promise<KnownIdea[]> {
  const rows = await db.select().from(proposedChanges).orderBy(sql`${proposedChanges.createdAt} desc`).limit(1_000);
  return rows.flatMap((row) => {
    const change = savedChange.safeParse(row.changeJson).data;
    return change ? [{ factId: row.factId, type: change.type, kind: row.kind, statement: change.statement, state: change.type === "feature" ? stateOf(change.value) : null, refs: readRefs(row.evidenceJson).map(refOf), open: row.status === "open" }] : [];
  });
}

async function saveChange(db: Db, one: Change, half: Half): Promise<void> {
  const print = await printOf(one);
  await db.insert(proposedChanges).values({
    id: (half.sample ? SAMPLE_PREFIX : "") + newId(), factId: one.factId, kind: one.kind, changeJson: one.change as Json, evidenceJson: one.evidence as Json, saidByRole: one.saidBy, fingerprint: print, status: "open",
  }).onConflictDoNothing();
}

const SAID: Record<Doubt["saidBy"], string> = { product: "Someone who keeps your product facts", sales: "Someone in sales", team: "Someone on your team", customer: "A customer", record: "A note or a CRM setting", website: "Your website" };
const CHANGED = "It changed: ";
/** Two things that can't both be right. A person says which, and sees where each comes from. */
async function openDoubt(db: Db, timeZone: string, { fact, statement, evidence, saidBy }: Doubt): Promise<void> {
  const asked = await db.select({ status: decisions.status, b: decisions.optionBJson }).from(decisions).where(and(eq(decisions.kind, "current"), sql`${decisions.evidenceJson} ->> '$.about' like ${`${fact.key}:current:${fact.id}:%`}`)).limit(50);
  // One question at a time about a fact, and an idea that someone turned down stays away.
  if (asked.some(({ status, b }) => status === "open" || alike(statement, readOption(b).label.replace(CHANGED, "")) >= SAME)) return;
  const shown = await showRefs(db, evidence, timeZone);
  const options: [DecisionOption, DecisionOption] = [
    { label: `It stays as it is: ${fact.statement}`, detail: "It then counts as confirmed today.", effects: [{ do: "renew", factId: fact.id, key: fact.key }] },
    { label: `${CHANGED}${statement}`, detail: "To keep the fact with these words, edit it instead. That answers this question too.", effects: [{ do: "retire", factId: fact.id, key: fact.key }] },
  ];
  await openDecision(db, {
    kind: "current", about: `${fact.key}:current:${fact.id}:${refOf(evidence[0]!)}`, question: `${SAID[saidBy]} said something that doesn't fit an approved fact. Which one is right?`, optionA: options[0] as Json, optionB: options[1] as Json,
    evidence: [{ label: "The fact", text: fact.statement }, ...evidence.flatMap((ref): { [key: string]: Json }[] => { const { label, text } = shown.get(shownBy(ref)) ?? {}; return !label ? [] : "line" in ref ? [{ label, line: ref.line }] : "message" in ref ? [{ label, message: ref.message }] : [{ label, text: `"${text}"` }]; })],
  });
}
