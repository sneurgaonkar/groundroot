// Automations are made, switched and tried here. What one does is in run.ts.
import { eq, sql } from "drizzle-orm";
import { mayEdit, personOf } from "../brain/person.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import { originOf } from "../core/auth/session.ts";
import { BY_ADDRESS } from "../core/api/automations.ts";
import { API } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { route, type Route, type SignedIn } from "../core/http.ts";
import { newId } from "../core/ids.ts";
import { takeTry } from "../core/limits.ts";
import { getWorkspace } from "../core/settings.ts";
import type { Db } from "../db/index.ts";
import { automations } from "../db/schema.ts";
import { eventsOf } from "./events.ts";
import { checkPlace, readPlaces } from "./places.ts";
import { sentence, wouldDo } from "./words.ts";

const MOST = 50;
const TRY_DAYS = 30;
const EXAMPLES = 5;
const audit = ({ db, actor, ipHash }: SignedIn<unknown, unknown>, action: string, id: string) => auditInsert(db, { actorId: actor.id, action, targetKind: "automation", targetId: id, result: "ok", ipHash });
async function mustExist(db: Db, id: string): Promise<void> {
  const [row] = await db.select({ id: automations.id }).from(automations).where(eq(automations.id, id)).limit(1);
  if (!row) throw new AppError("not_found");
}

export const automationsRoutes: Route[] = [
  route({
    ...API.addAutomation,
    handler: async (ctx) => {
      const { db, body } = ctx;
      // Only what counts for this trigger and this action is saved.
      const rule = { ...body, amount: body.when.startsWith("deal_") ? body.amount : null, names: body.names && body.then === "slack_note" && body.when.startsWith("deal_"), to: body.then === "slack_note" ? await checkPlace(ctx, body.to) : BY_ADDRESS };
      const id = newId();
      const target = rule.to.to === "chat" ? null : rule.to;
      const name = sentence(rule, (await getWorkspace(db)).currency);
      await changeIf(db, {
        no_access: mayEdit(db, personOf(ctx)),
        automation_exists: sql`not exists (select 1 from automations where name = ${name} and target_json is ${target && JSON.stringify(target)})`,
        automation_too_many: sql`(select count(*) from automations) < ${MOST}`,
      }, [
        db.insert(automations).values({ id, name, triggerKind: rule.when, triggerJson: { amount: rule.amount }, actionKind: rule.then, actionJson: { names: rule.names, ...(rule.then === "slack_note" && { origin: originOf(ctx.request) }) }, targetJson: target, enabled: false, createdBy: ctx.actor.id }),
        audit(ctx, "automation.add", id),
      ]);
      return { id };
    },
  }),

  route({
    ...API.automationPlaces,
    handler: async (ctx) => {
      await takeTry(ctx.db, `automation-places:${ctx.actor.id}`, 60);
      return readPlaces(ctx);
    },
  }),

  route({
    ...API.tryAutomation,
    handler: async ({ db, actor, body, request }) => {
      await takeTry(db, `automation-try:${actor.id}`, 60);
      const now = new Date();
      const events = await eventsOf({ db, now, workspace: await getWorkspace(db) }, body, { since: new Date(now.getTime() - TRY_DAYS * 24 * 60 * 60_000), sample: true });
      return { total: events.length, examples: events.slice(0, EXAMPLES).map((event) => ({ at: event.at.toISOString(), text: wouldDo(body.then, event, body.names, originOf(request)) })) };
    },
  }),

  route({
    ...API.switchAutomation,
    handler: async (ctx) => {
      const { db, params, body: { on } } = ctx;
      const id = params.id!;
      await mustExist(db, id);
      await changeIf(db, { no_access: mayEdit(db, personOf(ctx)) }, [
        // Saved again only if it really changes, because it acts on what happens after this moment.
        db.update(automations).set({ enabled: on }).where(sql`${automations.id} = ${id} and ${automations.enabled} <> ${on ? 1 : 0}`),
        on ? audit(ctx, "automation.on", id) : audit(ctx, "automation.off", id),
      ]);
    },
  }),

  route({
    ...API.removeAutomation,
    handler: async (ctx) => {
      const { db, params } = ctx;
      await mustExist(db, params.id!);
      await changeIf(db, { no_access: mayEdit(db, personOf(ctx)) }, [db.delete(automations).where(eq(automations.id, params.id!)), audit(ctx, "automation.remove", params.id!)]);
    },
  }),
];
