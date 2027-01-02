import { inArray, sql } from "drizzle-orm";
import { ACTIVITY_WORDS, accessFor, keyEmail, openSettings, routeOf, sharesKeyWith, textFlag, TOOLS, type SourceRow, type TextKind, type ToolKind } from "../../connectors/index.ts";
import { isLate, newestDays, reloads, standardReload, type NewestDays } from "../../connectors/late.ts";
import { FIELD_OBJECTS, isPickingCrm, pickedFields, syncRules } from "../../connectors/sync-rules.ts";
import { readsSheet, syncs } from "../../connectors/tools.ts";
import type { SyncHours } from "../../core/api/syncing.ts";
import { leftOutShown } from "../../metrics/left-out.ts";
import { nextSync } from "../../sync/often.ts";
import { isDeleting, lastSyncErrors, latestSyncs } from "../../sync/index.ts";
import { isChat } from "../../core/chat.ts";
import { AppError } from "../../core/errors.ts";
import { defineJob, type ReadContext } from "../../core/module.ts";
import { sources } from "../../db/schema.ts";
import type { Body, Connection, ToolShown } from "./output.ts";
import { fileWay, keyWay, missingHelp } from "./ways.ts";

export const job = defineJob<Body>({
  schedule: null,
  async read(ctx) {
    const { db } = ctx;
    const all = Object.keys(TOOLS) as ToolKind[];
    const rows = await db.select().from(sources).where(inArray(sources.kind, all)).limit(50);
    const own = rows.filter((row) => row.route !== "sample");
    // Uploaded calls can't be connected here, only deleted.
    const kinds = all.filter((kind) => TOOLS[kind].routes.length > 0 || own.some((row) => row.kind === kind));
    const ids = own.map((row) => row.id);
    const [runs, codes, deleting, days] = await Promise.all([
      latestSyncs(db, ids),
      lastSyncErrors(db, ids),
      Promise.all(ids.map((id) => db.get<{ yes: number }>(sql`select ${isDeleting(db, id)} as yes`))),
      newestDays(db),
    ]);
    const tools = await Promise.all(kinds.map(async (kind): Promise<ToolShown> => {
      const { title, description, brings, routes, choice, uploads } = TOOLS[kind];
      const at = own.findIndex((row) => row.kind === kind);
      const source = own[at];
      const partner = sharesKeyWith(kind).find((other) => own.some((row) => row.kind === other && row.route === "direct" && row.status === "connected"));
      const sharedBy = partner ? TOOLS[partner].title : null;
      return {
        kind, title, description, brings, choice,
        routes: routes.map((route) => ({
          ...(route === "direct" ? keyWay(kind, title, sharedBy) : fileWay(kind)),
          access: accessFor(kind, route),
        })),
        uploads: uploads.map(({ object, title, columns }) => ({ object, title, columns: columns.map(({ name, label, help, required, perFile }) => ({ name, label, help, required, ...(perFile && { perFile: [...perFile] }) })) })),
        connection: source ? await show(ctx, kind, source, deleting[at]!.yes === 1, runs.get(source.id) ?? null, codes.get(source.id), days) : null,
      };
    }));
    return { tools };
  },
});

async function show({ db, env, now, role, workspace }: ReadContext, kind: ToolKind, source: SourceRow, deleting: boolean, run: Connection["sync"], code: string | undefined, days: NewestDays): Promise<Connection | null> {
  const saved = routeOf(source);
  const retired = saved === "retired";
  // The page offers the best way there is now, and says why the old one ended.
  const route = retired ? TOOLS[kind].routes[0]! : saved as Connection["route"];
  let settings: Awaited<ReturnType<typeof openSettings>> = {};
  let unreadable: AppError | null = null;
  try {
    settings = await openSettings(env, source);
  } catch (error) {
    // One tool whose key can't be opened must not hide the others, or the button that disconnects it.
    if (!(error instanceof AppError)) throw error;
    unreadable = error;
  }
  const { pending, waiting } = settings;
  const off = source.status === "disconnected";
  const state = waiting && !deleting ? "needs_choice"
    : off ? (pending ? "needs_file" : "disconnected")
    : unreadable || retired ? "needs_attention" : source.status;
  // A chat has no syncs that could have saved a reason. Its notes stop when the address does.
  const why = retired ? "connection_retired" : isChat(kind) ? `${kind}_address_gone` : code ?? "internal";
  const problem = state === "needs_attention" ? words(unreadable ?? new AppError(why)) : null;
  // Someone started once and gave up before anything came in: the same as never connected.
  if (state === "disconnected" && !deleting && !run && source.lastOkAt === null) return null;
  return {
    id: source.id, kind, route, label: source.label, state, problem,
    choice: TOOLS[kind].choice ? settings.choice?.label ?? null : null, email: role === "owner" ? keyEmail(kind, settings) : null, brandWords: settings.brandWords ?? null,
    channels: role === "owner" && kind === "slack_channels" && (state === "connected" || state === "needs_attention") ? Object.entries(settings.channels ?? {}).map(([id, { label, notice }]) => ({ id, label, notice })) : null,
    sheet: role === "owner" && !off && readsSheet({ kind, route: saved }) && settings.sheet ? { name: settings.sheet.name, tab: settings.sheet.tab } : null,
    lastOkAt: source.lastOkAt?.toISOString() ?? null, late: isLate(source, now, days), access: accessFor(kind, route),
    // A removal shows as a run of a disconnected tool. A sync that is still winding down there doesn't show.
    missing: route === "direct" && !off ? missingHelp(kind, source.missingRights ?? []) : null,
    often: route === "direct" && !off && syncs(kind) ? { hours: source.syncHours as SyncHours, next: nextSync(kind, source.syncHours, run && Date.parse(run.started), workspace.timeZone, now)?.toISOString() ?? null } : null,
    leftOut: route === "direct" && !off && isPickingCrm(kind) ? await leftOutShown(db, source) : [],
    fields: route === "direct" && !off && isPickingCrm(kind) ? fieldsShown(source) : null,
    activity: route === "direct" && (state === "connected" || state === "needs_attention") ? TOOLS[kind].activity?.map((one) => ({ kind: one, label: ACTIVITY_WORDS[one], chosen: source.activityKinds?.includes(one) ?? false, text: isTextKind(kind, one) ? source.activityKinds?.includes(textFlag(one)) ?? false : null })) ?? null : null,
    sync: deleting ? { id: "delete", status: "running", started: source.updatedAt.toISOString(), finished: null, rowsIn: 0, rowsSkipped: 0, missing: null, progress: [] }
      : off && run?.status === "running" ? null : run,
    newestDay: days.get(source.id) ?? null, reloadDays: reloads(source) && !off ? source.reloadDays ?? standardReload(source.kind) : null,
  };
}
/** The names that people see. Rules that can't be read stop the sync, which says so. */
function fieldsShown({ syncRulesJson, missingRights }: SourceRow): NonNullable<Connection["fields"]> {
  const rules = syncRules.safeParse(syncRulesJson ?? {});
  return { names: rules.success ? [...new Set(FIELD_OBJECTS.flatMap((object) => pickedFields(object, rules.data).map(({ label }) => label)))] : [], gone: missingRights?.some((one) => one.startsWith("picked_")) ?? false };
}
const isTextKind = (kind: ToolKind, one: string): one is TextKind => TOOLS[kind].texts?.some((text) => text === one) ?? false;
const words = ({ what, next }: AppError) => ({ what, next });
