// PostHog with a personal key that may only run questions. It is asked for
// signups, the setup steps an owner named, and real use. If an owner wants it,
// also for how often each event happened on each day, and never for who did it.
//
// Questions: https://posthog.com/docs/api/queries (240 a minute, 3 at a time, 10 seconds each)
import { z } from "zod";
import { addDays, daysBetween } from "../../core/dates.ts";
import { AppError } from "../../core/errors.ts";
import { spanOf } from "../../metrics/periods.ts";
import { canAsk, EVENT_NAME, type SignupRules } from "../../signups/shape.ts";
import { reader } from "../reader.ts";
import { collect, expectShape } from "../records.ts";
import { isKept } from "../searches.ts";
import { send, throwIfBusy } from "../send.ts";
import { stateOf } from "../status.ts";
import { signupRecord, TryAgain, type Choice, type Connector, type ConnectionSettings, type DayRecord, type Page, type SignupRecord } from "../types.ts";
import { REST } from "../tools.ts";
import { readPosthogKey } from "./key.ts";
import { dailyQuery, DAYS_AT_ONCE, EVENTS_QUERY, namesQuery, PAGE_SIZE, signupsQuery, totalsQuery } from "./query.ts";

export type SignupPlan = { /** null: nobody has saved any. */ rules: SignupRules | null; zone: string };

const answer = z.object({ results: z.array(z.array(z.unknown())).nullish(), error: z.unknown().optional() });

async function ask(settings: ConnectionSettings, query: string): Promise<unknown[][]> {
  const { key, region, project } = readPosthogKey(settings.key);
  const { status, body, waitSeconds } = await send("posthog", `https://${region}.posthog.com/api/projects/${project}/query/`, { method: "POST", key, body: { query: { kind: "HogQLQuery", query } } });
  throwIfBusy(status, waitSeconds);
  if (status === 401) throw new AppError("posthog_key_wrong");
  if (status === 403) throw new AppError("posthog_no_right");
  if (status === 404) throw new AppError("posthog_no_project");
  if (status !== 200) throw new AppError("posthog_question");
  const { results, error } = expectShape(answer, body);
  if (error) throw new AppError("posthog_question");
  // It may put a slow question in a queue and answer without rows.
  if (!results) throw new TryAgain("tool_unavailable");
  return results;
}

const daily = z.array(z.tuple([z.number().int().nonnegative(), z.string().min(1), z.number().int().nonnegative(), z.number().int().nonnegative()]));
/** The same events for the whole read, so that a day never misses one that its neighbor has. Also after a short night, by four weeks at least. */
const NAMES_FROM_DAYS = 28;

/** PostHog gives 0 for an event that never happened. */
const time = (value: unknown): string | null => (typeof value === "number" && value > 0 ? new Date(value * 1000).toISOString() : null);

function toSignup(row: unknown): object | null {
  if (!Array.isArray(row)) return null;
  const [person, email, signedUp, firstUse, lastUse, ...steps] = row as unknown[];
  const done = Object.entries({ ...Object.fromEntries(steps.map((step, i) => [`s${i + 1}`, time(step)])), use: time(firstUse) }).filter(([, at]) => at !== null);
  const address = z.email().max(254).safeParse(typeof email === "string" ? email.trim().toLowerCase() : null);
  return { externalId: person, email: address.data ?? null, signedUpAt: time(signedUp), lastSeenAt: time(lastUse), steps: Object.fromEntries(done) };
}

/** The tool's own count for the 28 days that end on each of these days. One of them is always the end of the last whole week. */
const TOTAL_DAYS = 8;
export const TOTAL = "signups_28_days";

export function posthogConnector(settings: ConnectionSettings, plan: () => Promise<SignupPlan>): Omit<Connector, "describeAccess"> {
  const check = async () => void await ask(settings, "SELECT 1");
  return {
    connect: check,
    status: () => stateOf(check),
    read: reader({
      // What an owner picks from: the names of events, most frequent first.
      choices: async (): Promise<Choice[]> => (await ask(settings, EVENTS_QUERY)).flatMap(([name]) => (typeof name === "string" && EVENT_NAME.test(name) ? [{ id: name, label: name }] : [])),
      "signups.page": async ({ position, from, to }): Promise<Page<SignupRecord>> => {
        const { rules, zone } = await plan();
        // An owner without a signup event yet. There is nobody to ask for, but the key still has to work.
        if (rules?.signup === null) { await check(); return { ...collect([], signupRecord, toSignup, () => null), days: [], next: null }; }
        if (!rules || !canAsk(rules)) throw new AppError("signups_no_steps");
        const days: DayRecord[] = [];
        if (position === null) {
          const ends = Array.from({ length: TOTAL_DAYS }, (_, i) => addDays(to, -1 - i));
          const [totals] = await ask(settings, totalsQuery(rules.signup, ends.map((day) => spanOf({ from: addDays(day, -27), to: day }, zone))));
          ends.forEach((day, i) => { const value = totals?.[i]; if (typeof value === "number") days.push({ day, source: "posthog", metric: TOTAL, dimensions: {}, value, isFinal: true }); });
        }
        const rows = await ask(settings, signupsQuery(rules, spanOf({ from, to }, zone), position));
        const last = rows.at(-1)?.[0];
        return {
          ...collect(rows, signupRecord, toSignup, () => null), days,
          next: rows.length === PAGE_SIZE && typeof last === "string" ? last : null,
        };
      },
      // One question for each week, and nothing in the answer but a day, the name of an event and two counts.
      "events.page": async ({ position, from, to }): Promise<Page<DayRecord>> => {
        const { rules, zone } = await plan();
        const start = position ?? from;
        if (!rules?.dailyTotals || start > to) return { records: [], skipped: [], next: null };
        const count = Math.min(DAYS_AT_ONCE, daysBetween(start, to) + 1);
        const days = Array.from({ length: count }, (_, i) => addDays(start, i));
        const early = addDays(to, 1 - NAMES_FROM_DAYS);
        const names = (await ask(settings, namesQuery(spanOf({ from: from < early ? from : early, to }, zone))))
          // Some products put an address or a number of a person into the name. Those count with the rest.
          .flatMap(([name]) => (typeof name === "string" && EVENT_NAME.test(name) && isKept(name) ? [name] : []));
        const rows = expectShape(daily, await ask(settings, dailyQuery(names, days.map((day) => spanOf({ from: day, to: day }, zone)))));
        const records = rows.flatMap(([n, name, times, people]) => {
          const day = days[n];
          if (day === undefined || (name !== REST && !names.includes(name))) throw new AppError("tool_bad_answer");
          return ([["event_count", times], ["event_people", people]] as const).map(([metric, value]): DayRecord => ({ day, source: "posthog", metric, dimensions: { event: name }, value, isFinal: true }));
        });
        const next = addDays(start, count);
        return { records, skipped: [], next: next > to ? null : next };
      },
      count: async () => null,
    }),
    // Only PostHog can end a key. The access note tells the owner where.
    disconnect: async () => {},
  };
}
