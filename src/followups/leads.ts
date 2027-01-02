// New leads that nobody owns, each with who could take it and the rule that
// says so, and the rules themselves. They are kept here. The CRM is only read.
import { and, asc, eq, sql } from "drizzle-orm";
import { mayEdit } from "../brain/person.ts";
import { MOST_ROUTING_RULES, MOST_UNOWNED } from "../core/api/followups.ts";
import { auditInsert } from "../core/audit.ts";
import { changeIf } from "../core/auth/guard.ts";
import type { Returns } from "../core/contract.ts";
import { localDay } from "../core/dates.ts";
import { AppError, defineErrors } from "../core/errors.ts";
import type { Db } from "../db/index.ts";
import { companies, owners, routingRules, SAMPLE_PREFIX } from "../db/schema.ts";
import { onlySample, readOwnerlessLeads } from "../metrics/index.ts";
import type { ListContext } from "./list.ts";
import { readConditions, suggestOwner, type Conditions, type RoutingRule } from "./routing.ts";

defineErrors({
  rule_owner_gone: { status: 409, what: "Someone in this rule isn't an owner in your CRM any more.", next: "Reload the page and pick who should get these leads." },
  rules_full: { status: 409, what: `You already have ${MOST_ROUTING_RULES} rules, which is the most we keep.`, next: "Delete one you don't need, then add this one again." },
  rules_changed: { status: 409, what: "Someone changed the rules in the meantime.", next: "Reload the page, then move the rule again." },
});

type View = Returns<"newLeads">;
type Rule = { name: string; enabled: boolean; ownerIds: string[] } & Conditions;
const isOf = (column: string, sample: boolean) => sql.raw(`${column} ${sample ? "" : "not "}glob '${SAMPLE_PREFIX}*'`);
const readRules = async (db: Db, sample: boolean): Promise<RoutingRule[]> =>
  (await db.select().from(routingRules).where(isOf("routing_rules.id", sample)).orderBy(asc(routingRules.position), asc(routingRules.id)))
    .map(({ id, name, enabled, conditionsJson, ownerIdsJson }) => ({ id, name, enabled, ownerIds: ownerIdsJson, conditions: readConditions(conditionsJson) }));

export async function listNewLeads(ctx: ListContext): Promise<View> {
  const { db, workspace, person: { role } } = ctx;
  const asked = onlySample(db);
  const [sample, found, [rules, crm, known]] = await Promise.all([asked, readOwnerlessLeads(ctx), asked.then((sample) => Promise.all([
    readRules(db, sample),
    db.select({ id: owners.id, name: owners.name, isActive: owners.isActive }).from(owners).where(isOf("owners.id", sample)).orderBy(sql`lower(${owners.name})`, owners.id),
    db.all<{ kind: "region" | "segment"; value: string }>(sql`select distinct 'region' as kind, region as value from ${companies} where region is not null and ${isOf("id", sample)} union select distinct 'segment', segment from ${companies} where segment is not null and ${isOf("id", sample)} order by 1, 2 limit 400`),
  ]))]);
  const active = new Set(crm.filter((one) => one.isActive).map(({ id }) => id));
  const nameOf = (id: string) => crm.find((one) => one.id === id)?.name ?? "Someone without a name";
  return {
    sample, state: found.state, silent: found.silent, total: found.leads.length, canEdit: role !== "reader",
    leads: found.leads.slice(0, MOST_UNOWNED).map((lead) => {
      const suggestion = suggestOwner(lead, rules, active), rule = suggestion?.by === "rule" ? rules.find(({ id }) => id === suggestion.ruleId)! : null;
      return {
        id: lead.id, day: localDay(new Date(lead.at), workspace.timeZone), channel: lead.channel, person: role === "reader" ? null : lead.person, company: lead.company && { id: lead.company.id, name: lead.company.name },
        suggestion: suggestion && { owner: nameOf(suggestion.ownerId), rule: rule && { id: rule.id, name: rule.name }, turns: suggestion.by === "rule" && suggestion.turns },
      };
    }),
    rules: rules.map(({ id, name, enabled, ownerIds, conditions }) => ({ id, name, enabled, ownerIds: ownerIds.filter((one) => active.has(one)), owners: ownerIds.filter((one) => active.has(one)).map(nameOf), gone: ownerIds.filter((one) => !active.has(one)).length, conditions })),
    owners: crm.filter((one) => one.isActive).map(({ id }) => ({ id, name: nameOf(id) })),
    regions: known.filter(({ kind }) => kind === "region").map(({ value }) => value), segments: known.filter(({ kind }) => kind === "segment").map(({ value }) => value),
  };
}

type By = ListContext["person"];
const audit = (db: Db, by: By, action: string, id?: string) => auditInsert(db, { actorId: by.id, action, targetKind: "routing_rule", targetId: id, result: "ok", ipHash: by.ipHash });

/** Adds a rule at the end, or changes it where it stands. The page makes the ID, so saving twice adds one rule. */
export async function saveRoutingRule({ db, now, person }: Pick<ListContext, "db" | "now" | "person">, asked: string, { name, enabled, ownerIds, ...conditions }: Rule): Promise<void> {
  const sample = await onlySample(db);
  // A rule about made-up owners goes with them.
  const id = sample && !asked.startsWith(SAMPLE_PREFIX) ? `${SAMPLE_PREFIX}${asked}` : asked;
  const chosen = [...new Set(ownerIds)];
  const values = { name, enabled, conditionsJson: conditions, ownerIdsJson: chosen, updatedAt: now };
  const ours = isOf("routing_rules.id", sample);
  await changeIf(db, {
    no_access: mayEdit(db, person),
    rule_owner_gone: sql`(select count(*) from owners where is_active and ${isOf("id", sample)} and id in (select value from json_each(${JSON.stringify(chosen)}))) = ${chosen.length}`,
    rules_full: sql`(exists (select 1 from routing_rules where id = ${id}) or (select count(*) from routing_rules where ${ours}) < ${MOST_ROUTING_RULES})`,
  }, [
    db.insert(routingRules).values({ id, createdAt: now, createdBy: person.id, position: sql`(select coalesce(max(position), 0) + 1 from routing_rules)` as unknown as number, ...values }).onConflictDoUpdate({ target: routingRules.id, set: values }),
    audit(db, person, "routing.save", id),
  ]);
}

export async function removeRoutingRule({ db, person }: Pick<ListContext, "db" | "person">, id: string): Promise<void> {
  const [rule] = await db.select({ id: routingRules.id }).from(routingRules).where(eq(routingRules.id, id));
  if (!rule) return;
  await changeIf(db, { no_access: mayEdit(db, person) }, [db.delete(routingRules).where(eq(routingRules.id, id)), audit(db, person, "routing.remove", id)]);
}

/** `ids`: every rule, in the new order. */
export async function orderRoutingRules({ db, now, person }: Pick<ListContext, "db" | "now" | "person">, ids: readonly string[]): Promise<void> {
  const ours = isOf("routing_rules.id", await onlySample(db));
  const before = (await db.select({ id: routingRules.id }).from(routingRules).where(ours).orderBy(asc(routingRules.position), asc(routingRules.id))).map(({ id }) => id);
  if (new Set(ids).size !== ids.length || before.length !== ids.length || !before.every((id) => ids.includes(id))) throw new AppError("rules_changed");
  if (before.every((id, i) => id === ids[i])) return;
  const order = JSON.stringify(ids);
  await changeIf(db, { no_access: mayEdit(db, person), rules_changed: sql`(select count(*) from routing_rules where ${ours}) = ${ids.length}` }, [
    db.update(routingRules).set({ position: sql`(select o.key + 1 from json_each(${order}) o where o.value = ${routingRules.id})`, updatedAt: now }).where(and(ours, sql`${routingRules.id} in (select value from json_each(${order}))`)),
    audit(db, person, "routing.order"),
  ]);
}
