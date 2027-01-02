// What every automation does with something that happened: save it first, so
// that it never acts on it twice, and the steps that stay inside Groundroot.
import { and, eq, gte, isNull, ne, or, sql } from "drizzle-orm";
import { openDecision } from "../brain/decisions.ts";
import type { Reaction, When } from "../core/api/automations.ts";
import { instantOf, localDay } from "../core/dates.ts";
import { idFrom, newId } from "../core/ids.ts";
import type { JobContext } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { automationRuns, changes, moduleSettings } from "../db/schema.ts";
import { startDraft } from "../write/drafts.ts";
import { OWN } from "./events.ts";
import { changeTitle, draftNote, questionFor, recipeFor, type Happened } from "./words.ts";

type Row = { id: string };
/** Which of these it has acted on, and how often it may still act today. */
export async function knownAndLeft({ db, now, workspace }: Pick<JobContext, "db" | "now" | "workspace">, id: string, keys: readonly string[], most: number): Promise<{ known: Set<string>; left: number }> {
  const today = instantOf(localDay(now, workspace.timeZone), "00:00", workspace.timeZone);
  const [seen, [acted]] = await Promise.all([
    db.select({ key: automationRuns.eventKey }).from(automationRuns).where(and(eq(automationRuns.automationId, id), sql`${automationRuns.eventKey} in (select value from json_each(${JSON.stringify(keys)}))`)),
    db.select({ n: sql<number>`count(*)` }).from(automationRuns).where(and(eq(automationRuns.automationId, id), gte(automationRuns.createdAt, today), or(isNull(automationRuns.errorCode), ne(automationRuns.errorCode, "automation_daily_limit")))),
  ]);
  return { known: new Set(seen.map(({ key }) => key)), left: most - acted!.n };
}

/** Saves the event, unless another run has it or the automation was turned off or removed a moment ago. */
export async function claim(db: Db, row: Row, event: Pick<Happened, "key" | "at">, now: Date, allowed: boolean): Promise<string | null> {
  const id = newId();
  const { meta } = await db.run(sql`insert into automation_runs (id, created_at, updated_at, automation_id, event_key, happened_at, status, error_code)
    select ${id}, ${now.getTime()}, ${now.getTime()}, a.id, ${event.key}, ${event.at.getTime()}, ${allowed ? "running" : "failed"}, ${allowed ? null : "automation_daily_limit"} from automations a where a.id = ${row.id} and a.enabled = 1
    on conflict do nothing`);
  return meta.changes === 1 ? id : null;
}

/** Everything that stays inside Groundroot. */
export async function doInside({ db, now, workspace }: Pick<JobContext, "db" | "now" | "workspace">, when: When, then: Exclude<Reaction, "slack_note">, event: Happened): Promise<string | null> {
  if (then === "open_decision") {
    await openDecision(db, {
      kind: OWN, about: `${OWN}:${event.key}`, question: questionFor(event),
      optionA: { label: "Yes, we'll look into it" }, optionB: { label: "No, it's fine" }, evidence: [{ label: "Where it comes from", text: "An automation asked this." }],
    });
    return null;
  }
  if (then === "start_draft") {
    const [off] = await db.select({ id: moduleSettings.id }).from(moduleSettings).where(and(eq(moduleSettings.id, "write"), eq(moduleSettings.enabled, false))).limit(1);
    if (off) return "automation_write_off";
    await startDraft({ db, now }, { id: await idFrom("", OWN, event.key), recipe: recipeFor(when), note: draftNote(event) });
    return null;
  }
  // One line for one event, also when two automations write it down.
  await db.insert(changes).values({ id: `automation:${event.key}`, happenedOn: localDay(event.at, workspace.timeZone), kind: "other", title: changeTitle(event), origin: OWN }).onConflictDoNothing();
  return null;
}
