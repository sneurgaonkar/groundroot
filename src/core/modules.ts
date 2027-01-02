// Lists the modules, decides who sees which, and serves every module's page
// through one address. No module is named here: see docs/write-a-module.md.
import { eq, exists, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { isLate, newestDays } from "../connectors/late.ts";
import { syncs } from "../connectors/tools.ts";
import type { Db } from "../db/index.ts";
import { calls, campaigns, companies, dailyMetrics, deals, facts, leads, meetings, moduleSettings, revenueMonths, signups, searchRows, sources, workspace } from "../db/schema.ts";
import { manifests } from "../modules/manifests.gen.ts";
import { auditInsert } from "./audit.ts";
import { API, type modulePage, type moduleView } from "./contract.ts";
import { AppError, defineErrors } from "./errors.ts";
import { route, type Role, type Route, type SignedIn } from "./http.ts";
import { DATA_KINDS, MENU_GROUPS, type DataKind, type LoadedModule, type ModuleManifest, type OnlyIf, type SubPage } from "./module.ts";
import { pagesFor, type Page } from "./page-list.ts";
import { reaches } from "./reaches.ts";

type View = z.output<typeof moduleView>;
type Listed = Pick<LoadedModule, "manifest">;

/** Tables filled by a source, and tables people fill in here. */
const SYNCED = { companies, leads, deals, daily_metrics: dailyMetrics, search_rows: searchRows, calls, meetings, signups, revenue_months: revenueMonths } satisfies Partial<Record<DataKind, unknown>>;
const TABLES = { ...SYNCED, campaigns, facts } satisfies Record<DataKind, unknown>;

defineErrors({
  module_off: { status: 404, what: "This part of Groundroot is switched off.", next: "An owner can turn it on in Settings, under Modules." },
  module_output: { status: 500, what: "We don't show this page right now, because something on it didn't pass our own check.", next: "Try again. If it keeps happening, give the reference code to the person who runs Groundroot for you." },
});

/** The switches in Settings that a page can hang on. */
const SWITCHES = { sells_by_usage: workspace.sellsByUsage } satisfies Record<OnlyIf, unknown>;
async function switchedOn(db: Db, list: readonly Listed[]): Promise<Set<OnlyIf>> {
  if (!list.some(({ manifest }) => manifest.pages?.some((page) => page.only_if))) return new Set();
  const [row] = await db.select(SWITCHES).from(workspace).limit(1);
  return new Set((Object.keys(SWITCHES) as OnlyIf[]).filter((name) => row?.[name]));
}

const kindsOf = ({ needs, showsWith = [], pages = [] }: ModuleManifest): DataKind[] => [...needs, ...showsWith, ...pages.flatMap((page) => page.needs ?? [])];
/** Is a module's own page there for this role at all? Whether it is switched on doesn't matter here. */
export const isFor = (role: Role, name: string, list: readonly Listed[] = manifests): boolean => list.some(({ manifest }) => manifest.name === name && manifest.roles.includes(role));
const groupOf = ({ menu }: ModuleManifest) => menu?.group ?? "main";

/** An owner gets every module, to switch them. Everyone else gets only the modules and pages they can open. */
export async function listModules(db: Db, role: Role, list: readonly Listed[] = manifests): Promise<View[]> {
  const [settings, ready, on] = await Promise.all([db.select({ name: moduleSettings.id, enabled: moduleSettings.enabled }).from(moduleSettings), kindsWithRows(db, list), switchedOn(db, list)]);
  const chosen = new Map(settings.map((row) => [row.name, row.enabled]));
  return [...list]
    .sort((a, b) => MENU_GROUPS.indexOf(groupOf(a.manifest)) - MENU_GROUPS.indexOf(groupOf(b.manifest)) || a.manifest.order - b.manifest.order || a.manifest.title.localeCompare(b.manifest.title))
    .map(({ manifest }) => {
      const { order: _order, enabledByDefault, menu, showsWith = [], switchedWith, pages = [], reads = [], actions = [], ...shown } = manifest;
      const has = (needs: DataKind[]) => needs.every((kind) => ready.has(kind));
      const dataReady = has(shown.needs);
      // A new install shows release 1, plus later modules once their data is there.
      const early = shown.release === 1 || (shown.needs.length > 0 && dataReady) || (dataReady && showsWith.some((kind) => ready.has(kind)));
      const open = pages.filter((page) => reaches(role, page) && (!page.only_if || on.has(page.only_if)));
      return {
        ...shown, reads, actions: actions.filter((one) => reaches(role, one) && (!one.page || open.some((page) => page.name === one.page))).map(({ min_role: _min, ...one }) => one),
        pages: open.map(({ needs = shown.needs, reads = [], min_role: _min, only_if: _if, ...page }: SubPage) => ({ ...page, needs, reads, dataReady: has(needs) })),
        menu: { group: groupOf(manifest), note: menu?.note ?? null }, dataReady, enabled: chosen.get(shown.name) ?? (switchedWith ? chosen.get(switchedWith) : undefined) ?? (enabledByDefault && early),
      };
    })
    .filter((view) => role === "owner" || (view.enabled && view.roles.includes(role)));
}

/** The pages that a role can open right now. */
export const openPages = async (db: Db, role: Role, list: readonly Listed[] = manifests): Promise<Page[]> => pagesFor(role, await listModules(db, role, list));

async function kindsWithRows(db: Db, list: readonly Listed[]): Promise<Set<DataKind>> {
  const kinds = [...new Set(list.flatMap(({ manifest }) => kindsOf(manifest)))];
  if (kinds.length === 0) return new Set();
  const row = await db.get<Record<string, number>>(sql`select ${sql.join(kinds.map((kind) => sql`exists(select 1 from ${TABLES[kind]}) as ${sql.identifier(kind)}`), sql`, `)}`);
  return new Set(kinds.filter((kind) => row[kind] === 1));
}

/** How old the page's data is: the oldest good sync among the sources that fill its tables. */
export async function freshness(db: Db, needs: readonly DataKind[], now: Date): Promise<{ asOf: string | null; late: boolean }> {
  const tables = needs.flatMap((kind) => (kind in SYNCED ? [SYNCED[kind as keyof typeof SYNCED]] : []));
  if (needs.length > 0 && tables.length === 0) return { asOf: null, late: false };
  const [found, days] = await Promise.all([db
    .select({ id: sources.id, kind: sources.kind, route: sources.route, status: sources.status, lastOkAt: sources.lastOkAt, createdAt: sources.createdAt, syncHours: sources.syncHours })
    .from(sources)
    .where(or(...tables.map((table) => exists(db.select({ one: sql`1` }).from(table).where(eq(table.sourceId, sources.id)))))), newestDays(db)]);
  // A chat for notes brings no data, nor does a connection that was never finished.
  const feeding = found.filter((source) => source.route === "sample" || (syncs(source.kind) && !(source.status === "disconnected" && source.lastOkAt === null)));
  // A tool that was replaced keeps its history but shouldn't mark the page late forever.
  const live = feeding.filter((source) => source.status !== "disconnected");
  const used = live.length > 0 ? live : feeding;
  const times = used.map((source) => source.lastOkAt?.getTime() ?? null);
  return {
    asOf: times.length === 0 || times.includes(null) ? null : new Date(Math.min(...(times as number[]))).toISOString(),
    late: used.some((source) => isLate(source, now, days)),
  };
}

const find = (list: readonly LoadedModule[], name: string | undefined): LoadedModule => {
  const found = list.find((module) => module.manifest.name === name);
  if (!found) throw new AppError("not_found");
  return found;
};

/** An owner's view, without the pages that this role mustn't hear of. A module that is off is only in the owner's list. */
function viewOf({ name, pages = [] }: ModuleManifest, role: Role, views: View[]): View | undefined {
  const view = views.find((module) => module.name === name);
  return view && { ...view, pages: view.pages.filter((page) => pages.some((one) => one.name === page.name && reaches(role, one))) };
}

export type PageAsk = Pick<SignedIn, "db" | "env"> & { role: Role; personId: string; now: Date; query: Readonly<Record<string, string>> };

/** The module's own page, or one of its others. Screens and the person's own assistant both read through here, so what someone can't open is closed in both. */
export async function readPage(list: readonly LoadedModule[], name: string | undefined, sub: string | undefined, { db, env, role, personId, now, query }: PageAsk): Promise<z.output<typeof modulePage>> {
  const { manifest, job, output } = find(list, name);
  // The same answer as for a page that doesn't exist. "You may not" would say that it does.
  if (!manifest.roles.includes(role) || (sub !== undefined && !manifest.pages?.some((page) => page.name === sub && reaches(role, page)))) throw new AppError("not_found");
  const [views, [settings], [sample]] = await Promise.all([
    listModules(db, "owner", list), db.select().from(workspace).limit(1), db.select({ id: sources.id }).from(sources).where(eq(sources.route, "sample")).limit(1),
  ]);
  const view = viewOf(manifest, role, views);
  if (!view || !settings) throw new AppError("not_found");
  if (!view.enabled) throw new AppError("module_off");
  const found = sub === undefined ? undefined : view.pages.find((page) => page.name === sub);
  // Its switch in Settings is off, so nobody has this page.
  if (sub !== undefined && !found) throw new AppError("not_found");
  const page = { module: view, ...(found && { page: found }), sample: sample !== undefined };
  const { needs, reads, dataReady } = found ?? view;
  if (!dataReady) return { ...page, state: "needs_data", asOf: null, body: null };

  const [{ asOf, late }, read] = await Promise.all([
    job.synced === false ? { asOf: null, late: false } : freshness(db, DATA_KINDS.filter((kind) => needs.includes(kind) || reads.includes(kind)), now),
    job.read({ db, env, now, workspace: settings, role, query, personId, ...(found && { page: found.name }) }),
  ]);
  const body = output.safeParse(read);
  if (!body.success) throw new AppError("module_output");
  return { ...page, state: late ? "late" : "ready", asOf, body: body.data };
}

export function buildModuleRoutes(list: readonly LoadedModule[]): Route[] {
  const open = ({ db, env, actor, params, query }: SignedIn<undefined, Record<string, string>>) =>
    readPage(list, params.name, params.page, { db, env, role: actor.role, personId: actor.id, now: new Date(), query });
  return [
    route({ ...API.module, handler: open }),
    route({ ...API.subPage, handler: open }),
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
