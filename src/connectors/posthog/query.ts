// The questions to PostHog, in its own kind of SQL. Code builds every one of
// them, and the only words from a person are names of events, checked by form.
// https://posthog.com/docs/sql
import { AppError } from "../../core/errors.ts";
import { EVENT_NAME, type SignupRules } from "../../signups/shape.ts";
import type { Span } from "../../metrics/periods.ts";

/** Someone who signed up in the year before and does it again isn't new. */
const LOOK_BACK_MS = 365 * 86_400_000;
export const PAGE_SIZE = 1_000;

const event = (name: string): string => {
  if (!EVENT_NAME.test(name)) throw new AppError("tool_action_refused");
  return `'${name}'`;
};
const moment = (ms: number) => `toDateTime('${new Date(ms).toISOString().slice(0, 19)}Z')`;
const first = (name: string) => `toUnixTimestamp(minIf(timestamp, event = ${event(name)}))`;

type Rules = SignupRules & { signup: string };
/** One row for each person whose first signup is in the span: when, each step's first time, and first and last real use. 0 stands for never. */
export function signupsQuery({ signup, steps, use }: Rules, { from, to }: Span, after: string | null): string {
  if (after !== null && !/^[0-9a-f-]{36}$/.test(after)) throw new AppError("tool_action_refused");
  const named = steps.map((step) => step.event ?? signup), all = [...new Set([signup, ...named, ...(use === null ? [] : [use])])];
  return [
    `SELECT toString(person_id) AS person, any(person.properties.email) AS email, ${first(signup)} AS signed_up, ${use === null ? "0 AS first_use, 0 AS last_use" : `${first(use)} AS first_use, toUnixTimestamp(maxIf(timestamp, event = ${event(use)})) AS last_use`}${named.map((name, i) => `, ${first(name)} AS s${i + 1}`).join("")}`,
    `FROM events WHERE event IN (${all.map(event).join(", ")}) AND timestamp >= ${moment(from - LOOK_BACK_MS)} AND timestamp < ${moment(to)}${after ? ` AND toString(person_id) > '${after}'` : ""}`,
    `GROUP BY person HAVING signed_up >= ${from / 1000} AND signed_up < ${to / 1000} ORDER BY person LIMIT ${PAGE_SIZE}`,
  ].join(" ");
}

/** The number that PostHog's own chart shows for "unique users" of this event, for each span. */
export const totalsQuery = (signup: string, spans: readonly Span[]): string =>
  `SELECT ${spans.map(({ from, to }, i) => `count(DISTINCT if(timestamp >= ${moment(from)} AND timestamp < ${moment(to)}, person_id, NULL)) AS n${i}`).join(", ")} FROM events WHERE event = ${event(signup)} AND timestamp >= ${moment(Math.min(...spans.map((one) => one.from)))} AND timestamp < ${moment(Math.max(...spans.map((one) => one.to)))}`;

export const EVENTS_QUERY = "SELECT event, count() AS n FROM events WHERE timestamp >= now() - INTERVAL 30 DAY GROUP BY event ORDER BY n DESC LIMIT 200";
