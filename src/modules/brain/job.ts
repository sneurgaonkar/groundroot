import { eq, sql } from "drizzle-orm";
import { listDocuments } from "../../brain/documents.ts";
import { readDecisions } from "../../brain/decisions.ts";
import { viewFacts } from "../../brain/facts.ts";
import { localDay } from "../../core/dates.ts";
import { defineJob } from "../../core/module.ts";
import { facts, user } from "../../db/schema.ts";
import type { Body } from "./output.ts";

const MOST = 1000;

export const job = defineJob<Body>({
  // The nightly check for questions is a core job: it goes on when this page is off.
  schedule: null,
  synced: false,
  async read({ db, now, workspace, role }) {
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
