import { readAutomations } from "../../automations/read.ts";
import { findProposals } from "../../cleanup/find.ts";
import { readCleanup } from "../../cleanup/read.ts";
import { connectedChat } from "../../connectors/index.ts";
import { defineJob } from "../../core/module.ts";
import type { Body } from "./output.ts";

export const job = defineJob<Body>({
  // After the night's syncs and the check of facts.
  schedule: { at: "06:10" },
  tables: ["proposals", "sources", "deals", "deal_events", "stages", "people", "companies"],
  async read(context) {
    const { db, workspace } = context;
    const [cleanup, automations, chat] = await Promise.all([
      readCleanup(context), readAutomations(context),
      connectedChat(db),
    ]);
    return { ...cleanup, automations, slack: chat.length > 0, currency: workspace.currency };
  },
  async run(context) {
    await findProposals(context);
    return { status: "ok", inputIds: [] };
  },
});
