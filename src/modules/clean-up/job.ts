import { findProposals } from "../../cleanup/find.ts";
import { readCleanup } from "../../cleanup/read.ts";
import { defineJob } from "../../core/module.ts";
import type { Body } from "./output.ts";

export const job = defineJob<Body>({
  // After the night's syncs and the check of facts.
  schedule: { at: "06:10" },
  tables: ["proposals", "sources", "deals", "deal_events", "stages", "people", "companies"],
  async read(context) {
    return readCleanup(context);
  },
  async run(context) {
    await findProposals(context);
    return { status: "ok", inputIds: [] };
  },
});
