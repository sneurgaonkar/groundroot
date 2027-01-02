// A plan for one open deal with a competitor in it: what was said, how earlier
// deals against them ended, and what your approved card says. Code puts it
// together each time it is opened, and no AI has a part in it.
import { eq } from "drizzle-orm";
import type { z } from "zod";
import { readFacts } from "../brain/index.ts";
import { CARD_LISTS } from "../brain/playbook.ts";
import type { planView } from "../core/api/accounts.ts";
import { localDay } from "../core/dates.ts";
import type { Workspace } from "../core/module.ts";
import { excerptOf } from "../crm-text/excerpt.ts";
import { textsAreOn } from "../crm-text/store.ts";
import type { Db } from "../db/index.ts";
import { calls, companies, deals, SAMPLE_PREFIX } from "../db/schema.ts";
import { namedOn, recordsAgainst, RECORD_MONTHS, type RivalRecord } from "../metrics/deal-rivals.ts";
import { formatValue } from "../metrics/index.ts";
import { readRivals, type Rival } from "../metrics/said-on-deals.ts";

export type Plan = z.output<typeof planView>;
type Context = { db: Db; workspace: Workspace; now: Date };
type Deal = Pick<typeof deals.$inferSelect, "id" | "companyId" | "createdOn" | "name">;
const MOST = { said: 8, past: 5, questions: 3 };

export const isSample = (id: string): boolean => id.startsWith(SAMPLE_PREFIX);

/** Which competitors came up on a company's open deals, and when last. One entry for a deal and a competitor, however often. */
export type PlanFor = { dealId: string; deal: string; key: string; name: string; on: string };
export async function plansOn({ db, workspace, now }: Context, open: readonly Deal[], rivals: readonly Rival[]): Promise<PlanFor[]> {
  const last = new Map<string, PlanFor>(), names = new Map(open.map((one) => [one.id, one.name]));
  // Newest first, so the first of each is the last time.
  for (const { deal, at, rivals: named } of await namedOn({ db, now, keepDays: workspace.transcriptDays }, open, rivals)) for (const { key, name } of named) {
    const id = `${deal}:${key}`;
    if (!last.has(id)) last.set(id, { dealId: deal, deal: names.get(deal)!, key, name, on: localDay(new Date(at), workspace.timeZone) });
  }
  return [...last.values()];
}

const many = (n: number) => formatValue(n, "count", null);
/** One sentence on how earlier deals went. It says so when there are none. */
export function recordSays(name: string, { won, lost, rate }: RivalRecord): string {
  const all = won + lost;
  if (all === 0) return `No deal against ${name} has ended in the last ${RECORD_MONTHS} months, as far as we can tell, so you have no record against them yet.`;
  return `You won ${many(won)} of ${many(all)} ${all === 1 ? "deal" : "deals"} against ${name} that ended in the last ${RECORD_MONTHS} months${rate === null ? ". That is too few for a rate." : `, which is ${formatValue(rate, "rate", null)}.`}`;
}

const listOf = (value: unknown, name: (typeof CARD_LISTS)[number]): string[] => {
  const found = value && typeof value === "object" ? (value as Record<string, unknown>)[name] : undefined;
  return Array.isArray(found) ? found.filter((one): one is string => typeof one === "string" && one.trim() !== "") : [];
};

/** null if the deal isn't there. Only for owners and editors: a card is for your own team. */
export async function readPlan({ db, workspace, now }: Context, dealId: string): Promise<Plan | null> {
  const zone = workspace.timeZone;
  const [[row], rivals, cards, crm] = await Promise.all([
    db.select({ deal: deals, company: { id: companies.id, name: companies.name } }).from(deals).leftJoin(companies, eq(companies.id, deals.companyId)).where(eq(deals.id, dealId)),
    readRivals(db, isSample(dealId)), readFacts(db, { types: ["competitor"], internal: true }), textsAreOn({ DB: db.$client }),
  ]);
  if (!row || row.deal.deletedAt) return null;
  const { deal, company } = row;
  const head = {
    company, crm, deal: { id: deal.id, name: deal.name, stage: deal.stage, isOpen: deal.isOpen, value: deal.amount === null ? null : formatValue(deal.amount, "money", deal.currency), day: deal.isOpen ? deal.closeDate : deal.closedAt && localDay(deal.closedAt, zone) },
  };
  // A plan is for a deal that can still be won.
  if (!deal.isOpen) return { ...head, rivals: [] };
  const named = await namedOn({ db, now, keepDays: workspace.transcriptDays }, [deal], rivals);
  const there = rivals.filter((one) => named.some((mention) => mention.rivals.some((rival) => rival.key === one.key)));
  if (there.length === 0) return { ...head, rivals: [] };
  const [records, titles] = await Promise.all([
    recordsAgainst({ db, now }, deal.sourceId, there),
    db.select({ id: calls.id, title: calls.title }).from(calls).where(eq(calls.companyId, deal.companyId ?? "")).limit(1_000),
  ]);
  const titleOf = new Map(titles.map((one) => [one.id, one.title]));
  return {
    ...head,
    rivals: there.map(({ key, name }) => {
      const mine = named.filter((one) => one.rivals.some((rival) => rival.key === key)), record = records.get(key)!, card = cards.find((one) => one.key === key);
      const list = (from: (typeof CARD_LISTS)[number]) => listOf(card?.valueJson, from);
      return {
        key, name, times: mine.length,
        said: mine.slice(0, MOST.said).map(({ id, at, text, from, call }) => ({
          id, from, on: localDay(new Date(at), zone), callId: call, title: call === null ? null : titleOf.get(call) ?? null,
          // What someone wrote in a CRM can hold anything, so only the part with the name is shown, and nothing with a contact detail.
          text: from === "call" ? text : excerptOf(text, [name]),
        })),
        record: { says: recordSays(name, record), won: record.won, lost: record.lost, past: record.deals.slice(0, MOST.past).map(({ id, companyId, company: who, won, closedAt, reason }) => ({ id, companyId, company: who, won, on: localDay(new Date(closedAt), zone), reason })) },
        card: { statement: card?.statement ?? "", questioned: card?.questioned ?? false, win: [...list("our_edge"), ...list("stops")], lose: [...list("good_at"), ...list("not_an_edge")], ask: list("ask_them").slice(0, MOST.questions) },
      };
    }),
  };
}
