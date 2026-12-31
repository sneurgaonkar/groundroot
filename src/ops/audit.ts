import { and, desc, eq, sql } from "drizzle-orm";
import { auditInsert } from "../core/audit.ts";
import { API } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { route } from "../core/http.ts";
import { takeTry } from "../core/limits.ts";
import type { Db } from "../db/index.ts";
import { auditEvents, user } from "../db/schema.ts";
import { codeOf, recordError } from "./errors.ts";

const PAGE = 50;
const EXPORT_PAGE = 500;

/** Where a page ended: a time and an id, since many rows can share a time. */
type Cursor = { time: number; id: string };

function parseCursor(text: string): Cursor {
  const match = /^(\d{1,15})\.([\w-]{1,64})$/.exec(text);
  if (!match) throw new AppError("bad_input", { before: "Reload the page and start from the newest entry." });
  return { time: Number(match[1]), id: match[2]! };
}

/** Newest first. Names are looked up now, never stored, so the log itself holds only ids. */
function readEvents(db: Db, before: Cursor | null, limit: number) {
  return db
    .select({ event: auditEvents, actorName: user.name })
    .from(auditEvents)
    .leftJoin(user, eq(user.id, auditEvents.actorId))
    // The first test is implied by the second. It lets the database use its index on time.
    .where(before ? and(sql`${auditEvents.happenedAt} <= ${before.time}`, sql`(${auditEvents.happenedAt}, ${auditEvents.id}) < (${before.time}, ${before.id})`) : undefined)
    .orderBy(desc(auditEvents.happenedAt), desc(auditEvents.id))
    .limit(limit);
}

const list = route({
  ...API.audit,
  handler: async ({ db, query }) => {
    // One extra row shows whether there is another page.
    const rows = await readEvents(db, query.before ? parseCursor(query.before) : null, PAGE + 1);
    const page = rows.slice(0, PAGE);
    const last = page.at(-1)?.event;
    return {
      events: page.map(({ event, actorName }) => ({ id: event.id, happenedAt: event.happenedAt.toISOString(), actorName, action: event.action, targetKind: event.targetKind, targetId: event.targetId, result: event.result })),
      before: rows.length > PAGE && last ? `${last.happenedAt.getTime()}.${last.id}` : null,
    };
  },
});

/** Quoted, and with a leading ' where a spreadsheet would otherwise run the cell as a formula. */
export const csvCell = (value: string | null): string => `"${(value ?? "").replace(/^(?=[\s]*[=+\-@\t\r\n])/, "'").replaceAll('"', '""')}"`;
export const csvLine = (cells: (string | null)[]): string => `${cells.map(csvCell).join(",")}\r\n`;

const exportCsv = route({
  ...API.exportAudit,
  handler: async ({ db, actor, ipHash }) => {
    await takeTry(db, `audit-export:${actor.id}`, 10);
    await auditInsert(db, { actorId: actor.id, action: "audit.export", targetKind: "audit", result: "ok", ipHash });
    const text = new TextEncoder();
    let before: Cursor | null = null;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        // The first character tells Excel that names are in UTF-8.
        controller.enqueue(text.encode(`\ufeff${csvLine(["Time (UTC)", "Person", "Person ID", "Action", "Kind", "ID", "Result", "Address fingerprint"])}`));
      },
      async pull(controller) {
        try {
          const rows = await readEvents(db, before, EXPORT_PAGE);
          const last = rows.at(-1)?.event;
          if (last) {
            before = { time: last.happenedAt.getTime(), id: last.id };
            controller.enqueue(text.encode(rows.map(({ event, actorName }) => csvLine([event.happenedAt.toISOString(), actorName, event.actorId, event.action, event.targetKind, event.targetId, event.result, event.ipHash])).join("")));
          }
          if (rows.length < EXPORT_PAGE) controller.close();
        } catch (error) {
          // The answer has begun, so all that is left is to break the download off, visibly.
          await recordError(db, codeOf(error), "/api/audit/export");
          controller.error(new Error("export_stopped"));
        }
      },
    });
    return new Response(body, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="groundroot-audit-log.csv"' } });
  },
});
export const auditRoutes = [list, exportCsv];
