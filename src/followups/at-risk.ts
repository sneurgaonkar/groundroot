// Deals at risk: whose deals someone sees is decided here, as for the follow-up
// list, and what counts as a reason in src/metrics/deals-at-risk.ts. A
// competitor that the customer named on a call is added here, because it takes
// the names in Brain and the rule on who may read calls.
import { sql } from "drizzle-orm";
import { names } from "../answers/names.ts";
import { MOST_AT_RISK } from "../core/api/followups.ts";
import type { Returns } from "../core/contract.ts";
import { localDay } from "../core/dates.ts";
import { SAMPLE_PREFIX } from "../db/schema.ts";
import { formatValue, onlySample, readDealsAtRisk } from "../metrics/index.ts";
import { seesCalls } from "../voices/page.ts";
import { whoseList, type ListContext } from "./list.ts";
import { nameOfOwner } from "./people.ts";

type View = Returns<"dealsAtRisk">;
type Deal = View["deals"][number];
type Reason = Deal["reasons"][number];
/** The most pressing first. The first one also says what to do next. */
const ORDER: readonly Reason["kind"][] = ["late", "competitor", "no_meeting", "one_contact", "moved", "slow", "stale"];

export async function listDealsAtRisk(ctx: ListContext, asked?: string): Promise<View> {
  const { workspace, person: { role } } = ctx;
  const whose = whoseList(ctx, asked);
  const [{ sample, crm, own, who, people }, { knowledge, meetings, deals }, { known, named }] = await Promise.all([whose, readDealsAtRisk(ctx, whose.then(({ sample: made, who: wanted, ids }) => ({ sample: made, owners: wanted === "all" ? null : ids }))), readNamed(ctx)]);
  const owners = new Map(crm.map((one) => [one.id, nameOfOwner(one)]));
  const risky = deals.flatMap((deal): Deal[] => {
    const call = named.get(deal.id);
    const reasons: Reason[] = [
      ...deal.reasons.map(({ kind, row, ...one }): Reason => ({ kind, day: "day" in one ? one.day : null, times: "times" in one ? one.times : null, stay: "won" in one ? { days: one.days, longerThan: one.longerThan, won: one.won } : null, name: null, row: deal.company && { in: "account", id: row } })),
      ...(call ? [{ kind: "competitor" as const, day: localDay(new Date(call.at), workspace.timeZone), times: null, stay: null, name: call.name, row: seesCalls(role, workspace) ? { in: "call" as const, id: call.id } : deal.company && { in: "account" as const, id: `quote-${call.quote}` } }] : []),
    ].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
    const { id, name, stage, company, amount, currency, closeDate, ownerId } = deal;
    return reasons.length === 0 ? [] : [{ id, name, stage, company, closeDate, value: amount === null ? null : formatValue(amount, "money", currency), owner: who === "all" && ownerId ? owners.get(ownerId) ?? null : null, reasons }];
  });
  return {
    sample, linked: own.length > 0, who, people, open: deals.length, total: risky.length, deals: risky.slice(0, MOST_AT_RISK),
    meetings, competitors: known, late: knowledge.late, through: knowledge.through?.toISOString() ?? null,
  };
}

type Said = { deal: string; quote: string; text: string; call: string; at: number };
/** The latest call on which the customer named a competitor of yours, for each deal. Only recorded calls that people agreed to, and only since the deal began. */
async function readNamed({ db, now, workspace, person: { role } }: ListContext): Promise<{ known: boolean; named: Map<string, { id: string; name: string; quote: string; at: number }> }> {
  const sample = await onlySample(db);
  const competitors = sql`select trim(json_extract(value_json, '$.name')) as name from facts where type = 'competitor' and status = 'approved' and ${sql.raw(`id ${sample ? "" : "not "}glob '${SAMPLE_PREFIX}*'`)} and coalesce(trim(json_extract(value_json, '$.name')), '') <> ''`;
  const named = new Map<string, { id: string; name: string; quote: string; at: number }>();
  // A call that names no deal counts for the company's only open one. With two, we don't guess.
  const [facts, rows] = await Promise.all([db.all<{ name: string }>(competitors), db.all<Said>(sql`select d.id as deal, q.id as quote, q.text, k.id as call, k.started_at as at
    from deals d join calls k on k.deal_id = d.id or (k.deal_id is null and k.company_id = d.company_id and not exists (select 1 from deals o where o.company_id = d.company_id and o.id <> d.id and o.is_open and o.deleted_at is null))
      join utterances u on u.call_id = k.id join quotes q on q.utterance_id = u.id
    where d.is_open and d.deleted_at is null and ${sql.raw(`d.id ${sample ? "" : "not "}glob '${SAMPLE_PREFIX}*'`)} and k.consent_confirmed and k.started_at >= d.created_on and k.started_at <= ${now.getTime()} and u.is_customer
      and exists (select 1 from (${competitors}) n where instr(lower(q.text), lower(n.name)) > 0) ${seesCalls(role, workspace) ? sql`` : sql`and q.approved_for_use`}
    order by k.started_at desc, q.start_second, q.id`)]);
  for (const { deal, quote, text, call, at } of rows) {
    const name = named.has(deal) ? undefined : facts.find((one) => names(text, one.name))?.name;
    if (name) named.set(deal, { id: call, name, quote, at });
  }
  return { known: facts.length > 0, named };
}
