// Lost deals whose reason has changed: what they missed is live now, the date
// they named has come, or the company got active again. When we can't be sure
// that a feature they missed is live, the deal stays off the list altogether.
import { sql } from "drizzle-orm";
import { statesOf, subjectOf, textOf } from "../brain/playbook.ts";
import { addDays, daysBetween, localDay } from "../core/dates.ts";
import { SAMPLE_PREFIX, type Json } from "../db/schema.ts";
import { readActivity } from "./activity.ts";
import { onlySample } from "./contact.ts";
import { today as todayOf } from "./periods.ts";
import { saidOnDeals } from "./said-on-deals.ts";
import type { MetricsContext } from "./types.ts";

/** Someone who said no last month has heard enough from us. */
export const REST_DAYS = 60;
/** After this long, too much else has changed. */
export const REOPEN_MONTHS = 24;
const MISSING = "missing feature";

export type Change = { kind: "feature"; feature: string } | { kind: "date"; on: string } | { kind: "active"; /** The first of the seven days it is about. */ from: string; why: string };
export type Reopen = {
  deal: { id: string; name: string; amount: number | null; currency: string }; company: { id: string; name: string }; ownerId: string | null;
  lostOn: string; reason: string | null; changes: Change[]; /** The last thing the customer said before the deal ended. */ quote: { text: string; cleared: boolean; on: string } | null;
};
export type Reopens = { sample: boolean; /** Lost deals old and new enough to look at. */ lost: number; noReason: number; /** Left out because of a feature that isn't live, or that the Playbook doesn't know. */ notLive: number; optedOut: number; items: Reopen[] };

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH = `(${MONTHS.map((one) => `${one[0]!.toUpperCase()}${one.slice(1)}|${one[0]!.toUpperCase()}${one.slice(1, 3)}`).join("|")})\\.?`;
const NUMBERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const dayOf = (year: number, month: number, day = 1): string | null => { const date = new Date(Date.UTC(year, month, day)); return date.getUTCMonth() === month ? date.toISOString().slice(0, 10) : null; };

/** The last day after the loss that the reason names, or null. A month or a quarter counts from its first day, and without a year it is the next one. */
export function dateNamed(reason: string, lostOn: string): string | null {
  const found: (string | null)[] = [], year = Number(lostOn.slice(0, 4));
  const next = (month: number, day = 1) => { const same = dayOf(year, month, day); return same !== null && same > lostOn ? same : dayOf(year + 1, month, day); };
  let left = reason;
  const take = (rule: RegExp, read: (match: RegExpMatchArray) => string | null) => { for (const match of left.matchAll(rule)) found.push(read(match)); left = left.replace(rule, " "); };
  const monthOf = (text: string) => MONTHS.findIndex((one) => one.startsWith(text.slice(0, 3).toLowerCase()));
  take(/\b(20\d\d)-(\d\d)-(\d\d)\b/g, ([, y, m, d]) => dayOf(Number(y), Number(m) - 1, Number(d)));
  take(new RegExp(`\\b${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d\\d)\\b`, "g"), ([, m, d, y]) => dayOf(Number(y), monthOf(m!), Number(d)));
  take(new RegExp(`\\b${MONTH},?\\s+(20\\d\\d)\\b`, "g"), ([, m, y]) => dayOf(Number(y), monthOf(m!)));
  take(/\bQ([1-4])\s+(?:of\s+)?(20\d\d)\b/gi, ([, q, y]) => dayOf(Number(y), (Number(q) - 1) * 3));
  // "May" and "March" are words too, so a month alone needs one of these before it.
  take(new RegExp(`\\b(?:in|until|till|by|after|from|before|since|early|mid|late|next|of|this)\\s+${MONTH}\\b(?!\\s*\\d)`, "g"), ([, m]) => next(monthOf(m!)));
  take(/\b(?:in|until|till|by|after|from|next|early|mid|late)\s+Q([1-4])\b/gi, ([, q]) => next((Number(q) - 1) * 3));
  take(/\bnext year\b/gi, () => dayOf(year + 1, 0));
  take(new RegExp(`\\b(?:in|after|another)\\s+(\\d{1,2}|${NUMBERS.slice(1).join("|")})\\s+(month|week|year)s?\\b`, "gi"), ([, n, unit]) => {
    const many = /^\d/.test(n!) ? Number(n) : NUMBERS.indexOf(n!.toLowerCase());
    if (unit!.toLowerCase() === "week") return addDays(lostOn, many * 7);
    return dayOf(year, 0) && new Date(Date.UTC(year, Number(lostOn.slice(5, 7)) - 1 + many * (unit!.toLowerCase() === "year" ? 12 : 1), 1)).toISOString().slice(0, 10);
  });
  // A day before the loss is part of the story, such as when they signed with someone else.
  return found.filter((one): one is string => one !== null && one > lostOn).toSorted().at(-1) ?? null;
}

const wordsOf = (text: string): string[] => (text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).map((word) => (word.length > 3 ? word.replace(/s$/, "") : word));
const holds = (text: string, phrase: string): boolean => ` ${wordsOf(text).join(" ")} `.includes(` ${wordsOf(phrase).join(" ")} `);
const ABOUT_FEATURE = /\b(?:features?|functionality|missing|missed|lacks?|lacking|integrations?)\b/i;
const FILLER = new Set(wordsOf("missing missed feature features functionality lack lacks lacking integration no not the a an of our their product gap needed need needs they it is was this that yet"));

export type KnownFeature = { name: string; live: boolean };
/**
 * Which features a reason is about. "other" means that it isn't about one. "unknown" means that it may be about one
 * that isn't live, or that the Playbook doesn't have, and then nobody may be told that it is there now.
 */
export function featuresIn(reason: string, known: readonly KnownFeature[]): { state: "live"; names: string[] } | { state: "other" | "unknown" } {
  const named = known.filter((one) => holds(reason, one.name));
  if (named.some((one) => !one.live)) return { state: "unknown" };
  if (!ABOUT_FEATURE.test(reason) && named.length === 0) return { state: "other" };
  // Each part of a list has to be one that is live. "Shift trades and a phone app" is half an answer.
  const parts = reason.split(/[,;/&+:\n]|\band\b|\bor\b/i).filter((part) => wordsOf(part).some((word) => !FILLER.has(word)));
  return named.length > 0 && parts.every((part) => named.some((one) => holds(part, one.name))) ? { state: "live", names: named.map((one) => one.name) } : { state: "unknown" };
}

type Row = { id: string; name: string; amount: number | null; currency: string; ownerId: string | null; companyId: string; company: string; createdOn: number; closedAt: number; reason: string | null; optedOut: number };

export async function readReopens(ctx: MetricsContext): Promise<Reopens> {
  const { db, now, workspace: { timeZone } } = ctx;
  const today = todayOf(ctx), first = new Date(now);
  first.setUTCMonth(first.getUTCMonth() - REOPEN_MONTHS);
  // It asks as often as all the rest here, so both go side by side.
  const working = readActivity(ctx);
  working.catch(() => {}); // Waited for below, where it counts.
  const [sample, facts] = await Promise.all([
    onlySample(db),
    db.all<{ id: string; key: string; type: string; value: string | null; audience: string }>(sql`select id, key, type, value_json as value, audience from facts where type = 'feature' and status = 'approved'`),
  ]);
  const mine = (id: string) => id.startsWith(SAMPLE_PREFIX) === sample;
  const told = facts.filter((one) => mine(one.id)).map((one) => ({ ...one, valueJson: (one.value === null ? null : JSON.parse(one.value)) as Json | null }));
  const states = statesOf(told), features = new Map<string, KnownFeature>();
  for (const fact of told) {
    const subject = subjectOf(fact), written = textOf(fact.valueJson, "name")?.trim() ?? subject, known = features.get(subject);
    // What only the team may know can't be told to a customer, live or not.
    features.set(subject, { name: known?.name ?? written.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase()), live: states.get(subject) === "live" && (known?.live === true || fact.audience === "public") });
  }
  const rows = await db.all<Row>(sql`select d.id, d.name, d.amount, d.currency, d.owner_id as ownerId, d.company_id as companyId, c.name as company, d.created_on as createdOn, d.closed_at as closedAt, d.close_reason as reason,
      exists (select 1 from people p where p.company_id = d.company_id and (p.opted_out_at is not null or p.email_hash in (select email_hash from opt_outs))) as optedOut
    from deals d join companies c on c.id = d.company_id join sources s on s.id = d.source_id
    where d.is_open = 0 and d.is_won = 0 and d.deleted_at is null and s.status <> 'disconnected' and (d.id glob ${`${SAMPLE_PREFIX}*`}) = ${sample ? 1 : 0} and d.closed_at >= ${first.getTime()} and d.closed_at <= ${now.getTime()}
      and not exists (select 1 from deals o where o.company_id = d.company_id and o.id <> d.id and o.deleted_at is null and (o.is_open = 1 or o.closed_at > d.closed_at or (o.closed_at = d.closed_at and o.id > d.id)))
    order by d.closed_at desc, d.id`);
  const old = rows.filter((row) => daysBetween(localDay(new Date(row.closedAt), timeZone), today) >= REST_DAYS);
  const asked = old.filter((row) => row.optedOut === 0);
  const picked = sql`select value ->> 0 as id, value ->> 1 as company_id, value ->> 2 as created_on, value ->> 3 as until from json_each(${JSON.stringify(asked.map((one) => [one.id, one.companyId, one.createdOn, one.closedAt]))})`;
  const { quotes } = asked.length === 0 ? { quotes: [] } : await saidOnDeals(db, picked, []);
  const last = new Map<string, (typeof quotes)[number]>();
  for (const one of quotes) { const known = last.get(one.deal); if (!known || one.at > known.at || (one.at === known.at && one.id < known.id)) last.set(one.deal, one); }
  // Without a reason in the CRM, a feature that the customer missed on a call is the best sign of one.
  const silent = new Set(asked.filter((one) => !one.reason?.trim()).map((one) => one.id));
  const missed = quotes.filter((one) => one.topic === MISSING && silent.has(one.deal));
  const texts = new Map((quotes.length === 0 ? [] : await db.all<{ id: string; text: string; cleared: number }>(sql`select id, text, approved_for_use as cleared from quotes where id in (select value from json_each(${JSON.stringify([...new Set([...last.values(), ...missed].map((one) => one.id))])}))`)).map((one) => [one.id, one]));

  const activity = await working, active = new Map(activity.accounts.map((one) => [one.id, one.why]));
  let notLive = 0;
  const items = asked.flatMap((row): Reopen[] => {
    const reason = row.reason?.trim() || null, lostOn = localDay(new Date(row.closedAt), timeZone);
    const date = reason && dateNamed(reason, lostOn);
    // The day itself is no part of what they missed.
    const about = (reason ? [reason] : missed.filter((one) => one.deal === row.id).map((one) => texts.get(one.id)?.text ?? "")).map((text) => (reason ? featuresIn(text, [...features.values()]) : said(text, [...features.values()])));
    if (about.some((one) => one.state === "unknown")) { notLive++; return []; }
    const why = active.get(row.companyId), quote = last.get(row.id), words = quote && texts.get(quote.id);
    const changes: Change[] = [
      ...[...new Set(about.flatMap((one) => (one.state === "live" ? one.names : [])))].map((feature): Change => ({ kind: "feature", feature })),
      ...(date && date <= today ? [{ kind: "date" as const, on: date }] : []),
      ...(why && activity.period && activity.period.from > lostOn ? [{ kind: "active" as const, from: activity.period.from, why }] : []),
    ];
    return changes.length === 0 ? [] : [{
      deal: { id: row.id, name: row.name, amount: row.amount, currency: row.currency }, company: { id: row.companyId, name: row.company }, ownerId: row.ownerId, lostOn, reason, changes,
      quote: quote && words ? { text: words.text, cleared: words.cleared === 1, on: localDay(new Date(quote.at), timeZone) } : null,
    }];
  });
  items.sort((a, b) => b.changes.length - a.changes.length || (a.lostOn < b.lostOn ? 1 : a.lostOn > b.lostOn ? -1 : a.deal.id < b.deal.id ? -1 : 1));
  return { sample, lost: old.length, noReason: silent.size, notLive, optedOut: old.length - asked.length, items };
}
/** On a call people use whole sentences, so there it is enough that each feature we know of in it is live, and one has to be. */
function said(text: string, known: readonly KnownFeature[]): ReturnType<typeof featuresIn> {
  const named = known.filter((one) => holds(text, one.name));
  return named.length > 0 && named.every((one) => one.live) ? { state: "live", names: named.map((one) => one.name) } : { state: "unknown" };
}
