import { sql } from "drizzle-orm";
import { defineJob } from "../../core/module.ts";
import { deals, leads } from "../../db/schema.ts";
import { monthOf, startSummary } from "../../leadership/run.ts";
import { listSummaries } from "../../leadership/store.ts";
import { readPage } from "../../leadership/view.ts";
import type { Body } from "./output.ts";

export const job = defineJob<Body>({
  // On the first morning of a month, after the sync. The other days find it there, or make up for a morning that failed or had no data yet.
  schedule: { at: "06:30" },
  tables: ["outputs", "deals", "leads", "jobs", "audit_events"],
  read: readPage,
  async run({ db, env, now, workspace }) {
    const month = monthOf(now, workspace);
    const there = (await listSummaries(db)).find((one) => one.month === month);
    if (there) return { status: "ok", inputIds: [there.id] };
    const [data] = await db.select({ any: sql<number>`exists (select 1 from ${deals}) and exists (select 1 from ${leads})` }).from(sql`(select 1)`);
    if (!data?.any) return { status: "ok", inputIds: [] };
    return { status: "ok", inputIds: [await startSummary(env, db, workspace, false, null, now)] };
  },
});
