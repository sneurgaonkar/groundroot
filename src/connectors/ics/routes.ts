// An uploaded calendar file. It is read in the request itself, because it is
// small, and nothing of it is kept but the meetings.
import { and, eq, ne } from "drizzle-orm";
import { auditInsert } from "../../core/audit.ts";
import { API } from "../../core/contract.ts";
import { localDay, utcRange } from "../../core/dates.ts";
import { AppError } from "../../core/errors.ts";
import { route, type Route } from "../../core/http.ts";
import { newId } from "../../core/ids.ts";
import { takeTry } from "../../core/limits.ts";
import { getWorkspace } from "../../core/settings.ts";
import { sources, syncRuns, user } from "../../db/schema.ts";
import { codeOf } from "../../ops/errors.ts";
import { finishFailed, finishOk, takeLock } from "../../ops/locks.ts";
import { BRIEFS_OF } from "../../sync/gone.ts";
import { forgetPosition, isDeleting } from "../../sync/index.ts";
import { deleteLock, LOCK_MINUTES, syncLock } from "../../sync/locks.ts";
import { meetingDays } from "../../sync/run.ts";
import { savePage } from "../../sync/save.ts";
import { EXAMPLES, missingText } from "../../sync/words.ts";
import { ownDomainsOf } from "../../core/domains.ts";
import { openSettings } from "../settings.ts";
import { isCalendar } from "../types.ts";
import { findSource, saveSource } from "../switch.ts";
import { readCalendar } from "./read.ts";

const MAX_BYTES = 20_000_000;
const GONE = "FROM meetings WHERE source_id = ?1 AND updated_at < ?2 AND starts_at >= ?3 AND starts_at < ?4";

async function readText(body: ReadableStream<Uint8Array> | null): Promise<string> {
  if (!body) throw new AppError("ics_wrong_file");
  // A letter it doesn't know becomes a mark, which can only spoil a title.
  const decoder = new TextDecoder("utf-8");
  let text = "";
  let size = 0;
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new AppError("ics_too_large");
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

const uploadCalendar = route({
  ...API.uploadCalendar,
  handler: async ({ env, db, request, actor, params, ipHash }) => {
    await takeTry(db, `upload:${actor.id}`, 20);
    const source = await findSource(db, params.id);
    if (!isCalendar(source.kind)) throw new AppError("upload_wrong_kind");
    const text = await readText(request.body);
    const now = new Date();
    const { timeZone } = await getWorkspace(db);
    const owners = await db.select({ email: user.email }).from(user).where(eq(user.role, "owner"));
    const own = ownDomainsOf(owners.map((one) => one.email));
    const { from, to } = utcRange(meetingDays(localDay(now, timeZone)));
    const { records, skipped } = readCalendar(text, { from, to, zone: timeZone, me: actor.email, own });

    const [removal] = await db.select({ id: sources.id }).from(sources).where(and(eq(sources.id, source.id), isDeleting(db, source.id)));
    if (removal) throw new AppError("connection_busy");
    const runId = newId();
    if (!(await takeLock(db, syncLock(source.id), runId, now, LOCK_MINUTES))) throw new AppError("upload_sync_running");
    try {
      const { DB } = env;
      await DB.batch([
        // Fails the whole batch if the tool is being removed, or another run took over. json() refuses a word that isn't JSON.
        DB.prepare("SELECT json(CASE WHEN EXISTS (SELECT 1 FROM jobs WHERE name = ?1 AND lock_token = ?2) AND NOT EXISTS (SELECT 1 FROM jobs WHERE name = ?3) THEN '1' ELSE 'stop' END)").bind(syncLock(source.id), runId, deleteLock(source.id)),
        ...(await savePage({ env, sourceId: source.id, tool: source.kind, now, ownDomains: own, rerouted: false }, "meetings", records)),
        // What isn't in the newest file was canceled, or belongs to another calendar.
        ...[`${BRIEFS_OF} (SELECT id ${GONE})`, `DELETE ${GONE}`].map((statement) => DB.prepare(statement).bind(source.id, now.getTime(), from.getTime(), to.getTime())),
      ]);
      // The key goes, and so do the calendars' addresses: nothing needs them any more.
      const { key: _key, choice: _choice, waiting: _waiting, pending: _pending, ...settings } = await openSettings(env, source);
      const outcome = { object: "meetings" as const, started: now.toISOString(), rowsIn: records.length, skipped: skipped.length, forgotten: 0, examples: skipped.slice(0, EXAMPLES), code: null, noRight: false, kept: null };
      await saveSource({ env, db }, source, {
        values: { route: "csv", status: "connected" }, settings,
        alongside: [
          forgetPosition(db, source.id),
          db.insert(syncRuns).values({ id: runId, sourceId: source.id, started: now, finished: now, rowsIn: records.length, rowsSkipped: skipped.length, status: skipped.length > 0 ? "partial" : "ok", errorPlain: missingText(source.kind, [outcome]) }),
          db.update(sources).set({ lastOkAt: now, updatedAt: now }).where(and(eq(sources.id, source.id), ne(sources.status, "disconnected"))),
          auditInsert(db, { actorId: actor.id, action: "upload.import", targetKind: "source", targetId: source.id, result: "ok", ipHash }),
          finishOk(db, syncLock(source.id), runId, now),
        ],
      });
    } catch (error) {
      await finishFailed(db, syncLock(source.id), runId, codeOf(error));
      throw error;
    }
    const saved = await env.DB.prepare("SELECT count(*) AS meetings, count(company_id) AS matched FROM meetings WHERE source_id = ?1 AND updated_at = ?2").bind(source.id, now.getTime()).first<{ meetings: number; matched: number }>();
    return saved!;
  },
});

export const calendarRoutes: Route[] = [uploadCalendar];
