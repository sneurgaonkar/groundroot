// Questions only a person can answer. Code opens them, and approval.ts answers.
import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { decisionView } from "../core/contract.ts";
import { factKey } from "../core/contract.ts";
import type { Db } from "../db/index.ts";
import { calls, decisions, quotes, SAMPLE_PREFIX, teamMessages, utterances, type Json } from "../db/schema.ts";

/**
 * What choosing a side does. It can only put off a review or retire a fact the
 * person was shown. New wording always goes through the edit form.
 */
export const effect = z.object({ do: z.enum(["renew", "retire"]), factId: z.string().max(64), key: z.string().max(100) });
export const option = z.object({ label: z.string(), detail: z.string().nullable().optional(), effects: z.array(effect).max(5).optional() });
export type DecisionOption = z.input<typeof option>;
/** A customer's words are never copied in here: `quote` says where they are, and they go when the quote goes. `line` does the same for a line of a call, and `message` for a sentence from the team chat. */
const evidenceRows = z.array(z.object({ label: z.string(), text: z.string().optional(), quote: z.string().optional(), line: z.string().optional(), message: z.string().optional() }));
type EvidenceRow = { label: string; text: string; quote?: string; line?: string; message?: string };
const stored = z.object({ about: z.string(), facts: z.array(z.string()), items: z.unknown() });

/** `about` starts with the facts it concerns, joined by "+", and then ":" and anything else that makes it one question. */
export const factsIn = (about: string): string[] => about.split(":")[0]!.split("+").filter((key) => factKey.safeParse(key).success);

/**
 * Opens a question for a person, once per `about`, however often it is noticed.
 * `about` is a fact's key, or several joined by "+", then ":" and what makes
 * this question different from another one: "price.standard:page-says-12". The
 * facts named there are "being questioned" while it is open. The id is made
 * from `about`, so two callers at the same moment still open one question, and
 * an answered one never comes back. Put a fact's id in `about` if a new version
 * of the fact should be asked about again.
 */
export async function openDecision(db: Db, decision: { kind: string; about: string; question: string; optionA: Json; optionB: Json; evidence: Json }): Promise<void> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(decision.about));
  const hash = [...new Uint8Array(digest)].slice(0, 16).map((byte) => byte.toString(16).padStart(2, "0")).join("");
  // A question about a sample row leaves together with the sample.
  const id = decision.about.includes(SAMPLE_PREFIX) ? SAMPLE_PREFIX + hash : hash;
  await db.insert(decisions).values({
    id, kind: decision.kind, question: decision.question.slice(0, 500), optionAJson: decision.optionA, optionBJson: decision.optionB,
    evidenceJson: { about: decision.about, facts: factsIn(decision.about), items: decision.evidence }, status: "open",
  }).onConflictDoNothing();
}

const words = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value) ?? "").slice(0, 1000);

export function readOption(value: unknown): z.output<typeof option> {
  const known = option.safeParse(value);
  return known.success ? known.data : { label: words(value), detail: null };
}
export function readEvidence(value: unknown): { about: string | null; facts: string[]; rows: EvidenceRow[] } {
  const known = stored.safeParse(value);
  const items = known.success ? known.data.items : value;
  const rows = evidenceRows.safeParse(items);
  const plain = rows.success ? rows.data.map(({ label, text = "", quote, line, message }) => ({ label, text, ...(quote && { quote }), ...(line && { line }), ...(message && { message }) })) : items && typeof items === "object" ? Object.entries(items).map(([label, text]) => ({ label: Array.isArray(items) ? `Item ${Number(label) + 1}` : label.replaceAll("_", " "), text: words(text) })) : items === null || items === undefined ? [] : [{ label: "Seen", text: words(items) }];
  return { about: known.success ? known.data.about : null, facts: known.success ? known.data.facts : [], rows: plain.slice(0, 20) };
}

const THEN = { renew: (key: string) => `"${key}" stays, with its next review in 6 months.`, retire: (key: string) => `"${key}" is retired. You can still find it in its history.` };
const viewSide = (value: unknown) => {
  const { label, detail, effects } = readOption(value);
  return { label, detail: detail ?? null, then: effects?.length ? effects.map((one) => THEN[one.do](one.key)).join(" ") : "Your answer is saved. No fact or number changes." };
};

export async function readDecisions(db: Db, limit = 50): Promise<z.output<typeof decisionView>[]> {
  const rows = await db.select().from(decisions).where(eq(decisions.status, "open")).orderBy(desc(decisions.createdAt), desc(decisions.id)).limit(limit);
  const read = new Map(rows.map((row) => [row.id, readEvidence(row.evidenceJson)]));
  const wanted = [...read.values()].flatMap((one) => one.rows.flatMap(({ quote }) => quote ?? []));
  const said = new Map((wanted.length > 0 ? await db.select({ id: quotes.id, text: quotes.text }).from(quotes).where(sql`${quotes.id} in (select value from json_each(${JSON.stringify(wanted)}))`) : []).map(({ id, text }) => [id, text]));
  const lines = [...read.values()].flatMap((one) => one.rows.flatMap(({ line }) => line ?? []));
  if (lines.length > 0) for (const { id, text } of await db.select({ id: utterances.id, text: utterances.text }).from(utterances).innerJoin(calls, eq(calls.id, utterances.callId)).where(sql`${calls.consentConfirmed} = 1 and ${utterances.id} in (select value from json_each(${JSON.stringify(lines)}))`)) said.set(id, text);
  const messages = [...read.values()].flatMap((one) => one.rows.flatMap(({ message }) => message ?? []));
  if (messages.length > 0) for (const { id, text } of await db.select({ id: teamMessages.id, text: teamMessages.text }).from(teamMessages).where(sql`${teamMessages.id} in (select value from json_each(${JSON.stringify(messages)}))`)) said.set(id, text);
  return rows.map((row) => {
    const { facts, rows: found } = read.get(row.id)!;
    const evidence = found.flatMap(({ label, text, quote, line, message }) => { const at = quote ?? line ?? message; return !at ? [{ label, text }] : said.has(at) ? [{ label, text: `"${said.get(at)}"` }] : []; });
    return { id: row.id, kind: row.kind, question: row.question, askedAt: row.createdAt.toISOString(), facts, a: viewSide(row.optionAJson), b: viewSide(row.optionBJson), evidence };
  });
}
