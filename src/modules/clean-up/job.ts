import { and, eq } from "drizzle-orm";
import { readAutomations } from "../../automations/read.ts";
import { findProposals } from "../../cleanup/find.ts";
import { readCleanup } from "../../cleanup/read.ts";
import { defineJob } from "../../core/module.ts";
import { sources } from "../../db/schema.ts";
import type { Body } from "./output.ts";

export const job = defineJob<Body>({
  // After the night's syncs and the check of facts.
  schedule: { at: "06:10" },
  tables: ["proposals", "sources", "deals", "deal_events", "stages", "people", "companies"],
  async read(context) {
    const { db, workspace } = context;
    const [cleanup, automations, slack] = await Promise.all([
      readCleanup(context), readAutomations(context),
      db.select({ id: sources.id }).from(sources).where(and(eq(sources.kind, "slack"), eq(sources.status, "connected"))).limit(1),
    ]);
    return { ...cleanup, automations, slack: slack.length > 0, currency: workspace.currency };
  },
  async run(context) {
    await findProposals(context);
    return { status: "ok", inputIds: [] };
  },
});
