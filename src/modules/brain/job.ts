import { and, eq, inArray, sql } from "drizzle-orm";
import { listDocuments } from "../../brain/documents.ts";
import { readDecisions } from "../../brain/decisions.ts";
import { viewFacts, type FactType } from "../../brain/facts.ts";
import { stateOf, statesOf, subjectOf } from "../../brain/playbook.ts";
import { localDay } from "../../core/dates.ts";
import { defineJob, type ReadContext } from "../../core/module.ts";
import { facts, user } from "../../db/schema.ts";
import { PLAYBOOK_PAGES, type Body, type Playbook } from "./output.ts";

const MOST = 1000;
/** Which facts each page of the Playbook is made of. */
const MADE_OF: Record<Playbook["page"], readonly FactType[]> = {
  "message-guide": ["company", "positioning", "message_rule", "tone", "proof"],
  "product-tour": ["feature"], "buyer-questions": ["buyer_question"], competitors: ["competitor"],
};
async function readPlaybook({ db, role }: ReadContext, page: Playbook["page"]): Promise<Playbook> {
  const found = await viewFacts(db, and(eq(facts.status, "approved"), inArray(facts.type, [...MADE_OF[page]])), sql`${facts.key}`, MOST + 1);
  const told = found.map((fact) => ({ ...fact, valueJson: fact.value }));
  const states = statesOf(told);
  return {
    page, canEdit: role !== "reader", more: found.length > MOST,
    facts: told.slice(0, MOST).map((fact) => {
      const { id, key, type, statement, value, audience, sayLine, confirmedAt, questioned } = fact;
      const state = type === "feature" ? states.get(subjectOf(fact)) ?? "not_sure" : null;
      return { id, key, type, statement, value, audience, sayLine, confirmedAt, questioned, owner: fact.owner?.name ?? null, state, disagrees: state !== null && told.some((other) => other.type === "feature" && subjectOf(other) === subjectOf(fact) && stateOf(other.value) !== state) };
    }),
  };
}

export const job = defineJob<Body | Playbook>({
  // The nightly check for questions is a core job: it goes on when this page is off.
  schedule: null,
  synced: false,
  async read(ctx) {
    const { db, now, workspace, role } = ctx;
    const page = PLAYBOOK_PAGES.find((one) => one === ctx.page);
    if (page) return readPlaybook(ctx, page);
    const canEdit = role !== "reader";
    const [approved, drafts, questions, documents, people] = await Promise.all([
      viewFacts(db, eq(facts.status, "approved"), sql`${facts.key}`, MOST + 1),
      canEdit ? viewFacts(db, eq(facts.status, "draft"), sql`${facts.createdAt} desc`, 200) : [],
      canEdit ? readDecisions(db) : [],
      listDocuments(db),
      canEdit ? db.select({ id: user.id, name: user.name }).from(user).orderBy(user.name).limit(200) : [],
    ]);
    const hideCalls = !canEdit && !workspace.readersSeeTranscripts;
    return {
      today: localDay(now, workspace.timeZone), canEdit,
      facts: approved.slice(0, MOST).map((fact) => (hideCalls ? { ...fact, sources: fact.sources.map((source) => (source.kind === "call" ? { ...source, quote: null } : source)) } : fact)),
      more: approved.length > MOST, drafts, questions, documents, people,
    };
  },
});
