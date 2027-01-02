// Goes through a waiting upload twice, a few parts at a time: once to see how
// its dates and numbers are written and which rows repeat, and once to turn the
// rows into finished pages of records. A sync then reads one page per step.
import { addDays, localDay, weekStart } from "../../core/dates.ts";
import { AppError } from "../../core/errors.ts";
import type { Workspace } from "../../core/module.ts";
import { isKnownTopic, topicWord, TOPIC_TIMES } from "../tickets.ts";
import { addUp, chooseWeek, SEARCH_WEEKS } from "../searches.ts";
import type { Upload } from "../tools.ts";
import { countForgotten, leaveOutForgotten } from "../../your-data/forgotten.ts";
import { SIGNUP_STEPS } from "../types.ts";
import type { ContactRecord, DayRecord, SearchRecord, SettingRecord, Skipped, TableObject, ToolKind } from "../types.ts";
import { convertRow, FORGOTTEN, readId, type Problem, type SearchSeen, type Setting, type SettingSeen } from "./convert.ts";
import { clearPages, find, load, save, saver, type Waiting } from "./store.ts";
import type { Period, Row } from "./table.ts";
import { dateReader, type DateReader, isDayFirst, numberStyle, readCurrency } from "./values.ts";

export const PAGE_RECORDS = 500;
const LISTED = 500;
const DATES = ["day", "lastDay", "createdAt", "qualifiedAt", "closeDate", "contractStartsOn", "renewsOn", "signedUpAt", "lastSeenAt", "openedAt", "closedAt", "startedOn", "endedOn", "billedOn", ...SIGNUP_STEPS];
/** A report whose newest day is older than this says little about what its campaigns are set to today. */
const OLD_REPORT_DAYS = 8;
const NUMBERS = ["amount", "spend", "budget", "sessions", "keyEvents", "clicks", "leads", "impressions", "position", "sites", "sent", "delivered", "bounced", "replies", "unsubscribes", "complaints", "opens", "billed", "paid"];

/** Only the matched cells. The rest of the row is dropped as soon as a part is read. */
type Matched = { n: number; values: Record<string, string>; fault?: Row["fault"]; total?: true };

/** Where each of our columns comes from: `match` names a column of the file, `fixed` holds one value for every row. */
export type Match = { match: Record<string, string>; fixed: Record<string, string> };
const filled = (values: Record<string, string>) => Object.fromEntries(Object.entries(values).map(([name, value]) => [name, value.trim()]).filter(([, value]) => value !== ""));

/** Refuses a match that names a column the file doesn't have, or leaves out one we need. */
export function checkMatch(upload: Upload, columns: readonly string[], match: Record<string, string>, typed: Record<string, string> = {}): Match {
  const fields: Record<string, string> = {};
  const clean: Match = { match: {}, fixed: filled(typed) };
  for (const name of Object.keys(clean.fixed)) {
    if (!upload.columns.some((column) => column.name === name && column.perFile)) fields[name] = "This can't be the same for the whole file. Pick a column.";
  }
  for (const { name, required, ifMissing } of upload.columns) {
    const theirs = Object.hasOwn(match, name) ? match[name]! : "";
    const isFixed = Object.hasOwn(clean.fixed, name);
    if (fields[name]) continue;
    if (theirs === "") {
      if (required && !isFixed) fields[name] = `Pick the column that holds this.${ifMissing ? ` ${ifMissing}` : ""}`;
    } else if (isFixed) fields[name] = "Pick a column, or one answer for the whole file, but not both.";
    else if (!columns.includes(theirs)) fields[name] = "The file has no column with this name. Pick one from the list.";
    else clean.match[name] = theirs;
  }
  if (upload.object === "tickets" && !["domain", "email", "companyName"].some((name) => clean.match[name])) fields.domain ??= "Pick the column for this, for the customer's email or for the company name. Without one, no ticket finds its company.";
  if (Object.keys(fields).length > 0) throw new AppError("upload_match", fields);
  return clean;
}

async function* readRows(env: Env, sourceId: string, fileId: string, waiting: Waiting, { match, fixed }: Match): AsyncGenerator<Matched> {
  const places = Object.entries(match).map(([name, theirs]) => [name, waiting.columns.indexOf(theirs)] as const);
  const readPart = async (index: number): Promise<Matched[]> => (await load(env, sourceId, fileId, `part-${index}`))
    .map(({ cells, ...row }) => ({ ...row, values: { ...fixed, ...Object.fromEntries(places.map(([name, at]) => [name, cells[at] ?? ""])) } }));
  for (let at = 0; at < waiting.parts; at += 4) {
    const parts = await Promise.all(Array.from({ length: Math.min(4, waiting.parts - at) }, (_, i) => readPart(at + i)));
    for (const part of parts) yield* part;
  }
}

/**
 * LinkedIn's report by month, or for all days at once, looks like the one by day, but each row stands for many days. Then
 * every date is the first day of the report or of a month. A report for two days is let through, because one that ends at
 * midnight names the day after its last one.
 */
const seemsLonger = (days: ReadonlySet<string>, { from, to }: Period) => to > addDays(from, 1) && days.size > 0 && [...days].every((day) => day === from || day.endsWith("-01"));
const LONGER = "The report covers more days than there are dates in this column: each row seems to stand for a whole month or for all days, and its spend would land on one day. In LinkedIn Campaign Manager, press Export, choose Daily at Time breakdown, and upload that file. If there were ads on these days only, export just these days.";

type Seen = { lastRow: Map<string, number>; /** The topics of tickets that count as a category. */ topics: ReadonlySet<string> };
/** Refuses a column that is written another way than we would read it. Returns the last row of each record ID. */
async function lookThrough(rows: AsyncIterable<Matched>, match: Record<string, string>, dayOf: DateReader["day"], period?: Period): Promise<Seen> {
  const fields: Record<string, string> = {};
  const unclear = new Map<string, number>();
  const settled = new Set<string>();
  const days = new Set<string>();
  const lastRow = new Map<string, number>();
  const topics = new Map<string, number>();
  const dates = DATES.filter((name) => name in match);
  const numbers = NUMBERS.filter((name) => name in match);
  for await (const { n, values, fault } of rows) {
    if (fault) continue;
    for (const name of dates) {
      if (isDayFirst(values[name]!)) fields[name] ??= `Row ${n} has the day before the month, as in 25/12/2026. Groundroot reads the month first, so other dates here would come out wrong. Export the file with dates such as 2026-12-25.`;
    }
    for (const name of numbers) {
      const style = numberStyle(values[name]!);
      if (style === "comma") fields[name] ??= `Row ${n} uses a comma for decimals, as in 12.400,00. Export the file with numbers such as 12,400.00.`;
      else if (style === "either" && !unclear.has(name)) unclear.set(name, n);
      else if (style === "point") settled.add(name);
    }
    if (values.externalId) lastRow.set(values.externalId, n);
    const topic = values.topic ? topicWord(values.topic) : null;
    if (topic) topics.set(topic, (topics.get(topic) ?? 0) + 1);
    if (period && values.day) { const day = dayOf(values.day); if ("value" in day) days.add(day.value); }
  }
  for (const [name, n] of unclear) if (!settled.has(name)) fields[name] ??= `Row ${n} could mean twelve or twelve thousand, as 12.400 does. Export the file with numbers such as 12,400.00.`;
  if (period && !match.lastDay && seemsLonger(days, period)) fields.day ??= LONGER;
  if (Object.keys(fields).length > 0) throw new AppError("upload_unclear", fields);
  return { lastRow, topics: new Set([...topics].filter(([word, times]) => times >= TOPIC_TIMES || isKnownTopic(word)).map(([word]) => word)) };
}

/** What the owner sees about rows that didn't come in, or came in incomplete. Never a value from the file. */
class Report {
  private readonly rejected: Skipped[] = [];
  private readonly notes: Skipped[] = [];
  private total = 0;
  first: Problem | undefined;
  constructor(private readonly upload: Upload) {}
  private line(n: number, { column, why }: Problem): Skipped {
    const label = this.upload.columns.find(({ name }) => name === column)?.label;
    return { ref: `Row ${n}`, why: label ? `${label}: ${why}.` : why };
  }
  reject(n: number, problem: Problem): Skipped {
    const line = this.line(n, problem);
    this.first ??= problem;
    this.total++;
    if (this.rejected.length < LISTED) this.rejected.push(line);
    return line;
  }
  note(n: number, problem: Problem): void {
    this.total++;
    if (this.notes.length < LISTED) this.notes.push(this.line(n, problem));
  }
  result() {
    const rows = [...this.rejected, ...this.notes].slice(0, LISTED);
    return { rows, more: this.total - rows.length };
  }
}

type Source = { id: string; kind: ToolKind };
type Import = { fileId: string; object: TableObject; upload: Upload; match: Record<string, string>; fixed?: Record<string, string>; workspace: Workspace; now: Date };

/** Writes the finished pages. Repeating it writes the same ones again. */
export async function importUpload(env: Env, source: Source, { fileId, object, upload, match: wanted, fixed: typed = {}, workspace, now }: Import): Promise<Match> {
  const waiting = await find(env, source.id, fileId, "waiting");
  if (!waiting) {
    // Imported before, and the answer got lost on its way. The same match gives the same pages.
    const ready = await load(env, source.id, fileId, "ready");
    const same = sameValues(ready.match, wanted) && sameValues(ready.fixed, filled(typed));
    if (ready.object !== object || !same) throw new AppError("upload_gone");
    return { match: ready.match, fixed: ready.fixed };
  }
  if (waiting.object !== object) throw new AppError("upload_wrong_kind");
  const from = checkMatch(upload, waiting.columns, wanted, typed);
  const { match } = from;
  const dates = dateReader(workspace.timeZone);
  const { lastRow, topics } = await lookThrough(readRows(env, source.id, fileId, waiting, from), match, dates.day, source.kind === "ad_spend" ? waiting.period : undefined);

  const today = localDay(now, workspace.timeZone);
  const setting: Setting = { kind: source.kind, upload, dates, currency: workspace.currency, today, weekStartsOn: workspace.weekStartsOn, topics, headingCurrency: headingCurrencies(match) };
  const report = new Report(upload);
  const saving = saver();
  const totals = new Map<string, number>();
  /** How many rows each email has, and how many of them have each number. */
  const sends = new Map<string, number>(), given = new Map<string, number>();
  const settings = new Map<string, SettingSeen>();
  const searches = new Map<string, SearchSeen[]>();
  const forgotten = await countForgotten(env);
  let pages = 0;
  let used = 0;
  let records: unknown[] = [];
  /** The row each of these records came from. */
  let numbersOf: number[] = [];
  let skipped: Skipped[] = [];
  const flush = async (last: { settings?: SettingRecord[] } = {}) => {
    const [page, numbers] = [{ records, skipped, ...last }, numbersOf];
    [records, skipped, numbersOf] = [[], [], []];
    if (object === "contacts") {
      const kept = new Set<unknown>(await leaveOutForgotten(env, source.kind, page.records as ContactRecord[]));
      page.records.forEach((record, i) => { if (!kept.has(record)) report.note(numbers[i]!, { column: null, why: FORGOTTEN }); });
      page.records = [...kept];
    }
    await saving.add(save(env, source.id, fileId, `page-${pages++}`, page));
  };
  const add = async (record: unknown, n = 0) => {
    records.push(record);
    numbersOf.push(n);
    used++;
    if (records.length + skipped.length >= PAGE_RECORDS) await flush();
  };
  try {
    for await (const row of readRows(env, source.id, fileId, waiting, from)) {
      const id = row.values.externalId;
      const last = id && !row.fault && "value" in readId(id) ? lastRow.get(id)! : row.n;
      if (last !== row.n) {
        report.note(row.n, { column: null, why: `The same record comes again in row ${last}, and the last one counts.` });
        continue;
      }
      const { result, notes } = convertRow(object, row, setting);
      for (const note of notes) report.note(row.n, note);
      if ("search" in result) { const week = searches.get(result.search.weekStart) ?? []; week.push(result.search); searches.set(result.search.weekStart, week); }
      else if ("record" in result) await add(result.record, row.n);
      else if ("note" in result) report.note(row.n, result.note);
      else if ("problem" in result) {
        skipped.push(report.reject(row.n, result.problem));
        if (records.length + skipped.length >= PAGE_RECORDS) await flush();
      } else {
        // An export split further than we need, such as by device or by ad, has
        // several rows for one of our numbers. Each is a part of it, so they add up.
        for (const { value, ...key } of result.days) {
          const text = JSON.stringify([key.day, key.source, key.metric, key.dimensions]);
          totals.set(text, (totals.get(text) ?? 0) + value);
          if (source.kind === "email_files") given.set(text, (given.get(text) ?? 0) + 1);
        }
        const [first] = result.days;
        if (first) sends.set(emailOf(first), (sends.get(emailOf(first)) ?? 0) + 1);
        if (result.setting) noteSetting(settings, result.setting);
      }
    }
    for (const [text, value] of totals) {
      const [day, origin, metric, dimensions] = JSON.parse(text) as [string, string, string, Record<string, string>];
      // Clicks of one half of an email, over what was delivered of both, would be a rate that is too low.
      if (source.kind === "email_files" && given.get(text)! < sends.get(emailOf({ day, source: origin, dimensions }))!) continue;
      // Search Console changes its last three days, people click on an email for some days, and today isn't over.
      const isFinal = source.kind === "search_console" || source.kind === "email_files" ? addDays(day, 3) <= today : day < today;
      await add({ day, source: origin, metric, dimensions, value: Math.round(value * 1e6) / 1e6, isFinal } satisfies DayRecord);
    }
    for (const record of weeksOf(searches, addDays(weekStart(today, workspace.weekStartsOn), -7 * SEARCH_WEEKS))) await add(record);
    if (records.length + skipped.length > 0) await flush();
    // A report by day repeats what a campaign is set to when the report is made, on every row. So it counts for today only, and not if the report is an old one.
    const recent = [...settings.values()].some(({ day }) => day >= addDays(today, -OLD_REPORT_DAYS));
    const set = (recent ? [...settings.values()] : []).map(({ source: origin, campaign, status, budget }) => ({ day: today, source: origin, campaignId: campaign.slice(0, 200), name: campaign, status, budget: budget?.amount ?? null, currency: budget?.currency ?? null }));
    for (let i = 0; i < set.length; i += PAGE_RECORDS) await flush({ settings: set.slice(i, i + PAGE_RECORDS) });
  } finally {
    await saving.settle();
  }
  if (used === 0) throw new AppError("upload_nothing_usable", report.first?.column ? { [report.first.column]: sentence(report.first.why) } : undefined);
  if ((await countForgotten(env)) !== forgotten) {
    await clearPages(env, source.id, fileId);
    throw new AppError("upload_again");
  }
  await save(env, source.id, fileId, "rejected", report.result());
  await save(env, source.id, fileId, "ready", { object, ...from, pages });
  return from;
}

const emailOf = ({ day, source, dimensions }: Pick<DayRecord, "day" | "source" | "dimensions">): string => JSON.stringify([day, source, dimensions]);

/** What a rankings file says about each week. Rows with a page and a search also make up the totals of both, unless the file has totals of its own. */
function* weeksOf(searches: ReadonlyMap<string, readonly SearchSeen[]>, first: string): Generator<SearchRecord> {
  for (const [week, seen] of searches) {
    if (week < first) continue;
    const brand = new Set(seen.filter((row) => row.isBrand).map((row) => row.query));
    const pairs = seen.filter((row) => row.page && row.query);
    const own = (kind: "page" | "query") => { const totals = seen.filter((row) => row[kind] && !(row.page && row.query)); return addUp(totals.length > 0 ? totals : pairs.map((row) => ({ ...row, page: "", query: "", [kind]: row[kind] }))); };
    for (const row of chooseWeek(own("page"), own("query"), addUp(pairs))) yield { ...row, weekStart: week, isBrand: brand.has(row.query), isFinal: true };
  }
}

/** The row of the newest day speaks for the campaign. If two rows of that day disagree, as those of two ad sets do, neither does. */
function noteSetting(settings: Map<string, SettingSeen>, one: SettingSeen): void {
  const key = JSON.stringify([one.source, one.campaign]);
  const known = settings.get(key);
  if (!known || known.day < one.day) settings.set(key, one);
  else if (known.day === one.day) {
    const sameBudget = known.budget?.amount === one.budget?.amount && known.budget?.currency === one.budget?.currency;
    settings.set(key, { ...known, status: known.status === one.status ? known.status : null, budget: sameBudget ? known.budget : null });
  }
}

/** An empty value means the same as none. */
const sameValues = (a: Record<string, string>, b: Record<string, string>) => [...Object.keys(a), ...Object.keys(b)].every((name) => (a[name] ?? "") === (b[name] ?? ""));

const sentence = (why: string) => `${why[0]!.toUpperCase()}${why.slice(1)}.`;

function headingCurrencies(match: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(match).flatMap(([name, theirs]) => {
    const code = readCurrency(/\(([A-Z]{3})\)$/.exec(theirs)?.[1] ?? "");
    return "value" in code ? [[name, code.value]] : [];
  }));
}
