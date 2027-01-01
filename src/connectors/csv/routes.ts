import { auditInsert } from "../../core/audit.ts";
import { API } from "../../core/contract.ts";
import { AppError } from "../../core/errors.ts";
import { route, type Route } from "../../core/http.ts";
import { newId } from "../../core/ids.ts";
import { takeTry } from "../../core/limits.ts";
import { getWorkspace } from "../../core/settings.ts";
import { codeOf, recordError } from "../../ops/errors.ts";
import { startSync } from "../../sync/index.ts";
import { openConnector } from "../index.ts";
import { openSettings } from "../settings.ts";
import { findSource, switchRoute } from "../switch.ts";
import { readsSheet, TOOLS, type Upload } from "../tools.ts";
import type { ObjectName, ToolKind } from "../types.ts";
import { importUpload } from "./import.ts";
import { clear, clearWaiting, discard, find, SHEET_COPY } from "./store.ts";
import { guessMatch } from "./table.ts";
import { takeUpload } from "./upload.ts";

function uploadFor(kind: ToolKind, object: ObjectName): Upload {
  const upload = TOOLS[kind].uploads.find((one) => one.object === object);
  // A calendar file has no columns to match, and a way in of its own.
  // A warehouse has columns to match, and takes no file.
  if (!upload || upload.columns.length === 0 || !TOOLS[kind].routes.includes("csv")) throw new AppError("upload_wrong_kind");
  return upload;
}

const uploadFile = route({
  ...API.uploadFile,
  handler: async ({ env, db, request, actor, params, query, ipHash }) => {
    await takeTry(db, `upload:${actor.id}`, 20);
    const source = await findSource(db, params.id);
    const upload = uploadFor(source.kind, query.object);
    const settings = await openSettings(env, source);
    const fileId = newId();
    try {
      const { columns, rows, examples } = await takeUpload(env, source.id, fileId, upload, request.body);
      await auditInsert(db, { actorId: actor.id, action: "upload.file", targetKind: "source", targetId: source.id, result: "ok", ipHash });
      // Only the newest upload waits. The imported one stays, because a sync may be reading it.
      await clear(env, source.id, [fileId, settings.file?.id, SHEET_COPY]);
      // What was said for the whole file last time wins over a heading that only looks right. The owner sees both before importing.
      const fixed = settings.fixed?.[query.object] ?? {};
      const match = guessMatch({ ...upload, columns: upload.columns.filter(({ name }) => !Object.hasOwn(fixed, name)) }, columns, settings.matches?.[query.object]);
      return { fileId, rows, columns, examples, match, fixed };
    } catch (error) {
      // If this fails too, the next upload clears it.
      await discard(env, source.id, fileId).catch((left: unknown) => recordError(db, codeOf(left) === "internal" ? "upload_not_cleared" : codeOf(left), API.uploadFile.path));
      throw error;
    }
  },
});

/** Tests pass their own `start`, so that no real sync outlives them. */
export const importRoute = (start: typeof startSync) => route({
  ...API.importFile,
  handler: async ({ env, db, actor, params, body: { fileId, object, match: wanted, fixed: typed }, ipHash }) => {
    await takeTry(db, `import:${actor.id}`, 30);
    const source = await findSource(db, params.id);
    const upload = uploadFor(source.kind, object);
    const repeated = !(await find(env, source.id, fileId, "waiting"));
    const { match, fixed } = await importUpload(env, source, { fileId, object: upload.object, upload, match: wanted, fixed: typed, workspace: await getWorkspace(db), now: new Date() });
    const settings = await openSettings(env, source);
    await switchRoute({ env, db }, source, { route: "csv", settings: { ...settings, matches: { ...settings.matches, [object]: match }, fixed: { ...settings.fixed, [object]: fixed }, file: { id: fileId, object } } }, {
      openConnector,
      alongside: [auditInsert(db, { actorId: actor.id, action: "upload.import", targetKind: "source", targetId: source.id, result: "ok", ipHash })],
    });
    const started = await start(env, db, source.id);
    // On a repeat, the sync that is running is the one this file started.
    if (!started && !repeated) throw new AppError("upload_sync_running");
    if (started) {
      // From here on nothing reads the older files, and nobody needs the columns that weren't matched.
      await clear(env, source.id, [fileId]);
      await clearWaiting(env, source.id, fileId);
    }
    return { next: "syncing", id: source.id };
  },
});

const rejectedRows = route({
  ...API.rejectedRows,
  handler: async ({ env, db, params }) => {
    const source = await findSource(db, params.id);
    const id = readsSheet(source) ? SHEET_COPY : (await openSettings(env, source)).file?.id;
    return (id && (await find(env, source.id, id, "rejected"))) || { rows: [], more: 0 };
  },
});

export const uploadRoutes: Route[] = [uploadFile, importRoute(startSync), rejectedRows];
