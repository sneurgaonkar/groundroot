// Lists the modules, decides who sees which, and serves every module's page
// through one address. No module is named here: see docs/write-a-module.md.
import { eq, exists, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { syncs } from "../connectors/tools.ts";
import type { Db } from "../db/index.ts";
import { calls, campaigns, companies, dailyMetrics, deals, facts, leads, meetings, moduleSettings, sources, workspace } from "../db/schema.ts";
import { modules } from "../modules/index.gen.ts";
import { auditInsert } from "./audit.ts";
import { API, type modulePage, type moduleView } from "./contract.ts";
import { AppError, defineErrors } from "./errors.ts";
import { route, type Role, type Route } from "./http.ts";
import { MENU_GROUPS, type DataKind, type LoadedModule, type ModuleManifest } from "./module.ts";

type View = z.output<typeof moduleView>;

const LATE_AFTER_MS = 26 * 60 * 60_000;

/** Tables filled by a source, and tables people fill in here. */
const SYNCED = { companies, leads, deals, daily_metrics: dailyMetrics, calls, meetings } satisfies Partial<Record<DataKind, unknown>>;
const TABLES = { ...SYNCED, campaigns, facts } satisfies Record<DataKind, unknown>;

defineErrors({
  module_off: { status: 404, what: "This part of Groundroot is switched off.", next: "An owner can turn it on in Settings, under Modules." },
  module_output: { status: 500, what: "This page put together something we couldn't check, so we didn't show it.", next: "Try again. If it keeps happening, give the reference code to the person who runs Groundroot for you." },
});

const groupOf = ({ menu }: ModuleManifest) => menu?.group ?? "main";

/** An owner gets every module, to switch them. Everyone else gets only those they can open. */
export async function listModules(db: Db, role: Role, list: readonly LoadedModule[] = modules): Promise<View[]> {
  const settings = await db.select({ name: moduleSettings.id, enabled: moduleSettings.enabled }).from(moduleSettings);
  const chosen = new Map(settings.map((row) => [row.name, row.enabled]));
  const ready = await kindsWithRows(db, list);
  return [...list]
    .sort((a, b) => MENU_GROUPS.indexOf(groupOf(a.manifest)) - MENU_GROUPS.indexOf(groupOf(b.manifest)) || a.manifest.order - b.manifest.order || a.manifest.title.localeCompare(b.manifest.title))
    .map(({ manifest }) => {
      const { order: _order, enabledByDefault, menu, showsWith = [], ...shown } = manifest;
      const dataReady = shown.needs.every((kind) => ready.has(kind));
      // A new install shows release 1, plus later modules once their data is there.
      const early = shown.release === 1 || (shown.needs.length > 0 && dataReady) || (dataReady && showsWith.some((kind) => ready.has(kind)));
      return { ...shown, menu: { group: groupOf(manifest), note: menu?.note ?? null }, dataReady, enabled: chosen.get(shown.name) ?? (enabledByDefault && early) };
    })
    .filter((view) => role === "owner" || (view.enabled && view.roles.includes(role)));
}

async function kindsWithRows(db: Db, list: readonly LoadedModule[]): Promise<Set<DataKind>> {
  const kinds = [...new Set(list.flatMap(({ manifest }) => [...manifest.needs, ...(manifest.showsWith ?? [])]))];
  if (kinds.length === 0) return new Set();
  const row = await db.get<Record<string, number>>(sql`select ${sql.join(kinds.map((kind) => sql`exists(select 1 from ${TABLES[kind]}) as ${sql.identifier(kind)}`), sql`, `)}`);
  return new Set(kinds.filter((kind) => row[kind] === 1));
}

/** How old the page's data is: the oldest good sync among the sources that fill its tables. */
export async function freshness(db: Db, needs: readonly DataKind[], now: Date): Promise<{ asOf: string | null; late: boolean }> {
  const tables = needs.flatMap((kind) => (kind in SYNCED ? [SYNCED[kind as keyof typeof SYNCED]] : []));
  if (needs.length > 0 && tables.length === 0) return { asOf: null, late: false };
  const found = await db
    .select({ kind: sources.kind, route: sources.route, status: sources.status, lastOkAt: sources.lastOkAt, createdAt: sources.createdAt })
    .from(sources)
    .where(or(...tables.map((table) => exists(db.select({ one: sql`1` }).from(table).where(eq(table.sourceId, sources.id))))));
  // Slack brings no data, nor does a connection that was never finished.
  const feeding = found.filter((source) => source.route === "sample" || (syncs(source.kind) && !(source.status === "disconnected" && source.lastOkAt === null)));
  // A tool that was replaced keeps its history but shouldn't mark the page late forever.
  const live = feeding.filter((source) => source.status !== "disconnected");
  const used = live.length > 0 ? live : feeding;
  const times = used.map((source) => source.lastOkAt?.getTime() ?? null);
  return {
    asOf: times.length === 0 || times.includes(null) ? null : new Date(Math.min(...(times as number[]))).toISOString(),
    // An upload doesn't go stale by itself. A new source gets a day to finish its first load.
    late: used.some((source) => source.route !== "sample" && source.route !== "csv" && now.getTime() - (source.lastOkAt ?? source.createdAt).getTime() > LATE_AFTER_MS),
  };
}

const find = (list: readonly LoadedModule[], name: string | undefined): LoadedModule => {
  const found = list.find((module) => module.manifest.name === name);
  if (!found) throw new AppError("not_found");
  return found;
};

export function buildModuleRoutes(list: readonly LoadedModule[]): Route[] {
  return [
    route({
      ...API.module,
      handler: async ({ db, env, actor, params, query }): Promise<z.output<typeof modulePage>> => {
        const { manifest, job, output } = find(list, params.name);
        if (!manifest.roles.includes(actor.role)) throw new AppError("no_access");
        const view = (await listModules(db, "owner", list)).find((module) => module.name === manifest.name);
        const [settings] = await db.select().from(workspace).limit(1);
        if (!view || !settings) throw new AppError("not_found");
        if (!view.enabled) throw new AppError("module_off");
        const [sample] = await db.select({ id: sources.id }).from(sources).where(eq(sources.route, "sample")).limit(1);
        const page = { module: view, sample: sample !== undefined };
        if (!view.dataReady) return { ...page, state: "needs_data", asOf: null, body: null };

        const now = new Date();
        const { asOf, late } = job.synced === false ? { asOf: null, late: false } : await freshness(db, manifest.needs, now);
        const body = output.safeParse(await job.read({ db, env, now, workspace: settings, role: actor.role, query }));
        if (!body.success) throw new AppError("module_output");
        return { ...page, state: late ? "late" : "ready", asOf, body: body.data };
      },
    }),
    route({
      ...API.switchModule,
      handler: async ({ db, actor, params, body: { enabled }, ipHash }): Promise<View> => {
        const { name } = find(list, params.name).manifest;
        const current = (await listModules(db, "owner", list)).find((module) => module.name === name)!;
        // Asking twice changes nothing and leaves one line in the activity log.
        if (current.enabled === enabled) return current;
        await db.batch([
          db.insert(moduleSettings).values({ id: name, enabled }).onConflictDoUpdate({ target: moduleSettings.id, set: { enabled, updatedAt: new Date() } }),
          auditInsert(db, { actorId: actor.id, action: "module.switch", targetKind: "module", targetId: name, result: "ok", ipHash }),
        ]);
        return { ...current, enabled };
      },
    }),
  ];
}

export const moduleRoutes: Route[] = buildModuleRoutes(modules);
