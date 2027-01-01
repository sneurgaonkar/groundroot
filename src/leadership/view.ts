// Turns a saved summary into what an owner sees, and into what someone behind
// a private link sees.
import { eq } from "drizzle-orm";
import type { z } from "zod";
import { aiState } from "../ai/index.ts";
import { fill } from "../ai/verify.ts";
import type { sharedSummary, summaryView } from "../core/api/leadership.ts";
import { localDay } from "../core/dates.ts";
import type { ReadContext, Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { sharedLinks, user } from "../db/schema.ts";
import { makeMask, type Mask } from "../review/mask.ts";
import { readMaking } from "../review/making.ts";
import { editable } from "../review/view.ts";
import { monthLabel, packetOf, SECTIONS, type SummaryBody } from "./body.ts";
import { LOCK, monthOf } from "./run.ts";
import { listSummaries, loadSummary, type Listed, type Loaded } from "./store.ts";

type Common = Pick<z.output<typeof summaryView>, "month" | "period" | "notes" | "sections" | "numbers" | "targets">;
function common(body: SummaryBody, mask: Mask, links: boolean): Common {
  const { facts } = body.packet, packet = packetOf(body);
  const to = (id: string | undefined) => (links && id ? facts[id]?.to ?? null : null);
  return {
    month: monthLabel(body.month), period: body.period, notes: body.notes.map(mask), targets: body.targets,
    sections: SECTIONS.map(([id, title]) => ({
      id, title,
      lines: body.sections[id].split("\n").filter((line) => line !== "").map((line) => fill(line, packet).map((piece) => ({ kind: piece.kind === "number" ? "number" as const : "text" as const, text: mask(piece.text), to: piece.kind === "number" ? to(piece.id) : null }))),
    })),
    numbers: body.numbers.map(({ report, title, value, before, say }) => ({ report, title: mask(title), value: facts[value]!.shown, before: before && facts[before]!.shown, say: mask(say), to: to(value) })),
  };
}

const WHY_PLAIN: Record<string, string> = {
  ai_off: "The AI is off, so this text is put together from the numbers. It is complete.",
  ai_limit: "The AI limit is reached, so this text is put together from the numbers. It is complete.",
};

async function viewSummary(db: Db, { id, status, body, approvedAt, approvedBy }: Loaded, all: readonly Listed[], now: Date): Promise<z.output<typeof summaryView>> {
  const [links, [by]] = await Promise.all([
    db.select().from(sharedLinks).where(eq(sharedLinks.outputId, id)).orderBy(sharedLinks.createdAt),
    approvedBy ? db.select({ name: user.name }).from(user).where(eq(user.id, approvedBy)).limit(1) : [],
  ]);
  const packet = { packet: { ...body.packet, changes: {} } }, ids = Object.keys(body.packet.facts);
  const edit = (text: string) => editable(text, packet, ids);
  const other = all.find((one) => one.month === body.month && one.id !== id);
  return {
    id, status: status === "approved" ? "approved" : "draft", version: body.version, rev: body.rev, sample: body.sample, ...common(body, (text) => text, true),
    frozenAt: body.frozenAt, approvedAt: approvedAt?.toISOString() ?? null, approvedBy: by?.name ?? null,
    writtenNote: body.writtenCode ? WHY_PLAIN[body.writtenCode] ?? "The AI's text didn't pass our checks or didn't arrive, so this one is put together from the numbers. It is complete." : null,
    edit: { texts: Object.fromEntries(SECTIONS.map(([part]) => [part, edit(body.sections[part]).text])) as Record<(typeof SECTIONS)[number][0], string>, tokens: edit("").tokens },
    links: links.filter((link) => !link.revokedAt && link.expiresAt > now).map((link) => ({ id: link.id, createdAt: link.createdAt.toISOString(), expiresAt: link.expiresAt.toISOString(), showNames: link.showNames })),
    other: other ? { id: other.id, status: other.status } : null,
  };
}

/** The page. Its module is for owners, so nobody else gets here. */
export async function readPage({ db, env, now, workspace, query }: ReadContext) {
  const [listed, making, ai] = await Promise.all([listSummaries(db), readMaking(db, now, LOCK, "summary"), aiState(env, db, now)]);
  const chosen = listed.find((one) => one.id === query?.summary) ?? listed[0];
  const summary = chosen ? await loadSummary(db, chosen.id) : null;
  const month = monthOf(now, workspace);
  return {
    summary: summary && summary.status !== "dismissed" ? await viewSummary(db, summary, listed, now) : null,
    newest: chosen === undefined || chosen.id === listed[0]?.id, making, ai,
    month: { label: monthLabel(month), has: listed.find((one) => one.month === month)?.status ?? null },
    others: listed.filter((one) => one.id !== chosen?.id).map((one) => ({ id: one.id, label: monthLabel(one.month), status: one.status, version: one.version })),
  };
}

export async function viewShared(db: Db, workspace: Workspace, { body, approvedAt }: Loaded, link: { showNames: boolean; expiresAt: Date }): Promise<z.output<typeof sharedSummary>> {
  const texts = [...Object.values(body.sections), ...body.notes, ...Object.values(body.packet.facts).flatMap((fact) => [fact.label, fact.shown]), ...body.numbers.flatMap((one) => [one.title, one.say])];
  const mask: Mask = link.showNames ? (text) => text : await makeMask(db, texts, [workspace.name]);
  return {
    workspaceName: workspace.name, ...common(body, mask, false), frozenOn: localDay(new Date(body.frozenAt), workspace.timeZone), approvedOn: localDay(approvedAt!, workspace.timeZone),
    expiresAt: link.expiresAt.toISOString(), namesHidden: !link.showNames, sample: body.sample,
  };
}
