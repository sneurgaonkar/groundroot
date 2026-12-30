import { inArray, sql } from "drizzle-orm";
import { accessFor, openSettings, platformView, routeOf, TOOLS, type SourceRow, type ToolKind } from "../../connectors/index.ts";
import { isDeleting, lastSyncErrors, latestSyncs } from "../../sync/index.ts";
import { AppError } from "../../core/errors.ts";
import { defineJob, type ReadContext } from "../../core/module.ts";
import { sources } from "../../db/schema.ts";
import { isLate } from "../../ops/alerts.ts";
import type { Body, Connection, ToolShown } from "./output.ts";
import { fileWay, keyWay, platformWay } from "./ways.ts";

const STILL_OPEN = { what: "Groundroot reads nothing here any more, but the access on the other side may still be open.", next: "Press Disconnect again. You can also remove it in the tool itself, in its list of connected apps." };

export const job = defineJob<Body>({
  schedule: null,
  async read(ctx) {
    const { db } = ctx;
    const kinds = Object.keys(TOOLS) as ToolKind[];
    const [platform, rows] = await Promise.all([platformView(ctx), db.select().from(sources).where(inArray(sources.kind, kinds)).limit(50)]);
    const own = rows.filter((row) => row.route !== "sample");
    const ids = own.map((row) => row.id);
    const [runs, codes, deleting] = await Promise.all([
      latestSyncs(db, ids),
      lastSyncErrors(db, ids),
      Promise.all(ids.map((id) => db.get<{ yes: number }>(sql`select ${isDeleting(db, id)} as yes`))),
    ]);
    const tools = await Promise.all(kinds.map(async (kind): Promise<ToolShown> => {
      const { title, description, brings, routes, choice, uploads } = TOOLS[kind];
      const at = own.findIndex((row) => row.kind === kind);
      const source = own[at];
      return {
        kind, title, description, brings, choice,
        routes: routes.map((route) => ({
          ...(route === "platform" ? platformWay(title, platform.name) : route === "direct" ? keyWay(kind, title) : fileWay),
          access: accessFor(kind, route),
        })),
        uploads: uploads.map(({ object, title, columns }) => ({ object, title, columns: columns.map(({ name, label, help, required, perFile }) => ({ name, label, help, required, ...(perFile && { perFile: [...perFile] }) })) })),
        connection: source ? await show(ctx, kind, source, deleting[at]!.yes === 1, runs.get(source.id) ?? null, codes.get(source.id)) : null,
      };
    }));
    return { platform, tools };
  },
});

async function show({ env, now }: ReadContext, kind: ToolKind, source: SourceRow, deleting: boolean, run: Connection["sync"], code: string | undefined): Promise<Connection | null> {
  const route = routeOf(source) as Connection["route"];
  let settings: Awaited<ReturnType<typeof openSettings>> = {};
  let unreadable: AppError | null = null;
  try {
    settings = await openSettings(env, source);
  } catch (error) {
    // One tool whose key can't be opened must not hide the others, or the button that disconnects it.
    if (!(error instanceof AppError)) throw error;
    unreadable = error;
  }
  const { pending } = settings;
  const off = source.status === "disconnected";
  const state = pending?.signedIn ? "needs_choice"
    : off && pending ? (pending.route === "csv" ? "needs_file" : "needs_sign_in")
    : off ? "disconnected"
    : unreadable ? "needs_attention" : source.status;
  const problem = state === "needs_attention" ? words(unreadable ?? new AppError(code ?? "internal"))
    : state === "disconnected" && settings.tenant && !deleting ? STILL_OPEN : null;
  // Someone started once and gave up before anything came in: the same as never connected.
  if (state === "disconnected" && !problem && !deleting && !run && source.lastOkAt === null) return null;
  return {
    id: source.id, kind, route, label: source.label, state, problem,
    choice: settings.choice?.label ?? null, brandWords: settings.brandWords ?? null,
    lastOkAt: source.lastOkAt?.toISOString() ?? null, late: TOOLS[kind].objects.length > 0 && isLate(source, now), access: accessFor(kind, route),
    // A removal shows as a run of a disconnected tool. A sync that is still winding down there doesn't show.
    sync: deleting ? { id: "delete", status: "running", started: source.updatedAt.toISOString(), finished: null, rowsIn: 0, rowsSkipped: 0, missing: null, progress: [] }
      : off && run?.status === "running" ? null : run,
  };
}
const words = ({ what, next }: AppError) => ({ what, next });
