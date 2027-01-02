// A rule as it lies in the database, and what it says on the page. A rule has
// "steps" as its action, which no older version knows, so after a rollback it
// stands still and never sends a note to the wrong place. What was made before
// there were rules is shown as one, and becomes one when someone edits it.
import { ne } from "drizzle-orm";
import { z } from "zod";
import { rule as ruleShape, type AutomationInput, type Rule } from "../core/api/automations.ts";
import { syncs, TOOLS } from "../connectors/tools.ts";
import type { Db } from "../db/index.ts";
import { automations, owners, pipelines, sources, stages, user } from "../db/schema.ts";
import { nameOfOwner } from "../followups/people.ts";
import { ruleSentence, textFor, WHEN, type Names } from "./words.ts";

export type Row = typeof automations.$inferSelect;
export const STEPS = "steps";
const settings = z.object({ title: z.string(), days: z.number().nullable(), move: z.string().nullable(), anytime: z.boolean(), /** Where the links in its notes start. Only a request knows that. */ origin: z.url() });

/** null for one that this version doesn't know. It never runs. */
export function readRule(row: Row): { rule: Rule; origin: string } | null {
  const own = settings.safeParse(row.triggerJson);
  if (row.actionKind !== STEPS || row.mode !== "rule" || !own.success) return null;
  const { origin, ...rest } = own.data;
  const read = ruleShape.safeParse({ ...rest, when: row.triggerKind, at: row.scheduleJson, only: row.conditionsJson, steps: row.stepsJson });
  return read.success ? { rule: read.data, origin } : null;
}

/** `name` is what an older version shows. It names no person, stage or owner, because their names could change. */
export const toColumns = ({ title, days, move, anytime, when, at, only, steps }: Rule, origin: string, currency: string) => ({
  name: ruleSentence({ when, days, move, at, only, steps, anytime }, PLAIN(currency)), triggerKind: when, triggerJson: { title, days, move, anytime, origin }, actionKind: STEPS, actionJson: {},
  scheduleJson: at, conditionsJson: only, stepsJson: steps, targetJson: null,
});
export const PLAIN = (currency: string): Names => ({ currency, stage: () => "one of your stages", pipeline: () => "one of your pipelines", owner: () => "one owner", person: () => "one person", tool: toolName, chat: "Slack or Teams" });
export const toolName = (kind: string): string => (Object.hasOwn(TOOLS, kind) ? TOOLS[kind as keyof typeof TOOLS].title : "a tool that is gone");

/** One from before, in the shape of a rule. A lead is then told one by one, and not by the hour. */
export function fromOld({ when, then, amount, names, to }: AutomationInput, currency: string): Rule {
  const does = ({ slack_note: "note", open_decision: "question", start_draft: "draft", add_change: "change" } as const)[then];
  const words = WHEN[when](0, currency);
  return {
    title: words.charAt(0).toUpperCase() + words.slice(1, 80), when, days: null, move: null, at: null, only: amount ? [{ about: "amount_from", value: amount }] : [], anytime: false,
    steps: [does === "note" ? { do: "note", after: null, to, text: textFor(when, names), names } : { do: does, after: null }],
  };
}

/** What the IDs in rules are called now. */
export async function readNames(db: Db, currency: string, chat: string): Promise<{ names: Names; lists: { stages: { id: string; name: string; pipeline: string }[]; pipelines: { id: string; name: string }[]; owners: { id: string; name: string }[]; /** Those that are connected and bring something, by their kind. */ tools: { id: string; name: string }[] } }> {
  const [ways, steps, sellers, people, connected] = await db.batch([
    db.select({ id: pipelines.id, name: pipelines.name }).from(pipelines).orderBy(pipelines.position, pipelines.id),
    db.select({ id: stages.id, name: stages.name, pipelineId: stages.pipelineId }).from(stages).orderBy(stages.pipelineId, stages.position),
    db.select({ id: owners.id, name: owners.name }).from(owners).orderBy(owners.name, owners.id),
    db.select({ id: user.id, name: user.name }).from(user),
    db.selectDistinct({ kind: sources.kind }).from(sources).where(ne(sources.status, "disconnected")),
  ]);
  const lists = { tools: connected.filter(({ kind }) => syncs(kind)).map(({ kind }) => ({ id: kind, name: toolName(kind) })).sort((a, b) => a.name.localeCompare(b.name)), pipelines: ways, owners: sellers.map((one) => ({ id: one.id, name: nameOfOwner(one) })), stages: steps.map(({ id, name, pipelineId }) => ({ id, name, pipeline: ways.find((one) => one.id === pipelineId)?.name ?? "" })) };
  const called = (rows: readonly { id: string; name: string }[], gone: string) => { const all = new Map(rows.map(({ id, name }) => [id, name])); return (id: string) => all.get(id) ?? gone; };
  return { lists, names: { currency, chat, stage: called(lists.stages, "a stage that is gone"), pipeline: called(ways, "a pipeline that is gone"), owner: called(lists.owners, "an owner who is gone"), person: called(people, "someone who isn't here any more"), tool: toolName } };
}
