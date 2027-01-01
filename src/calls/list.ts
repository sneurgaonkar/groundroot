// What the Voices page shows about calls, and the two things a person can put
// right: which company and deal a call was about, and who the customers were.
import { dropFromIndex } from "../ask/words.ts";
import { forgetVectors } from "../voices/vectors.ts";
import { auditInsert } from "../core/audit.ts";
import type { Returns } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import type { Actor } from "../core/http.ts";
import type { Workspace } from "../core/module.ts";
import { jsonChunks } from "../db/bulk.ts";
import type { Db } from "../db/index.ts";
import { callType, companyType } from "../voices/about.ts";
import type { LeftOut } from "../voices/topics.ts";
import { CONFIDENCE, fits, OWN_SOURCES, type DealTimes } from "./match.ts";

type Item = Returns<"calls">["calls"][number];
type Context = { env: Env; db: Db; actor: Actor; ipHash: string };
const PAGE = 25;
const LINES = 200;

/** Two or more companies or deals fit, and nobody has picked. */
const ASKS = `(c.match_confidence > ${CONFIDENCE.nothing} AND c.match_confidence < ${CONFIDENCE.company})`;
const SELECT = `SELECT c.id, c.title, c.started_at AS startedAt, c.minutes, s.label AS source, c.company_id AS companyId, o.name AS company, c.deal_id AS dealId, d.name AS deal,
  c.consent_confirmed AS consent, c.read_state AS readState, c.left_out AS leftOut, c.transcript_deleted_at AS gone, CASE WHEN ${ASKS} THEN c.match_confidence END AS asks,
  EXISTS (SELECT 1 FROM utterances u WHERE u.call_id = c.id) AS hasLines, EXISTS (SELECT 1 FROM utterances u WHERE u.call_id = c.id AND u.is_customer = 1) AS hasCustomer
  FROM calls c JOIN sources s ON s.id = c.source_id LEFT JOIN companies o ON o.id = c.company_id LEFT JOIN deals d ON d.id = c.deal_id`;
type Row = { id: string; title: string; startedAt: number; minutes: number | null; source: string; companyId: string | null; company: string | null; dealId: string | null; deal: string | null; consent: number; readState: "waiting" | "read" | "failed" | null; leftOut: LeftOut | null; gone: number | null; asks: number | null; hasLines: number; hasCustomer: number };

/** A title often names the people on the call, so it goes with the words. */
const show = (row: Row, maySeeWords: boolean): Item => ({
  id: row.id, title: maySeeWords ? row.title : "A call", startedAt: new Date(row.startedAt).toISOString(), minutes: row.minutes, source: row.source,
  company: row.companyId && row.company !== null ? { id: row.companyId, name: row.company } : null, deal: row.dealId && row.deal !== null ? { id: row.dealId, name: row.deal } : null,
  transcript: row.gone !== null ? "gone" : row.hasLines ? row.readState ?? "waiting" : row.consent ? "none" : "refused",
  asks: row.asks === null ? null : row.asks >= CONFIDENCE.severalDeals ? "deal" : "company",
  noCustomer: row.hasLines === 1 && row.hasCustomer === 0, leftOut: row.leftOut,
});

export async function stateOfCalls({ env, workspace }: { env: Env; workspace: Workspace }): Promise<Returns<"callsState">> {
  const [counts, who] = await env.DB.batch([
    env.DB.prepare(`SELECT count(*) AS stored, coalesce(sum(${ASKS}), 0) AS questions FROM calls c`),
    env.DB.prepare("SELECT name FROM user WHERE id = ?1").bind(workspace.callsConsentBy ?? ""),
  ]);
  const { stored, questions } = counts!.results[0] as { stored: number; questions: number };
  return {
    consent: workspace.callsConsentAt && { at: workspace.callsConsentAt.toISOString(), by: (who!.results[0] as { name: string } | undefined)?.name ?? null },
    keepDays: workspace.transcriptDays, stored, questions,
  };
}

/** Newest first. `before` is the last call of the page above: its time and its ID, because two calls can start at once. */
export async function listCalls({ DB }: Env, { before, only }: { before?: string; only?: "questions" }, maySeeWords: boolean): Promise<Returns<"calls">> {
  const [time, id] = before?.split("|") ?? [];
  const { results } = await DB.prepare(`${SELECT} WHERE (?1 IS NULL OR c.started_at < ?1 OR (c.started_at = ?1 AND c.id < ?2)) ${only ? `AND ${ASKS}` : ""} ORDER BY c.started_at DESC, c.id DESC LIMIT ${PAGE + 1}`)
    .bind(time !== undefined && /^-?\d{1,15}$/.test(time) ? Number(time) : null, id ?? "").all<Row>();
  const shown = results.slice(0, PAGE);
  const last = shown.at(-1);
  return { calls: shown.map((row) => show(row, maySeeWords)), before: results.length > PAGE && last ? `${last.startedAt}|${last.id}` : null };
}

async function findCall({ DB }: Env, id: string | undefined): Promise<Row> {
  const row = await DB.prepare(`${SELECT} WHERE c.id = ?1`).bind(id ?? "").first<Row>();
  if (!row) throw new AppError("not_found");
  return row;
}

/** Names come from the CRM where the speaker is one of its people, so a new name there shows here too. */
export const NAME = "coalesce(p.name, CASE WHEN p.id IS NULL THEN u.speaker_ref ELSE 'Someone in your CRM' END)";

export async function showCall(env: Env, id: string | undefined, after: number, maySeeWords: boolean): Promise<Returns<"callDetail">> {
  const row = await findCall(env, id);
  if (!maySeeWords) return { call: show(row, false), transcript: null };
  const [speakers, lines] = await env.DB.batch([
    env.DB.prepare(`SELECT u.speaker_ref AS ref, ${NAME} AS name, max(u.is_customer) AS isCustomer, count(*) AS lines FROM utterances u LEFT JOIN people p ON p.id = u.speaker_ref WHERE u.call_id = ?1 GROUP BY u.speaker_ref ORDER BY min(u.position)`).bind(row.id),
    env.DB.prepare(`SELECT u.position, ${NAME} AS speaker, u.is_customer AS isCustomer, u.start_second AS startSecond, u.text FROM utterances u LEFT JOIN people p ON p.id = u.speaker_ref WHERE u.call_id = ?1 AND u.position > ?2 ORDER BY u.position LIMIT ${LINES + 1}`).bind(row.id, after),
  ]);
  type Speaker = { ref: string; name: string; isCustomer: number; lines: number };
  type Line = { position: number; speaker: string; isCustomer: number; startSecond: number | null; text: string };
  const shown = (lines!.results as Line[]).slice(0, LINES);
  return {
    call: show(row, true),
    transcript: {
      speakers: (speakers!.results as Speaker[]).map((one) => ({ ...one, isCustomer: one.isCustomer === 1 })),
      lines: shown.map((one) => ({ ...one, isCustomer: one.isCustomer === 1 })),
      after: lines!.results.length > LINES ? shown.at(-1)!.position : null,
    },
  };
}

/** Companies whose name has these letters. The ones that start with them come first. */
export async function findCompanies({ DB }: Env, search: string): Promise<Returns<"findCompanies">> {
  const { results } = await DB.prepare(`SELECT t.id, t.name FROM companies t WHERE instr(lower(t.name), lower(?1)) > 0 AND ${OWN_SOURCES} ORDER BY instr(lower(t.name), lower(?1)), t.name, t.id LIMIT 20`).bind(search).all<{ id: string; name: string }>();
  return { companies: results };
}

export async function choicesFor(env: Env, id: string | undefined, company: string | undefined): Promise<Returns<"callChoices">> {
  const call = await findCall(env, id);
  const companyId = company ?? call.companyId;
  const [companies, deals] = await env.DB.batch([
    // The call's own company, and where its speakers work.
    env.DB.prepare(`SELECT id, name FROM companies WHERE id = ?2 OR id IN (SELECT p.company_id FROM people p JOIN utterances u ON u.speaker_ref = p.id WHERE u.call_id = ?1 AND p.is_internal = 0) ORDER BY id <> ?2, name LIMIT 20`).bind(call.id, call.companyId ?? ""),
    env.DB.prepare("SELECT id, name, stage, created_on AS createdOn, closed_at AS closedAt, is_open AS isOpen FROM deals WHERE company_id = ?1 AND deleted_at IS NULL ORDER BY is_open DESC, created_on DESC LIMIT 100").bind(companyId ?? ""),
  ]);
  const all = (deals!.results as ({ id: string; name: string; stage: string } & DealTimes)[]).map((deal) => ({ id: deal.id, name: deal.name, stage: deal.stage, fits: fits(deal, new Date(call.startedAt)) }));
  return { companies: companies!.results as { id: string; name: string }[], deals: [...all.filter((deal) => deal.fits), ...all.filter((deal) => !deal.fits)] };
}

const audited = ({ env, db, actor, ipHash }: Context, action: "call.match" | "call.customers", id: string) => {
  const { sql, params } = auditInsert(db, { actorId: actor.id, action, targetKind: "call", targetId: id, result: "ok", ipHash }).toSQL();
  return env.DB.prepare(sql).bind(...params);
};

/** A person's answer is final: no later sync changes it. */
export async function matchCall(ctx: Context, id: string | undefined, { companyId, dealId }: { companyId: string | null; dealId: string | null }): Promise<void> {
  const { DB } = ctx.env;
  const call = await findCall(ctx.env, id);
  const fitsTogether = await DB.prepare(`SELECT (?1 IS NULL OR EXISTS (SELECT 1 FROM companies WHERE id = ?1)) AND (?2 IS NULL OR EXISTS (SELECT 1 FROM deals WHERE id = ?2 AND company_id = ?1 AND deleted_at IS NULL)) AS ok`).bind(companyId, dealId).first<number>("ok");
  if (!fitsTogether) throw new AppError("call_choice_gone");
  await DB.batch([
    DB.prepare("UPDATE calls SET company_id = ?2, deal_id = ?3, match_confidence = ?4, updated_at = ?5 WHERE id = ?1").bind(call.id, companyId, dealId, CONFIDENCE.person, Date.now()),
    // The quotes taken from it belong to the same customer.
    DB.prepare(`UPDATE quotes SET company_id = ?2, company_type = ${companyType("?2")}, call_type = ${callType("?2", "(SELECT started_at FROM calls WHERE id = ?1)")} WHERE company_id IS NOT ?2 AND (call_id = ?1 OR utterance_id IN (SELECT id FROM utterances WHERE call_id = ?1))`).bind(call.id, companyId),
    audited(ctx, "call.match", call.id),
  ]);
}

/** Quotes nobody approved came from the old answer, so they go, and the AI reads the call again. */
export async function setCustomers(ctx: Context, id: string | undefined, customers: readonly string[]): Promise<void> {
  const { DB, SEARCH } = ctx.env;
  const call = await findCall(ctx.env, id);
  if (!call.hasLines) throw new AppError("call_changed");
  const refs = JSON.stringify(customers);
  const missing = await DB.prepare("SELECT 1 AS yes FROM json_each(?2) j WHERE NOT EXISTS (SELECT 1 FROM utterances WHERE call_id = ?1 AND speaker_ref = j.value) LIMIT 1").bind(call.id, refs).first("yes");
  if (missing) throw new AppError("call_changed");
  const unapproved = "FROM quotes WHERE approved_for_use = 0 AND (call_id = ?1 OR utterance_id IN (SELECT id FROM utterances WHERE call_id = ?1))";
  const [ids] = await DB.batch<{ id: string }>([
    DB.prepare(`SELECT id FROM utterances WHERE call_id = ?1 UNION ALL SELECT id ${unapproved}`).bind(call.id),
    DB.prepare(`DELETE ${unapproved}`).bind(call.id),
    DB.prepare("UPDATE utterances SET is_customer = (speaker_ref IN (SELECT value FROM json_each(?2))) WHERE call_id = ?1").bind(call.id, refs),
    DB.prepare("UPDATE calls SET read_state = 'waiting', read_at = NULL, left_out = NULL, updated_at = ?2 WHERE id = ?1").bind(call.id, Date.now()),
    audited(ctx, "call.customers", call.id),
  ]);
  // The word search holds only what customers said. If this part stops, the nightly tidy-up finds that the counts differ.
  const said = (await DB.prepare("SELECT id, text FROM utterances WHERE call_id = ?1 AND is_customer = 1").bind(call.id).all<{ id: string; text: string }>()).results;
  await dropFromIndex(ctx.env, ids!.results.map((one) => one.id));
  await forgetVectors(ctx.env, ids!.results.map((one) => one.id)); // the night adds the new customers' lines
  for (const chunk of jsonChunks(said.map(({ id, text }) => [id, text]))) await SEARCH.prepare("INSERT INTO search_text (kind, ref, body) SELECT 'line', value ->> 0, value ->> 1 FROM json_each(?1)").bind(chunk).run();
}
