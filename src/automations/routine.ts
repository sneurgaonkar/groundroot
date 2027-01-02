// A routine as it lies in the database. Its action is "routine", which no older
// version knows, so after a rollback it stands still. What it does stands only
// here: nothing that the AI reads or writes can change a row of this table.
import { z } from "zod";
import type { Condition, Rule } from "../core/api/automations.ts";
import { routine as routineShape, type Routine } from "../core/api/routines.ts";
import { PLAIN, type Row } from "./rules.ts";
import { routineSentence } from "./routine-words.ts";

export const ROUTINE = "routine";
const settings = z.object({ title: z.string(), days: z.number().nullable(), move: z.string().nullable(), tool: z.string().nullable(), anytime: z.boolean(), origin: z.url() });
const work = z.object({ instruction: z.string(), reads: z.array(z.string()), names: z.boolean() });

/** null for a rule, and for one that this version doesn't know. */
export function readRoutine(row: Row): { routine: Routine; origin: string } | null {
  if (row.actionKind !== ROUTINE || row.mode !== "routine") return null;
  const own = settings.safeParse(row.triggerJson), does = work.safeParse(row.actionJson);
  if (!own.success || !does.success) return null;
  const { origin, ...rest } = own.data;
  const read = routineShape.safeParse({ ...rest, ...does.data, when: row.triggerKind, at: row.scheduleJson, only: row.conditionsJson, to: row.targetJson, limit: row.dailyLimitUsd });
  return read.success ? { routine: read.data, origin } : null;
}

/** `name` is what the page Runs and an older version show. It names no person, stage or owner. */
export const routineColumns = (one: Routine, origin: string, currency: string) => ({
  name: routineSentence(one, PLAIN(currency)), mode: "routine" as const, triggerKind: one.when as string, actionKind: ROUTINE,
  triggerJson: { title: one.title, days: one.days, move: one.move, tool: one.tool, anytime: one.anytime, origin },
  actionJson: { instruction: one.instruction, reads: one.reads, names: one.names },
  scheduleJson: one.at, conditionsJson: one.only as Condition[], stepsJson: null, targetJson: one.to, dailyLimitUsd: one.limit,
});

/** An earlier version says which of the two it is. A rule's has no mark, as before there were routines. */
export const routineVersion = (one: Routine) => ({ mode: "routine" as const, ...one });
export const readVersion = (body: unknown): Routine | null => {
  const isOne = z.looseObject({ mode: z.literal("routine") }).safeParse(body);
  return isOne.success ? routineShape.safeParse(body).data ?? null : null;
};

/** What sets it off, in the form that finds it for a rule. */
export const asTrigger = ({ when, days, move, only }: Routine) => ({ when: when as Rule["when"], days, move, at: null, only });
