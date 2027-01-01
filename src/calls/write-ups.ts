// Makes, keeps and shows the write-up of a call. Someone has to ask for one,
// because each costs a little AI. It changes nothing in a CRM: this file has no
// way to send anything, and what it suggests is for a person to copy.
import { eq, sql } from "drizzle-orm";
import { aiState, askModel, type AskModel } from "../ai/index.ts";
import { unsafe } from "../ask/words.ts";
import { openSettings, recordLink } from "../connectors/index.ts";
import type { writeUpView } from "../core/api/calls.ts";
import { auditInsert } from "../core/audit.ts";
import { fingerprint } from "../core/crypto.ts";
import { formatDay, localDay } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import type { Role } from "../core/http.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { outputs } from "../db/schema.ts";
import { DONE_PROMISE } from "../followups/promises.ts";
import { codeOf, recordError } from "../ops/errors.ts";
import { chunksOf } from "../voices/read.ts";
import { PROMISE } from "../voices/topics.ts";
import type { z } from "zod";
import { NAME } from "./list.ts";
import { dayIn } from "./when.ts";
import { checkedWriteUp, look, storedWriteUp, WRITE_UP_RULES, type Kept, type Line, type Numbered, type StoredWriteUp } from "./write-up.ts";

export type WriteUp = z.output<typeof writeUpView>;
export type WriteUpContext = { env: Env; db: Db; workspace: Pick<Workspace, "timeZone">; now: Date; role: Role; ask?: AskModel; timeoutMs?: number };

/** It is counted, and switched off, with the page that shows calls. */
const MODULE = "voices", KIND = "write_up";
export const WRITE_UPS_OF = `DELETE FROM outputs WHERE module = '${MODULE}' AND kind = '${KIND}' AND subject_ref IN`;
const idOf = (callId: string) => `${callId}-write-up`;
/** An hour and a half of talk in one go. What is longer goes in pieces. */
const PIECE_WORDS = 12_000;
const MOST_PIECES = 4;
/** One very long line alone could be more than a model reads. */
const LINE_CHARS = 6_000;
const MOST_QUOTES = 20;

type Call = { startedAt: number; dealId: string | null; companyId: string | null; company: string | null; deal: string | null; stage: string | null; stageId: string | null; closeDate: string | null; isOpen: number | null; dealRef: string | null };
type Said = Line & { speaker: string; startSecond: number | null };
type Found = {
  call: Call; lines: Said[]; stages: { id: string; name: string }[]; row: { body: string; at: number } | null;
  picked: { id: string; topic: string; text: string; line: string | null; done: number }[];
  forgotten: number; tool: { id: string; kind: string; label: string; secretEncrypted: string | null } | null;
};

async function find({ env: { DB } }: WriteUpContext, callId: string): Promise<Found> {
  const deal = "(SELECT deal_id FROM calls WHERE id = ?1)";
  const [call, lines, stages, row, picked, forgotten, tool] = await DB.batch([
    DB.prepare(`SELECT c.started_at AS startedAt, d.id AS dealId, o.id AS companyId, o.name AS company, d.name AS deal, d.stage, d.stage_id AS stageId, d.close_date AS closeDate, d.is_open AS isOpen, d.external_id AS dealRef
      FROM calls c LEFT JOIN companies o ON o.id = c.company_id LEFT JOIN deals d ON d.id = c.deal_id AND d.deleted_at IS NULL WHERE c.id = ?1`).bind(callId),
    // Only from a call whose recording was agreed to.
    DB.prepare(`SELECT u.id, u.is_customer AS isCustomer, u.text, ${NAME} AS speaker, u.start_second AS startSecond FROM utterances u JOIN calls c ON c.id = u.call_id LEFT JOIN people p ON p.id = u.speaker_ref WHERE u.call_id = ?1 AND c.consent_confirmed = 1 ORDER BY u.position`).bind(callId),
    // Whether a deal is won or lost is never suggested.
    DB.prepare(`SELECT s.id, s.name FROM stages s JOIN deals d ON d.pipeline_id = s.pipeline_id WHERE d.id = ${deal} AND s.is_active = 1 AND s.is_open = 1 AND s.id IS NOT d.stage_id ORDER BY s.position LIMIT 30`).bind(callId),
    DB.prepare("SELECT body_json AS body, updated_at AS at FROM outputs WHERE id = ?1").bind(idOf(callId)),
    DB.prepare(`SELECT q.id, q.topic, q.text, q.utterance_id AS line, ${DONE_PROMISE} AS done FROM quotes q LEFT JOIN utterances u ON u.id = q.utterance_id JOIN calls c ON c.id = coalesce(q.call_id, u.call_id)
      WHERE c.id = ?1 AND c.consent_confirmed = 1 ORDER BY u.position, q.id LIMIT 100`).bind(callId),
    DB.prepare("SELECT count(*) AS n FROM forgotten"),
    DB.prepare(`SELECT s.id, s.kind, s.label, s.secret_encrypted AS secretEncrypted FROM sources s JOIN deals d ON d.source_id = s.id WHERE d.id = ${deal}`).bind(callId),
  ]);
  const [one] = call!.results as Call[];
  if (!one) throw new AppError("not_found");
  return {
    call: one, lines: lines!.results as Said[], stages: (stages!.results as Found["stages"]).filter(({ name }) => !unsafe(name)), row: (row!.results[0] as Found["row"] | undefined) ?? null,
    picked: (picked!.results as Found["picked"]).filter(({ text }) => !unsafe(text)), forgotten: (forgotten!.results[0] as { n: number }).n, tool: (tool!.results[0] as Found["tool"] | undefined) ?? null,
  };
}

/** Whatever changes in here makes an older write-up wrong: other words, other customers, or another deal. */
const inputsOf = ({ env }: WriteUpContext, { call, lines }: Found) => fingerprint(env.ENCRYPTION_SECRET, "call.write_up", JSON.stringify([call.dealId, lines.map(({ id, isCustomer, text }) => [id, isCustomer, text])]));

export async function readWriteUp(ctx: WriteUpContext, callId: string): Promise<WriteUp> {
  const [found, ai] = await Promise.all([find(ctx, callId), aiState(ctx.env, ctx.db, ctx.now)]);
  return show(ctx, found, ai, null);
}

/** Writes it, unless the one it has still fits. Without the AI it returns what was picked out before, and says so. */
export async function makeWriteUp(ctx: WriteUpContext, callId: string, person: { id: string; ipHash: string }): Promise<WriteUp> {
  const { db } = ctx;
  const found = await find(ctx, callId);
  if (found.lines.length === 0) throw new AppError("call_no_words");
  const inputs = await inputsOf(ctx, found);
  if (found.row && storedWriteUp.parse(JSON.parse(found.row.body)).inputs === inputs) return show(ctx, found, await aiState(ctx.env, db, ctx.now), null);

  let body: StoredWriteUp;
  try {
    body = { inputs, ...await write(ctx, found) };
  } catch (error) {
    const trouble = error instanceof AppError ? ({ ai_off: "off", ai_limit: "limit", ai_unavailable: "failed", ai_unreadable: "failed" } as const)[error.code as "ai_off"] : undefined;
    if (!trouble) throw error;
    return show(ctx, found, await aiState(ctx.env, db, ctx.now), trouble);
  }
  const at = new Date(), id = idOf(callId);
  /** So that it goes when one of these does. */
  const uses = [...new Set([callId, ...[...body.summary, ...body.agreed, ...body.steps, ...(body.close ? [body.close] : []), ...(body.stage ? [body.stage] : [])].map(({ line }) => line)])];
  // The AI took its time. By now the call can be deleted, its words expired, or someone on it forgotten.
  const save = db.insert(outputs).select(sql`SELECT ${id}, ${at.getTime()}, ${at.getTime()}, ${MODULE}, ${KIND}, ${callId}, ${JSON.stringify(body)}, ${JSON.stringify(uses)}, 'draft', NULL, NULL, ${person.id}, NULL, NULL
    WHERE EXISTS (SELECT 1 FROM utterances u JOIN calls c ON c.id = u.call_id WHERE c.id = ${callId} AND c.consent_confirmed = 1) AND (SELECT count(*) FROM forgotten) = ${found.forgotten}`)
    .onConflictDoUpdate({ target: outputs.id, set: { bodyJson: body, sourcesJson: uses, createdBy: person.id, updatedAt: at } });
  await db.batch([save, auditInsert(db, { actorId: person.id, action: "call.write_up", targetKind: "call", targetId: callId, result: "ok", ipHash: person.ipHash })]);
  const [saved] = await db.select({ at: outputs.updatedAt }).from(outputs).where(eq(outputs.id, id));
  if (saved?.at.getTime() !== at.getTime()) throw new AppError("call_changed");
  return show(ctx, { ...found, row: { body: JSON.stringify(body), at: at.getTime() } }, await aiState(ctx.env, db, ctx.now), null);
}

async function write(ctx: WriteUpContext, { call, lines, stages }: Found): Promise<Omit<StoredWriteUp, "inputs">> {
  // A contact detail or an order to an AI stays out, whole. Ask and Voices do the same.
  const numbered: Numbered[] = lines.map((line, i) => ({ ...line, n: i + 1 })).filter((line) => line.text.trim() !== "" && !unsafe(line.text));
  const pieces = chunksOf(numbered, PIECE_WORDS);
  if (pieces.length > MOST_PIECES) throw new AppError("call_too_long");
  const known = new Map(call.isOpen === 1 && call.stage && !unsafe(call.stage) ? stages.map((one, i) => [`s${i + 1}`, one] as const) : []);
  const all: Kept = { summary: [], agreed: [], steps: [], close: null, stage: null, dropped: 0 };
  for (const piece of pieces) {
    const answer = await (ctx.ask ?? askModel)({ env: ctx.env, db: ctx.db, now: ctx.now, timeoutMs: ctx.timeoutMs }, {
      job: "calls.write_up", module: MODULE, instruction: WRITE_UP_RULES, schema: checkedWriteUp(piece, known),
      material: {
        deal: known.size > 0 ? { stage: call.stage, stages: [...known].map(([id, { name }]) => ({ id, name })) } : null,
        lines: piece.map(({ n, isCustomer, text }) => ({ n, who: isCustomer ? "customer" : "us", text: text.slice(0, LINE_CHARS) })),
      },
    });
    const { kept } = look(answer, piece, known);
    for (const name of ["summary", "agreed"] as const) all[name].push(...kept[name]);
    all.steps.push(...kept.steps);
    // The later word counts.
    all.close = kept.close ?? all.close;
    all.stage = kept.stage ?? all.stage;
    all.dropped += kept.dropped;
  }
  return { ...all, hidden: lines.filter((line) => unsafe(line.text)).length };
}

const some = (count: number, one: string, many: string) => (count === 1 ? one : many.replace("#", String(count)));

async function show(ctx: WriteUpContext, found: Found, ai: WriteUp["ai"], trouble: WriteUp["trouble"]): Promise<WriteUp> {
  const { call, lines, row, picked } = found;
  const stored = row && lines.length > 0 ? storedWriteUp.parse(JSON.parse(row.body)) : null;
  const fits = stored !== null && stored.inputs === await inputsOf(ctx, found);
  const promised = picked.filter((one) => one.topic === PROMISE);
  const view: WriteUp = {
    state: fits ? "ready" : stored ? "changed" : "none", writtenAt: fits ? new Date(row!.at).toISOString() : null, ai, trouble,
    summary: [], agreed: [], steps: [], changes: [],
    promises: promised.map(({ id, text, done }) => ({ id, text, done: done === 1 })),
    quotes: picked.filter((one) => one.topic !== PROMISE).slice(0, MOST_QUOTES).map(({ id, text }) => ({ id, text })),
    company: call.companyId && call.company !== null ? { id: call.companyId, name: call.company } : null,
    deal: call.dealId && call.deal !== null ? { id: call.dealId, name: call.deal, link: await linkOf(ctx, found) } : null,
    notes: [],
  };
  if (!fits) return view;

  const byId = new Map(lines.map((line) => [line.id, line]));
  const day = localDay(new Date(call.startedAt), ctx.workspace.timeZone);
  // The fingerprint fits, so each line is there, word for word as it was.
  const said = ({ line: id, at }: { line: string; at: [number, number] }) => { const line = byId.get(id)!; return { text: line.text.slice(...at), speaker: line.speaker, isCustomer: line.isCustomer === 1, startSecond: line.startSecond }; };
  const pointOf = (one: { text: string; line: string; at: [number, number] }) => ({ text: one.text, said: said(one) });
  view.summary = stored.summary.map(pointOf);
  view.agreed = stored.agreed.map(pointOf);
  view.steps = stored.steps.map((one) => {
    const { text } = byId.get(one.line)!;
    return { ...pointOf(one), who: one.who, when: one.when && text.slice(...one.when), day: one.when && dayIn(text, one.when, day), promise: promised.find(({ line }) => line === one.line)?.id ?? null };
  });
  if (view.summary.length + view.agreed.length + view.steps.length === 0) view.notes.push("The AI found nothing in this call that belongs in your CRM.");
  if (stored.dropped > 0) view.notes.push(some(stored.dropped, "One point was left out, because its words aren't in the call or it broke a rule.", "# points were left out, because their words aren't in the call or they broke a rule."));
  if (stored.hidden > 0) view.notes.push(some(stored.hidden, "One line of the call wasn't given to the AI, because it holds a link, a contact detail or an order to an AI.", "# lines of the call weren't given to the AI, because they hold a link, a contact detail or an order to an AI."));

  if (!call.dealId) { view.notes.push("We don't know which deal this call was about, so there is nothing to compare with your CRM. Choose the deal, then write it up again."); return view; }
  if (call.isOpen !== 1) { view.notes.push("This deal is closed, so nothing is suggested for it."); return view; }
  const next = view.steps.find((one) => one.who === "us") ?? view.steps[0];
  if (next) view.changes.push({ field: "next_step", before: null, after: next.when ? `${next.text.replace(/[.\s]+$/, "")} (${next.when})` : next.text, said: next.said });
  if (stored.close) {
    const { text } = byId.get(stored.close.line)!;
    const close = dayIn(text, stored.close.when, day);
    if (close === null) view.notes.push(`For the close date they said “${text.slice(...stored.close.when)}”. That isn't one certain day, so we suggest none.`);
    else if (close !== call.closeDate) view.changes.push({ field: "close_date", before: call.closeDate && formatDay(call.closeDate), after: formatDay(close), said: said(stored.close) });
  }
  // The deal can have moved by itself since, or the stage can be gone.
  const stage = stored.stage && found.stages.find(({ id }) => id === stored.stage!.to);
  if (stored.stage && stage) view.changes.push({ field: "stage", before: call.stage, after: stage.name, said: said(stored.stage) });
  return view;
}

async function linkOf({ env, db, role }: WriteUpContext, { call, tool }: Found): Promise<string | null> {
  if (role === "reader" || tool?.kind !== "hubspot" || !tool.secretEncrypted || !call.dealRef) return null;
  try {
    return recordLink((await openSettings(env, tool)).webAddress, "deals", call.dealRef);
  } catch (error) {
    await recordError(db, codeOf(error), "call_write_up_link", tool.id); // The write-up is complete without the link.
    return null;
  }
}
