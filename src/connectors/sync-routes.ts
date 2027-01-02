// What an owner chooses about how a tool syncs: fields of the company's own.
import { and, eq, isNotNull, not, sql, type SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { AUTO, FIELD_USES, NO_FIELD, type CrmFields, type FieldUse } from "../core/api/syncing.ts";
import { changeIf } from "../core/auth/guard.ts";
import { API } from "../core/contract.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import { route, type Route } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import { takeTry } from "../core/limits.ts";
import type { Db } from "../db/index.ts";
import { companies, deals, sources } from "../db/schema.ts";
import { isDeleting, type startSync } from "../sync/index.ts";
import type { OpenConnector } from "./index.ts";
import { ask, audit, byOwner, type Ctx } from "./owner.ts";
import { routeOf } from "./settings.ts";
import { findSource } from "./switch.ts";
import { FIELD_OBJECTS, isPickingCrm, PURPOSES, readSyncRules, type FieldObject, type OfferedField, type PickedField, type PickingCrm, type SyncRules } from "./sync-rules.ts";
import type { SourceRow, ToolKind } from "./types.ts";

defineErrors({
  field_gone: { status: 409, what: "One of those fields isn't in the list any more, or your key may not read it.", next: "Close this and open it again. Then pick from the list as it is now." },
  field_is_private: { status: 400, what: "Some of these fields look like they hold something private or secret.", next: "Tick the box under the list if you want them here all the same, or untick the fields." },
  sync_choice_not_started: { status: 503, what: "Your choice is saved, but the update couldn't be started.", next: "Press Sync now. Otherwise it starts by itself tonight." },
});

type Helpers = { openConnector: OpenConnector; startSync: typeof startSync };
type Known = SourceRow & { kind: ToolKind };

const USES: Record<FieldUse, FieldObject> = { region: "companies", contractStart: "companies", renewal: "companies", lostReason: "deals", wonReason: "deals" };
const fitsTypes = (use: FieldUse): readonly PickedField["type"][] => (PURPOSES[USES[use]] as Record<string, readonly PickedField["type"][]>)[use]!;
const BY_NAME = "Groundroot looks for a field with that name";
/** Where the value comes from when nobody picked a field. Left out: nowhere. */
const FOUND: Record<PickingCrm, Partial<Record<FieldUse, string>>> = {
  hubspot: { region: "The country of the company", lostReason: "HubSpot's own closed lost reason", wonReason: "HubSpot's own closed won reason" },
  salesforce: { region: "The country in the billing address" },
  attio: { region: `${BY_NAME}, or takes the country`, contractStart: BY_NAME, renewal: BY_NAME, lostReason: BY_NAME, wonReason: BY_NAME },
  pipedrive: { region: `${BY_NAME}, or takes the country`, contractStart: BY_NAME, renewal: BY_NAME, lostReason: "Pipedrive's own lost reason", wonReason: BY_NAME },
};

/** The rules haven't changed since they were read, so nobody's choice is overwritten. */
export const sameRules = (source: SourceRow): SQL => sql`(select sync_rules_json from sources where id = ${source.id}) is ${source.syncRulesJson == null ? null : JSON.stringify(source.syncRulesJson)}`;

/** Saves new rules with what belongs to them. A sync that is running sees at its end that they changed, and starts another. */
export async function saveRules(ctx: Ctx, source: SourceRow, rules: SyncRules, action: string, alongside: BatchItem<"sqlite">[], values: Partial<Pick<SourceRow, "syncHours">> = {}): Promise<void> {
  const { db } = ctx;
  await changeIf(db, { ...byOwner(ctx), connection_busy: not(isDeleting(db, source.id)), connection_changed: sameRules(source) }, [
    db.update(sources).set({ ...values, syncRulesJson: { ...rules, rev: newId() } }).where(eq(sources.id, source.id)), ...alongside, audit(ctx, action, source.id),
  ]);
}

/** What was picked and isn't any more goes at once, and not only with the next sync. */
function dropFields(db: Db, sourceId: string, before: SyncRules, after: SyncRules): BatchItem<"sqlite">[] {
  return FIELD_OBJECTS.flatMap((object) => {
    const stay = new Set(after.extra?.[object].map(({ name }) => name)), gone = (before.extra?.[object] ?? []).flatMap(({ name }) => (stay.has(name) ? [] : [`$."${name}"`]));
    const removed = gone.reduce((all, path) => sql`json_remove(${all}, ${path})`, sql`extra_json`);
    const table = object === "companies" ? companies : deals;
    return gone.length === 0 ? [] : [db.update(table).set({ extraJson: sql`nullif(${removed}, '{}')` }).where(and(eq(table.sourceId, sourceId), isNotNull(table.extraJson)))];
  });
}

async function findCrm(db: Db, id: string | undefined): Promise<Known & { kind: PickingCrm }> {
  const source = await findSource(db, id);
  if (!isPickingCrm(source.kind)) throw new AppError("not_found");
  if (routeOf(source) !== "direct" || source.status === "disconnected") throw new AppError("not_connected");
  return source as Known & { kind: PickingCrm };
}

export function buildSyncRoutes({ openConnector, startSync }: Helpers): Route[] {
  const fieldsOf = (ctx: Ctx, source: Known) => ask(async () => (await openConnector(ctx, source)).read("fields", {}));

  return [
    route({
      ...API.crmFields,
      handler: async (ctx): Promise<CrmFields> => {
        await takeTry(ctx.db, `choices:${ctx.actor.id}`, 60);
        const source = await findCrm(ctx.db, ctx.params.id), rules = readSyncRules(source.syncRulesJson);
        const all = await fieldsOf(ctx, source);
        return {
          ...all,
          uses: FIELD_USES.map((use) => {
            const saved = (rules[USES[use]] as Record<string, PickedField | null | undefined> | undefined)?.[use], auto = FOUND[source.kind][use] ?? null;
            return { use, of: USES[use], fitsTypes: [...fitsTypes(use)], auto, picked: saved ? saved.name : saved === null || auto === null ? NO_FIELD : AUTO };
          }),
          picked: { companies: rules.extra?.companies.map(({ name }) => name) ?? [], deals: rules.extra?.deals.map(({ name }) => name) ?? [] },
        };
      },
    }),

    route({
      ...API.saveCrmFields,
      handler: async (ctx) => {
        const { env, db, body } = ctx;
        await takeTry(db, `choices:${ctx.actor.id}`, 60);
        const source = await findCrm(db, ctx.params.id), before = readSyncRules(source.syncRulesJson);
        // The tool's own list decides, so a name that someone made up never gets any further.
        const all = await fieldsOf(ctx, source);
        const find = (object: FieldObject, name: string): OfferedField => { const found = all[object].find((one) => one.name === name); if (!found) throw new AppError("field_gone"); return found; };
        const chosen: OfferedField[] = [], take = (one: OfferedField): PickedField => { chosen.push(one); return { name: one.name, label: one.label, type: one.type }; };
        const uses: Record<FieldObject, Record<string, PickedField | null>> = { companies: {}, deals: {} };
        for (const use of FIELD_USES) {
          const name = body.uses[use] ?? AUTO, object = USES[use], had = (before[object] as Record<string, unknown> | undefined)?.[use];
          if (name !== AUTO && name !== NO_FIELD) {
            const one = find(object, name);
            if (!fitsTypes(use).includes(one.type)) throw new AppError("bad_input", { [use]: use === "renewal" || use === "contractStart" ? "Pick a field that holds a date." : "Pick a field that holds text or a list." });
            uses[object][use] = take(one);
          // Where nothing is found by itself, "none" and "never picked" look the same. Only after a pick, what it brought has to go.
          } else if (FOUND[source.kind][use] ? name === NO_FIELD : had !== undefined) uses[object][use] = null;
        }
        const extra = { companies: [...new Set(body.companies)].map((name) => take(find("companies", name))), deals: [...new Set(body.deals)].map((name) => take(find("deals", name))) };
        if (!body.sure && chosen.some(({ warning }) => warning !== null)) throw new AppError("field_is_private", { sure: "Tick this, or untick the fields that are named here." });
        const rules: SyncRules = { ...before, companies: uses.companies, deals: uses.deals, ...((before.extra || extra.companies.length + extra.deals.length > 0) && { extra }) };
        await saveRules(ctx, source, rules, "connection.fields", dropFields(db, source.id, before, rules));
        await startAfter(startSync, env, db, source.id);
        return { ok: true as const };
      },
    }),
  ];
}

/** If one is running, it starts another as soon as it ends. */
export async function startAfter(start: typeof startSync, env: Env, db: Db, sourceId: string): Promise<void> {
  try {
    await start(env, db, sourceId);
  } catch (error) {
    throw error instanceof AppError && error.code !== "sync_not_started" ? error : new AppError("sync_choice_not_started");
  }
}
