// Turns a saved review into what one person may see. Quotes, deals and
// companies are read here, each time, so nothing that was deleted lives on.
import { eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import { fill } from "../ai/verify.ts";
import type { reviewFinding, reviewText, reviewView, sharedReview } from "../core/api/review.ts";
import type { ChatTool } from "../core/chat.ts";
import { localDay } from "../core/dates.ts";
import type { Role } from "../core/http.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { calls, companies, deals, facts, quotes, sharedLinks, user, utterances } from "../db/schema.ts";
import { packetOf, UNKNOWN, weekLabel, type ReviewBody } from "./body.ts";
import { slackView } from "./digest.ts";
import { makeMask, type Mask } from "./mask.ts";
import { listReviews, type Loaded } from "./store.ts";

type Text = z.output<typeof reviewText>;
export type ReviewView = z.output<typeof reviewView>;
type FindingView = z.output<typeof reviewFinding>;
type Quote = { company: string; companyId: string | null; text: string; on: string | null; approvedForUse: boolean };

const same: Mask = (text) => text;
const textOf = (text: string, body: ReviewBody, mask: Mask): Text => fill(text, packetOf(body)).map(({ kind, text: part }) => ({ kind: kind === "quote" ? "text" : kind, text: mask(part) }));

const inList = (ids: readonly string[]) => sql`(select value from json_each(${JSON.stringify(ids)}))`;
async function readQuotes(db: Db, ids: readonly string[], timeZone: string): Promise<Map<string, Quote>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: quotes.id, text: quotes.text, companyId: quotes.companyId, company: companies.name, approvedForUse: quotes.approvedForUse, saidOn: quotes.saidOn, at: calls.startedAt, consent: calls.consentConfirmed })
    .from(quotes).leftJoin(companies, eq(companies.id, quotes.companyId)).leftJoin(utterances, eq(utterances.id, quotes.utteranceId))
    .leftJoin(calls, eq(calls.id, sql`coalesce(${utterances.callId}, ${quotes.callId})`)).where(inArray(quotes.id, inList(ids)));
  return new Map(rows.filter((row) => row.consent !== false).map((row) => [row.id, { company: row.company ?? "A customer", companyId: row.companyId, text: row.text, on: row.at ? localDay(row.at, timeZone) : row.saidOn, approvedForUse: row.approvedForUse }]));
}

type Rules = {
  mask: Mask;
  /** Words from a call that this person may read. */
  mayRead: (quote: Quote) => boolean;
  /** A reason the team marked as wrong stays with the team. */
  wrongToo: boolean;
  names: boolean;
};

async function findingsOf(db: Db, review: Loaded, timeZone: string, rules: Rules): Promise<{ findings: FindingView[]; quotes: Map<string, Quote>; deals: Map<string, string> }> {
  const dealIds = review.findings.flatMap((finding) => finding.body.splits.flatMap((split) => split.parts.flatMap((part) => (part.deal ? [part.deal] : []))));
  const [said, dealRows] = await Promise.all([
    readQuotes(db, review.findings.flatMap((finding) => finding.reasons.flatMap((reason) => (reason.grade === "said" ? reason.evidence : []))), timeZone),
    dealIds.length === 0 ? [] : db.select({ id: deals.id, name: deals.name, company: companies.name }).from(deals).leftJoin(companies, eq(companies.id, deals.companyId)).where(inArray(deals.id, inList(dealIds))),
  ]);
  const names = new Map(dealRows.map((row) => [row.id, row.name ?? row.company ?? "A deal without a name"]));
  // The same customer keeps its number through the whole review, so a reader can tell two of them apart.
  const numbers = new Map<string, number>();
  const anonymous = (id: string) => { if (!numbers.has(id)) numbers.set(id, numbers.size + 1); return `Customer ${numbers.get(id)}`; };
  const { mask, mayRead, wrongToo } = rules;
  const text = (value: string) => textOf(value, review.body, mask);

  const findings = review.findings.map(({ id, direction, body, reasons }): FindingView => {
    const shown = reasons.filter((reason) => wrongToo || reason.verdict !== "wrong");
    return {
      id, kind: body.kind, title: mask(body.title), direction, number: body.number, usual: body.usual, before: body.before, change: body.change,
      text: text(body.text), next: text(body.next), where: body.where,
      splits: body.splits.map((split) => ({
        by: split.by, total: { label: split.total.label, value: split.total.value, usual: split.total.usual, difference: split.total.difference },
        rows: split.parts.map(({ label, deal, value, usual, difference }, i) => ({ label: !deal ? mask(label) : rules.names ? names.get(deal) ?? "A deal that was deleted" : `Deal ${i + 1}`, value, usual, difference })),
      })),
      reasons: shown.map(({ id: reasonId, grade, text: words, change, evidence, verdict }) => {
        const logged = change ? review.body.packet.changes[change] : undefined;
        const found = grade === "said" ? evidence.flatMap((one) => said.get(one) ?? []) : [];
        const readable = found.filter(mayRead);
        return {
          id: reasonId, grade, verdict, text: mask(logged ? `${logged.title} (${logged.on}). ${words}` : words),
          quotes: readable.map((quote) => ({ company: rules.names || !quote.companyId ? quote.company : anonymous(quote.companyId), text: mask(quote.text), on: quote.on })),
          hidden: grade === "said" ? evidence.length - readable.length : 0,
        };
      }),
      unknown: body.kind === "move" && !reasons.some((reason) => reason.grade !== "shown" && reason.verdict !== "wrong") ? UNKNOWN : null,
    };
  });
  return { findings, quotes: said, deals: names };
}

/** A sentence for the edit form. Two numbers that read the same get their names, so each token means one thing. */
export function editable(text: string, body: Pick<ReviewBody, "packet">, ids: readonly string[]) {
  const packet = packetOf(body);
  const about = (id: string) => (id.startsWith("c") ? { shown: "logged change", label: `${packet.changes[id]!.title} (${packet.changes[id]!.on})` } : { shown: packet.facts[id]!.shown, label: packet.facts[id]!.label });
  const list = [...new Set(ids)].filter((id) => packet.facts[id] ?? packet.changes[id]).map((id) => ({ id, ...about(id) }));
  const tokens = list.map(({ id, shown, label }, i) => { const twin = list.filter((other, n) => other.shown === shown && n < i).length; return { id, label, token: twin > 0 ? `{${shown}, ${twin + 1}}` : `{${shown}}` }; });
  return { text: text.replace(/\{\{\s*([a-z]\d{1,3})\s*\}\}/g, (all, id: string) => tokens.find((one) => one.id === id)?.token ?? all), tokens };
}

const WRITTEN: Record<string, string> = {
  ai_off: "The AI is off, so this text is put together from the numbers. It is complete.",
  ai_limit: "The AI limit is reached, so this text is put together from the numbers. It is complete.",
};

export async function viewReview(db: Db, workspace: Workspace, role: Role, review: Loaded, now: Date, chat: readonly ChatTool[] = []): Promise<ReviewView | null> {
  const canEdit = role !== "reader";
  if (review.status === "dismissed" || (review.status !== "approved" && !canEdit)) return null;
  const { body } = review;
  const { findings } = await findingsOf(db, review, workspace.timeZone, { mask: same, names: true, wrongToo: canEdit, mayRead: (quote) => canEdit || workspace.readersSeeTranscripts || quote.approvedForUse });
  return {
    id: review.id, status: review.status, version: body.version, week: { ...body.week, label: weekLabel(body.week) }, sample: body.sample,
    madeAt: review.createdAt.toISOString(), approvedAt: review.approvedAt?.toISOString() ?? null, notes: body.notes, summary: textOf(body.summary, body, same), targets: body.targets, findings,
    work: canEdit ? await workOf(db, workspace, review, now, chat) : null,
  };
}

async function workOf(db: Db, workspace: Workspace, review: Loaded, now: Date, chat: readonly ChatTool[]): Promise<ReviewView["work"]> {
  const { body } = review;
  const [links, [by], all] = await Promise.all([
    db.select().from(sharedLinks).where(eq(sharedLinks.outputId, review.id)).orderBy(sharedLinks.createdAt),
    review.approvedBy ? db.select({ name: user.name }).from(user).where(eq(user.id, review.approvedBy)).limit(1) : [],
    listReviews(db, true),
  ]);
  const every = [...Object.keys(body.packet.facts), ...Object.keys(body.packet.changes)];
  const other = all.find((one) => one.week === body.week.from && one.id !== review.id);
  return {
    rev: body.rev, written: body.written, approvedBy: by?.name ?? null,
    writtenNote: body.writtenCode ? WRITTEN[body.writtenCode] ?? "The AI's text didn't pass our checks or didn't arrive, so this one is put together from the numbers. It is complete." : null,
    summary: editable(body.summary, body, review.findings.flatMap((finding) => finding.body.ids).concat(every.filter((id) => body.summary.includes(`{{${id}}}`)))),
    findings: Object.fromEntries(review.findings.map(({ id, body: finding }) => [id, { text: editable(finding.text, body, finding.ids), next: editable(finding.next, body, finding.ids) }])),
    slack: slackView(body.slack, workspace, review.status === "approved", now, chat),
    links: links.filter((link) => !link.revokedAt && link.expiresAt > now).map((link) => ({ id: link.id, createdAt: link.createdAt.toISOString(), expiresAt: link.expiresAt.toISOString(), showNames: link.showNames })),
    other: other ? { id: other.id, status: other.status } : null,
  };
}

/** Hides names in everything a review can hold, wherever it goes outside. */
export async function maskFor(db: Db, workspace: Workspace, review: Loaded): Promise<Mask> {
  const { body } = review;
  const said = await readQuotes(db, review.findings.flatMap((finding) => finding.reasons.flatMap((reason) => (reason.grade === "said" ? reason.evidence : []))), workspace.timeZone);
  const texts = [
    body.summary, ...body.notes, ...Object.values(body.packet.facts).flatMap((fact) => [fact.label, fact.shown]), ...Object.values(body.packet.changes).map((change) => change.title),
    ...review.findings.flatMap(({ body: finding, reasons }) => [finding.title, finding.text, finding.next, ...reasons.map((reason) => reason.text), ...finding.splits.flatMap((split) => split.parts.map((part) => part.label))]),
    ...[...said.values()].map((quote) => quote.text),
  ];
  const rivals = await db.select({ value: facts.valueJson }).from(facts).where(sql`${facts.type} = 'competitor' and ${facts.status} = 'approved' and ${facts.audience} = 'public'`).limit(500);
  return makeMask(db, texts, [workspace.name, ...rivals.flatMap(({ value }) => (value && typeof value === "object" && "name" in value && typeof value.name === "string" ? [value.name] : []))]);
}

export async function viewShared(db: Db, workspace: Workspace, review: Loaded, link: { showNames: boolean; expiresAt: Date }): Promise<z.output<typeof sharedReview>> {
  const { body } = review;
  const mask = link.showNames ? same : await maskFor(db, workspace, review);
  // Only quotes that the team cleared for use outside. Approving a review doesn't clear a customer's words.
  const { findings } = await findingsOf(db, review, workspace.timeZone, { mask, names: link.showNames, wrongToo: false, mayRead: (quote) => quote.approvedForUse });
  return {
    workspaceName: workspace.name, week: weekLabel(body.week), approvedOn: localDay(review.approvedAt!, workspace.timeZone), expiresAt: link.expiresAt.toISOString(), namesHidden: !link.showNames,
    notes: body.notes.map(mask), summary: textOf(body.summary, body, mask), targets: body.targets,
    findings: findings.map(({ id: _, ...finding }) => ({ ...finding, reasons: finding.reasons.map((reason, i) => ({ ...reason, id: String(i + 1), verdict: null })) })),
  };
}
