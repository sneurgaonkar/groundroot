import { and, eq, sql } from "drizzle-orm";
import { defineJob } from "../../core/module.ts";
import { deals, leads, outputs } from "../../db/schema.ts";
import { finishedWeeks } from "../../metrics/index.ts";
import { subjectOf } from "../../review/body.ts";
import { readPage } from "../../review/page.ts";
import { startReview } from "../../review/run.ts";
import { isReview } from "../../review/store.ts";
import type { Body } from "./output.ts";

export const job = defineJob<Body>({
  // It makes last week's review on Monday, once the sync and the saved weeks are done. The other
  // days only find it there, or make up for a Monday that failed or had no data yet.
  schedule: { at: "06:00" },
  read: readPage,
  async run({ db, env, now, workspace }) {
    const week = finishedWeeks({ now, workspace })[0]!.from;
    const [[there], [data]] = await db.batch([
      db.select({ id: outputs.id }).from(outputs).where(and(isReview, eq(outputs.subjectRef, subjectOf(week)))).limit(1),
      db.select({ any: sql<number>`exists (select 1 from ${deals}) and exists (select 1 from ${leads})` }).from(sql`(select 1)`),
    ]);
    // Someone may have made it by hand already, and their work stays. Without any data there is nothing to say.
    if (there || !data?.any) return { status: "ok", inputIds: there ? [there.id] : [] };
    return { status: "ok", inputIds: [await startReview(env, db, workspace, { week, replace: false }, null, now)] };
  },
});
