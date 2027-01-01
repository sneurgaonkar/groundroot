// What a person decides about a signal: share it, put it away, or make a draft
// fact of it. And hiding a company from the list of active accounts.
import { and, eq, sql } from "drizzle-orm";
import { mayEdit, type Person } from "../brain/person.ts";
import { proposeOnce } from "../brain/index.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { companies, outputs, SAMPLE_PREFIX, watchedPages } from "../db/schema.ts";
import { CHANGE, changeBody, HIDDEN, MODULE } from "./store.ts";

defineErrors({
  signal_not_competitor: { status: 409, what: "Only a change on a competitor's page can become a fact about a competitor.", next: "Add this one in Brain by hand." },
});

const isChange = (id: string) => and(eq(outputs.id, id), eq(outputs.module, MODULE), eq(outputs.kind, CHANGE));
const note = (db: Db, by: Person, action: string, targetKind: string, targetId: string) => auditInsert(db, { actorId: by.id, action, targetKind, targetId, result: "ok", ipHash: by.ipHash });

export async function settleSignal(db: Db, by: Person, id: string, to: "draft" | "approved" | "dismissed", now = new Date()): Promise<void> {
  const [row] = await db.select({ status: outputs.status }).from(outputs).where(isChange(id)).limit(1);
  if (!row) throw new AppError("not_found");
  if (row.status === to) return; // pressed twice
  await changeIf(db, { no_access: mayEdit(db, by), not_found: sql`exists (select 1 from ${outputs} where ${isChange(id)})` }, [
    db.update(outputs).set({ status: to, approvedBy: to === "approved" ? by.id : null, approvedAt: to === "approved" ? now : null }).where(isChange(id)),
    note(db, by, "signal.settle", "output", id),
  ]);
}

/** One name per page, so that its next change offers a new version of the same fact: "competitor.brindlecrew_pricing". */
export function factKeyOf(address: string): string {
  const { hostname, pathname } = new URL(address);
  const name = hostname.replace(/^www\./, "").split(".").slice(0, -1).join(" ");
  const words = `${name} ${pathname}`.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return `competitor.${words.join("_").slice(0, 80).replace(/_$/, "") || "page"}`;
}

export async function draftFromSignal(db: Db, by: Person, id: string, statement: string): Promise<{ added: boolean }> {
  const [row] = await db.select({ body: outputs.bodyJson, kind: watchedPages.kind }).from(outputs).innerJoin(watchedPages, eq(watchedPages.id, outputs.subjectRef)).where(isChange(id)).limit(1);
  if (!row) throw new AppError("not_found");
  if (row.kind !== "competitor") throw new AppError("signal_not_competitor");
  const { url, added, removed } = changeBody.parse(row.body);
  await changeIf(db, { no_access: mayEdit(db, by) }, [db.select({ id: outputs.id }).from(outputs).where(isChange(id))]);
  // Words that are gone say what it was. New ones say what it is, so they are the better proof.
  const quote = (added.length > 0 ? added : removed).join(" / ");
  const { added: isNew } = await proposeOnce(db, { key: factKeyOf(url), type: "competitor", statement, sources: [{ kind: "website", ref: url, quote }] }, [note(db, by, "signal.fact", "output", id)]);
  return { added: isNew };
}

/** One row per company, so hiding it again starts the 30 days over. A sample company's row goes with the sample. */
export async function hideAccount(db: Db, by: Person, companyId: string, hidden: boolean, now = new Date()): Promise<void> {
  const id = `${companyId.startsWith(SAMPLE_PREFIX) ? SAMPLE_PREFIX : ""}hidden_${companyId}`;
  await changeIf(db, { no_access: mayEdit(db, by), not_found: sql`exists (select 1 from ${companies} where ${companies.id} = ${companyId})` }, [
    hidden
      ? db.insert(outputs).values({ id, module: MODULE, kind: HIDDEN, subjectRef: companyId, bodyJson: {}, sourcesJson: [], status: "dismissed", createdBy: by.id, createdAt: now }).onConflictDoUpdate({ target: outputs.id, set: { createdAt: now, createdBy: by.id } })
      : db.delete(outputs).where(eq(outputs.id, id)),
    note(db, by, "signal.account", "company", companyId),
  ]);
}
