// Nightly, after the syncs: looks for facts that need a person, and opens a
// question for each. Every rule compares things exactly. None of them guesses,
// uses AI or changes a fact. The question about what several companies say in
// calls is in src/voices/against.ts.
import { eq, sql } from "drizzle-orm";
import { addDays, formatDay, instantOf, localDay } from "../core/dates.ts";
import type { Workspace } from "../core/module.ts";
import { goalOf } from "../metrics/target-rules.ts";
import type { Db } from "../db/index.ts";
import { facts, type Json } from "../db/schema.ts";
import { openDecision, type DecisionOption } from "./decisions.ts";
import type { Fact } from "./facts.ts";
import { CARD_LISTS, subjectOf, textOf } from "./playbook.ts";

type Question = { kind: string; about: string; question: string; a: DecisionOption; b: DecisionOption; evidence: { label: string; text: string }[] };
/** More than this in one night means something is wrong with the data, and nobody would read them. */
const MOST = 200;
const WINDOW_DAYS = 28;
const APART = 0.1;

export async function checkBrain(db: Db, { timeZone }: Pick<Workspace, "timeZone">, now: Date): Promise<void> {
  const today = localDay(now, timeZone);
  const approved = await db.select().from(facts).where(eq(facts.status, "approved")).orderBy(facts.key).limit(2000);
  const questions = [
    ...approved.filter((fact) => fact.reviewBy !== null && fact.reviewBy < today).map(pastReview),
    ...contradictions(approved),
    ...(await stagesInData(db, approved)),
    ...(await countsApart(db, today, timeZone)),
  ];
  for (const { kind, about, question, a, b, evidence } of questions.slice(0, MOST)) {
    await openDecision(db, { kind, about, question, optionA: a as Json, optionB: b as Json, evidence });
  }
}

const short = (text: string): string => (text.length > 160 ? `${text.slice(0, 157)}...` : text);
const retire = (fact: Fact) => ({ do: "retire" as const, factId: fact.id, key: fact.key });

const pastReview = (fact: Fact): Question => ({
  kind: "review", about: `${fact.key}:review:${fact.id}:${fact.reviewBy}`,
  question: `Is this still right? "${short(fact.statement)}"`,
  a: { label: "Yes, it's still right", effects: [{ do: "renew", factId: fact.id, key: fact.key }] },
  b: { label: "No, stop using it", detail: "If only the wording is out of date, edit the fact instead. That answers this too.", effects: [retire(fact)] },
  evidence: [{ label: "The fact", text: fact.statement }, { label: "Its review was due", text: formatDay(fact.reviewBy!) }],
});

const NUMBERS = /\d+(?:[.,]\d+)*/g;
const isObject = (value: Json | null): value is Record<string, Json> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Same subject, different values. Exported for its test. */
export function contradictions(approved: readonly Fact[]): Question[] {
  const found = new Map<string, [Fact, Fact, string]>();
  const add = (a: Fact, b: Fact, why: string) => { const pair = `${a.key}+${b.key}`; if (!found.has(pair)) found.set(pair, [a, b, why]); };
  const compare = (subject: (fact: Fact) => string | null, differ: (a: Fact, b: Fact) => string | null) => {
    const first = new Map<string, Fact>();
    for (const fact of approved) {
      const name = subject(fact);
      if (name === null) continue;
      const other = first.get(name);
      if (!other) { first.set(name, fact); continue; }
      const why = differ(other, fact);
      if (why) add(other, fact, why);
    }
  };
  // Two facts about the same name, such as a competitor, with another value for the same detail.
  compare(
    (fact) => (isObject(fact.valueJson) && (fact.type === "feature" || typeof fact.valueJson.name === "string") ? `${fact.type}|${subjectOf(fact)}` : null),
    (a, b) => {
      const [x, y] = [a.valueJson as Record<string, Json>, b.valueJson as Record<string, Json>];
      const detail = Object.keys(x).find((name) => name !== "name" && !(CARD_LISTS as readonly string[]).includes(name) && (a.type !== "feature" || name === "state") && Object.hasOwn(y, name) && JSON.stringify(x[name]) !== JSON.stringify(y[name]));
      return detail ? `They give a different "${detail.replaceAll("_", " ")}" for ${textOf(x, "name") ?? subjectOf(a)}.` : null;
    },
  );
  // The same sentence with other numbers in it. Two targets for other days, such as two quarters, don't disagree.
  const ofDays = (fact: Fact): string => { const goal = fact.type === "target" ? goalOf(fact.valueJson) : null; return goal ? `|${goal.length}|${goal.days?.from}|${goal.days?.to}` : ""; };
  compare(
    (fact) => (/\d/.test(fact.statement) ? `${fact.type}${ofDays(fact)}|${fact.statement.replace(NUMBERS, "#").replace(/\s+/g, " ").toLowerCase()}` : null),
    (a, b) => ((a.statement.match(NUMBERS) ?? []).join() !== (b.statement.match(NUMBERS) ?? []).join() ? "They say the same thing with different numbers." : null),
  );
  const [won, lost] = ["definition.won", "definition.lost"].map((key) => approved.find((fact) => fact.key === key));
  const stage = (fact: Fact | undefined) => (fact && isObject(fact.valueJson) && typeof fact.valueJson.equals === "string" ? fact.valueJson.equals.toLowerCase() : null);
  if (won && lost && stage(won) !== null && stage(won) === stage(lost)) add(won, lost, "They name the same stage for won and for lost deals.");

  return [...found.values()].map(([a, b, why]) => ({
    kind: "contradiction", about: `${a.key}+${b.key}:contradiction:${a.id}:${b.id}`,
    question: `Two approved facts don't agree. Which one is right? ${why}`,
    a: { label: a.statement, effects: [retire(b)] }, b: { label: b.statement, effects: [retire(a)] },
    evidence: [a, b].map((fact) => ({ label: fact.key, text: `Approved ${fact.approvedAt ? formatDay(fact.approvedAt.toISOString().slice(0, 10)) : "before dates were kept"}` })),
  }));
}

/**
 * The definition names one closing stage, and the CRM closes deals in another. If a pipeline has only one stage
 * for it, that is the one that is meant: someone may just have given it another name.
 */
async function stagesInData(db: Db, approved: readonly Fact[]): Promise<Question[]> {
  const out: Question[] = [];
  for (const [key, isWon, word] of [["definition.won", 1, "won"], ["definition.lost", 0, "lost"]] as const) {
    const fact = approved.find((one) => one.key === key);
    if (!fact || !isObject(fact.valueJson) || typeof fact.valueJson.equals !== "string") continue;
    const named = fact.valueJson.equals;
    const rows = await db.all<{ stage: string; deals: number }>(sql`
      select d.stage as stage, count(*) as deals from deals d join sources s on s.id = d.source_id and s.status <> 'disconnected'
      where d.is_open = 0 and d.is_won = ${isWon} and d.deleted_at is null and lower(d.stage) <> lower(${named})
        and (select count(*) from stages x where x.pipeline_id = d.pipeline_id and x.is_active and not x.is_open and x.is_won = ${isWon}) <> 1
      group by d.stage order by deals desc, d.stage limit 5`);
    if (rows.length === 0) continue;
    out.push({
      kind: "data", about: `${key}:other-stages:${fact.id}`,
      question: `Your definition says a deal is ${word} at the stage "${named}", but your CRM also has ${word} deals at ${rows.length === 1 ? "another stage" : "other stages"}. Is the definition still right?`,
      a: { label: "Yes, the definition is right", detail: "The stages in the CRM are worth a look." },
      b: { label: "No, stop using this definition", detail: "Numbers then use the way your CRM marks deals. To write a new definition, edit the fact instead.", effects: [retire(fact)] },
      evidence: [{ label: "The fact", text: fact.statement }, ...rows.map((row) => ({ label: short(row.stage), text: `${row.deals} ${word} ${row.deals === 1 ? "deal" : "deals"}` }))],
    });
  }
  return out;
}

type Count = { what: string; source: string; label: string; day: string; value: number };
const WHAT: Record<string, string> = { leads: "new contacts", deals: "new deals", sessions: "website visits", key_events: "key actions", search_clicks: "search clicks", ad_spend: "ad spend" };

/**
 * Two connected tools that count the same thing, more than 10% apart over the
 * last four weeks. This compares stored rows and shows no metric: those come
 * from src/metrics, which always picks one tool.
 */
async function countsApart(db: Db, today: string, timeZone: string): Promise<Question[]> {
  const from = addDays(today, -WINDOW_DAYS), to = addDays(today, -1);
  const [start, end] = [instantOf(from, "00:00", timeZone).getTime(), instantOf(today, "00:00", timeZone).getTime()];
  const live = sql`join sources s on s.id = r.source_id and s.status = 'connected' and s.route <> 'sample'`;
  const rows = await db.all<Count>(sql`
    select 'leads' as what, s.id as source, s.label as label, '' as day, count(*) as value from leads r ${live} where r.created_on >= ${start} and r.created_on < ${end} and r.created_by_import = 0 group by s.id
    union all select 'deals', s.id, s.label, '', count(*) from deals r ${live} where r.created_on >= ${start} and r.created_on < ${end} and r.deleted_at is null group by s.id
    union all select r.metric || ':' || r.source, s.id, s.label, r.day, sum(r.value) from daily_metrics r ${live} where r.day between ${from} and ${to} and r.is_final = 1 group by r.metric, r.source, s.id, r.day
    order by 1, 2, 4`);
  const things = new Map<string, Map<string, { label: string; days: Map<string, number> }>>();
  for (const { what, source, label, day, value } of rows) {
    const tools = things.get(what) ?? things.set(what, new Map()).get(what)!;
    (tools.get(source) ?? tools.set(source, { label, days: new Map() }).get(source)!).days.set(day, value);
  }
  const out: Question[] = [];
  for (const [what, tools] of things) {
    const list = [...tools];
    for (let i = 0; i < list.length; i++) for (const [otherId, other] of list.slice(i + 1)) {
      const [id, tool] = list[i]!;
      // Only days that both have, so a tool connected last week isn't blamed for the weeks before.
      const both = [...tool.days.keys()].filter((day) => other.days.has(day));
      const [a, b] = [tool, other].map(({ days }) => both.reduce((sum, day) => sum + days.get(day)!, 0)) as [number, number];
      const apart = Math.abs(a - b) / Math.max(a, b);
      if (!(apart > APART)) continue;
      const [metric, platform] = what.split(":") as [string, string?];
      const name = `${WHAT[metric] ?? metric.replaceAll("_", " ")}${platform ? ` (${platform.replaceAll("_", " ")})` : ""}`;
      const more = a > b ? tool.label : other.label;
      out.push({
        kind: "counts", about: `counts:${what}:${id}:${otherId}`,
        question: `${tool.label} and ${other.label} both count ${name}, and they are ${Math.round(apart * 100)}% apart. Which one do you trust?`,
        a: { label: tool.label, detail: "Numbers never add the two together. To stop the other tool, disconnect it under Connections." },
        b: { label: other.label, detail: "Numbers never add the two together. To stop the other tool, disconnect it under Connections." },
        evidence: [{ label: "Compared", text: both[0] ? `${both.length} ${both.length === 1 ? "day" : "days"} that both have, ${formatDay(from)} to ${formatDay(to)}` : `${formatDay(from)} to ${formatDay(to)}` }, { label: "Counts more", text: more }],
      });
    }
  }
  return out;
}
