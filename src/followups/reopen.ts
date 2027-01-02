// Lost deals worth another look, as one person may see them, and the draft that
// starts from one. What is on the list is decided in src/metrics/reopen.ts.
import { eq, sql } from "drizzle-orm";
import type { Returns } from "../core/contract.ts";
import { formatDay, localDay } from "../core/dates.ts";
import { AppError } from "../core/errors.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import { idFrom } from "../core/ids.ts";
import { mayEdit } from "../brain/person.ts";
import { followupMarks, moduleSettings } from "../db/schema.ts";
import { formatValue } from "../metrics/index.ts";
import { readReopens, type Change, type Reopen, type Reopens } from "../metrics/reopen.ts";
import { startDraft } from "../write/drafts.ts";
import type { ListContext } from "./list.ts";
import { nameOfOwner, ownNumbers, readOwners } from "./people.ts";

export const REOPEN = "reopen:";
const MOST = 100;

type Mark = Pick<typeof followupMarks.$inferSelect, "action" | "until" | "updatedAt">;
/** Done is for good, unless something new changed after it. */
function isCleared({ changes }: Reopen, mark: Mark | undefined, { now, workspace: { timeZone } }: ListContext): boolean {
  if (!mark) return false;
  const marked = localDay(mark.updatedAt, timeZone);
  if (changes.some((one) => (one.kind === "date" && one.on > marked) || (one.kind === "active" && one.from > marked))) return false;
  return mark.action === "done" || (mark.until !== null && mark.until > now);
}

async function look(ctx: ListContext, marked = true) {
  const { db, person } = ctx;
  const [found, marks, { real, made }] = await Promise.all([
    readReopens(ctx), marked ? db.select().from(followupMarks).where(sql`${followupMarks.item} glob ${`${REOPEN}*`}`) : [],
    Promise.all([readOwners(ctx, false), readOwners(ctx, true)]).then(([a, b]) => ({ real: a.owners, made: b.owners })),
  ]);
  const crm = found.sample ? made : real, own = ownNumbers(crm, person.id), byItem = new Map(marks.map((one) => [one.item, one]));
  // The same as on the list beside it: an owner sees all, and anyone else what is theirs.
  const items = found.items.filter((one) => (person.role === "owner" || (one.ownerId !== null && own.includes(one.ownerId))) && !isCleared(one, byItem.get(REOPEN + one.deal.id), ctx));
  return { found, crm, own, items };
}

export async function listReopens(ctx: ListContext): Promise<Returns<"reopens">> {
  const { person: { role }, now, workspace } = ctx;
  const { found, crm, own, items } = await look(ctx);
  const sees = role !== "reader" || workspace.readersSeeTranscripts, names = new Map(crm.map((one) => [one.id, nameOfOwner(one)]));
  return {
    linked: role === "owner" || own.length > 0, canMark: role !== "reader", today: localDay(now, workspace.timeZone), total: items.length,
    ...counted(found, role === "owner"),
    items: items.slice(0, MOST).map(({ deal, company, ownerId, lostOn, reason, changes, quote }) => ({
      item: REOPEN + deal.id, company, deal: { id: deal.id, name: deal.name, value: deal.amount === null ? null : formatValue(deal.amount, "money", deal.currency) }, lostOn,
      // A reason can be a colleague's own sentence about a person.
      reason: sees ? reason : null, reasonHidden: !sees && reason !== null, changes: changes.map(saysOf),
      quote: quote && (sees || quote.cleared) ? { text: quote.text, on: quote.on } : null,
      owner: role !== "owner" ? null : ownerId === null ? "Nobody owns it in the CRM" : names.get(ownerId) ?? null,
    })),
  };
}
/** How many there are in all is for whoever sees them all. */
const counted = ({ lost, noReason, notLive, optedOut }: Reopens, all: boolean): Pick<Returns<"reopens">, "all"> => ({ all: all ? { lost, noReason, notLive, optedOut } : null });

export function saysOf(change: Change): { kind: Change["kind"]; says: string } {
  if (change.kind === "feature") return { kind: "feature", says: `${change.feature} is live now, as your Playbook says.` };
  if (change.kind === "date") return { kind: "date", says: `The time they named has come: ${formatDay(change.on)}.` };
  return { kind: "active", says: `They got active again: ${change.why}` };
}

/** One that this person may act on, also when it is marked already. */
export async function findReopen(ctx: ListContext, item: string, marked: boolean): Promise<{ item: string; covers: string[] } | undefined> {
  return (await look(ctx, marked)).items.some((one) => REOPEN + one.deal.id === item) ? { item, covers: [item] } : undefined;
}

/** An outline from our recipe, without AI, with what changed beside it. One for each deal, so asking twice opens the same one. */
export async function draftReopen(ctx: ListContext, item: string): Promise<{ id: string }> {
  const { db, now, person } = ctx;
  const [[off], { items }] = await Promise.all([db.select({ id: moduleSettings.id }).from(moduleSettings).where(sql`${eq(moduleSettings.id, "write")} and ${moduleSettings.enabled} = 0`).limit(1), look(ctx, false)]);
  if (off) throw new AppError("module_off");
  const one = items.find(({ deal }) => REOPEN + deal.id === item);
  if (!one) throw new AppError("followup_gone");
  const id = await idFrom("", "reopen", one.deal.id);
  const why = one.reason === null ? "Your CRM has no reason for it." : `The reason in your CRM: ${one.reason.replace(/[.\s]+$/, "")}.`;
  await changeIf(db, { no_access: mayEdit(db, person) }, [auditInsert(db, { actorId: person.id, action: "followup.draft", targetKind: "deal", targetId: one.deal.id, result: "ok", ipHash: person.ipHash })]);
  await startDraft({ db, now }, { id, recipe: "reopen-a-lost-deal", note: `This is for ${one.company.name}. They said no on ${formatDay(one.lostOn)}. ${why} What changed: ${one.changes.map((change) => saysOf(change).says).join(" ")}` });
  return { id };
}
