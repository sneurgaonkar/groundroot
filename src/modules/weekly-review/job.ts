import { and, desc, eq, sql } from "drizzle-orm";
import { TOOLS } from "../../connectors/tools.ts";
import { addDays, instantOf } from "../../core/dates.ts";
import { defineJob } from "../../core/module.ts";
import { deals, leads, outputs } from "../../db/schema.ts";
import { finishedWeeks } from "../../metrics/index.ts";
import { subjectOf } from "../../review/body.ts";
import { readPage } from "../../review/page.ts";
import { startReview } from "../../review/run.ts";
import { isReview, isUntouched } from "../../review/store.ts";
import type { Body } from "./output.ts";

/** Tools whose records the numbers are made of. */
const COUNTED = Object.entries(TOOLS).filter(([, { objects }]) => objects.some((object) => object !== "meetings" && object !== "calls")).map(([kind]) => kind);

export const job = defineJob<Body>({
  // It makes last week's review on Monday, once the sync and the saved weeks are done. The other
  // days find it there, or make up for a Monday that failed, had no data yet or had only a part of it.
  schedule: { at: "06:00" },
  tables: ["outputs", "sync_runs", "sources", "deals", "leads", "jobs", "audit_events"],
  read: readPage,
  async run({ db, env, now, workspace }) {
    const { from: week, to } = finishedWeeks({ now, workspace })[0]!;
    const over = instantOf(addDays(to, 1), "00:00", workspace.timeZone).getTime();
    const [[there], [data]] = await db.batch([
      db.select({
        id: outputs.id,
        // A tool's first sync after that week came in only once this draft was made, and nobody has touched the draft.
        isEarly: sql<number>`${outputs.status} = 'draft' and ${isUntouched} and exists (select 1 from sync_runs r join sources s on s.id = r.source_id
          where s.route <> 'sample' and s.kind in (select value from json_each(${JSON.stringify(COUNTED)})) and r.status in ('ok', 'partial') and r.started >= ${over}
          group by r.source_id having min(r.finished) > outputs.created_at)`,
      }).from(outputs).where(and(isReview, eq(outputs.subjectRef, subjectOf(week)))).orderBy(desc(outputs.status)).limit(1),
      db.select({ any: sql<number>`exists (select 1 from ${deals}) and exists (select 1 from ${leads})` }).from(sql`(select 1)`),
    ]);
    // Someone may have made it by hand already, and their work stays. Without any data there is nothing to say.
    if ((there && !there.isEarly) || !data?.any) return { status: "ok", inputIds: there ? [there.id] : [] };
    return { status: "ok", inputIds: [await startReview(env, db, workspace, { week, replace: there !== undefined }, null, now)] };
  },
});
