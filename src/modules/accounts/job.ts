import { and, eq, inArray, ne } from "drizzle-orm";
import { BRIEF_TABLES, comingDays, eveningBriefs } from "../../accounts/briefs.ts";
import { listAccounts } from "../../accounts/list.ts";
import { showLists } from "../../accounts/lists.ts";
import { isSyncLate } from "../../connectors/late.ts";
import { CALENDAR_KINDS } from "../../connectors/index.ts";
import { defineJob, type ReadContext } from "../../core/module.ts";
import { sources } from "../../db/schema.ts";
import type { Body } from "./output.ts";

const OLD_FILE_MS = 7 * 24 * 60 * 60_000;

/** The page's own "late" mark covers the companies. The calendar is a tool of its own. */
async function calendarState({ db, now }: ReadContext): Promise<Body["calendar"]> {
  const [calendars, [sample]] = await db.batch([
    db.select().from(sources).where(and(inArray(sources.kind, [...CALENDAR_KINDS]), ne(sources.status, "disconnected"))),
    db.select({ id: sources.id }).from(sources).where(eq(sources.route, "sample")).limit(1),
  ]);
  if (calendars.some((one) => isSyncLate(one, now))) return "late";
  if (calendars.some((one) => one.route === "csv" && one.lastOkAt && now.getTime() - one.lastOkAt.getTime() > OLD_FILE_MS)) return "old_file";
  return calendars.some((one) => one.lastOkAt) || sample ? "ok" : "none";
}

export const job = defineJob<Body>({
  // Tomorrow's briefs, once the working day is over.
  schedule: { at: "18:00" },
  tables: BRIEF_TABLES,
  async read(ctx) {
    const { db, now, workspace, role, page, query = {} } = ctx;
    if (page === "lists") return { briefs: null, calendar: "ok", list: null, lists: query.list ? null : await showLists(ctx) };
    const [briefs, calendar, list] = await Promise.all([
      role === "reader" ? null : comingDays(db, workspace, now),
      calendarState(ctx),
      query.company || query.day || query.customers || query.renewal ? null : listAccounts(db, now, {}),
    ]);
    return { briefs, calendar, list, lists: null };
  },
  run: eveningBriefs,
});
