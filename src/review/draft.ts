// Puts a week's review together: moves and data problems from src/metrics,
// reasons from what was logged and said, and sentences that read well even if
// no AI ever sees them. Everything the page needs is complete at this point.
import { and, between, eq, sql } from "drizzle-orm";
import { TOPICS, type Topic } from "../ask/words.ts";
import type { When } from "../ai/times.ts";
import { addDays, instantOf, weekdayOf } from "../core/dates.ts";
import type { Workspace } from "../core/module.ts";
import type { Db } from "../db/index.ts";
import { changes, facts, SAMPLE_PREFIX } from "../db/schema.ts";
import { readHeard, readMoves, readTargets, settingChanges, USUAL_WEEKS, wordsOf, type DataProblem, type Heard, type MetricId, type RealMove, type SettingChange, type Split } from "../metrics/index.ts";
import { reviewId, type Draft, type Finding, type FindingBody, type Reason, type ReviewBody } from "./body.ts";

/** The plan's limit for one week, everything counted. */
export const MOST_FINDINGS = 5;
const PARTS_SHOWN = 8;
/** A change just before the week can still show in it. */
const DAYS_BEFORE = 3;
const QUOTE_DAYS_BEFORE = 14;
const QUOTES_KEPT = 6;

const FUNNEL: readonly string[] = ["leads", "qualified_leads", "sessions", "key_events", "brand_clicks", "non_brand_clicks", "ad_spend", "cost_per_qualified_lead"];
const ADVERSE: readonly Topic[] = ["timing", "price", "objection", "competitor", "missing feature"];
const GOOD: readonly Topic[] = ["reason to buy", "praise"];
/** Only deals that are in the number can speak for it. A drop is made of deals that aren't there. */
const SAID: Partial<Record<MetricId, readonly Topic[]>> = { pushed_deals: ADVERSE, pushed_value: ADVERSE, deals_created: GOOD, deals_created_value: GOOD, won_revenue: GOOD };

const TOPIC_WORDS: Record<Topic, string> = { "reason to buy": "a reason to buy", objection: "an objection", price: "price", competitor: "a competitor", timing: "timing", "missing feature": "a missing feature", praise: "something they like" };
const TOPIC_NEXT: Record<Topic, string> = {
  timing: "Decide when to go back to these customers, and what to send them until then.",
  price: "Decide what to change in how you explain your price.",
  competitor: "Agree on how to answer when a customer names a competitor.",
  "missing feature": "Decide what to tell customers who ask for this, and whether to build it.",
  objection: "Agree on a shared answer to this objection.",
  praise: "Decide where to use what these customers like, such as on the website.",
  "reason to buy": "Decide where to use these reasons, such as on the website.",
};
/** One thing to look at when nothing on record fits. */
const CHECKS: Record<MetricId, string> = {
  leads: "Ask a few of these new contacts how they heard about you, and check the forms on the website.",
  qualified_leads: "Check with sales whether they qualify leads the same way as before.",
  deals_created: "Look at the newest deals with sales, and check whether they were all created on time.",
  deals_created_value: "Look at the largest new deals with sales, and check their amounts.",
  open_pipeline: "Go through the largest open deals with sales, and check their amounts and close dates.",
  pushed_deals: "Ask sales about each pushed deal, and log what the customer said.",
  pushed_value: "Ask sales about each pushed deal, and log what the customer said.",
  won_revenue: "Go through the largest deals with sales, and note what decided them.",
  win_rate: "Go through the deals closed that week with sales, and note what decided them.",
  sessions: "Check in Google Analytics which pages these visits went to, and whether tracking changed.",
  key_events: "Try the main forms on the website, and check whether tracking changed.",
  brand_clicks: "Check whether something put your name in the news or in front of new people.",
  non_brand_clicks: "Check in Search Console which pages and searches moved most.",
  ad_spend: "Check budgets and paused campaigns in each ad account.",
  cost_per_qualified_lead: "Check spend and qualified leads side by side, one campaign at a time.",
};

const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const list = new Intl.ListFormat("en-US");
const onDay = (day: string) => WEEKDAY.format(new Date(`${day}T00:00:00Z`));
/** Titles start with a capital that has no place inside a sentence. */
const inside = (title: string) => title[0]!.toLowerCase() + title.slice(1);
const many = (count: number, one: string, more = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : more}`;

type Change = { id: string; day: string; kind: string; title: string; channel: string | null };
type Context = { db: Db; workspace: Workspace; now: Date };

export async function makeDraft(ctx: Context, run: string, weekStart: string, version: number): Promise<Draft> {
  const { db, workspace } = ctx;
  const moves = await readMoves(ctx, weekStart);
  const { week, sample } = moves;
  const [logged, rivals] = await db.batch([
    db.select({ id: changes.id, day: changes.happenedOn, kind: changes.kind, title: changes.title, channel: changes.channel }).from(changes)
      .where(and(between(changes.happenedOn, addDays(week.from, -DAYS_BEFORE), week.to), sql`(${changes.id} glob ${`${SAMPLE_PREFIX}*`}) = ${sample ? 1 : 0}`)).orderBy(changes.happenedOn, changes.id).limit(50),
    db.select({ id: facts.id, value: facts.valueJson }).from(facts).where(and(eq(facts.type, "competitor"), eq(facts.status, "approved"), eq(facts.audience, "public"))).limit(200),
  ]);
  const settings = (await Promise.all(moves.spendFrom.map((from) => settingChanges(ctx, from, { from: addDays(week.from, -DAYS_BEFORE), to: week.to })))).flat().sort((a, b) => a.day.localeCompare(b.day));
  const names = rivals.filter((row) => row.id.startsWith(SAMPLE_PREFIX) === sample).flatMap(({ value }) => (value && typeof value === "object" && "name" in value && typeof value.name === "string" ? [value.name] : []));
  const [heard, targets] = await Promise.all([readHeard(ctx, week, names, sample), readTargets(ctx, undefined, week.to)]);

  const id = reviewId(run, sample);
  const book = new Book(week);
  const kept = [...moves.problems.map((problem) => ({ problem })), ...moves.moves.map((move) => ({ move })), ...heardItems(heard)].slice(0, MOST_FINDINGS);
  const findings: Finding[] = [];
  for (const [order, item] of kept.entries()) {
    const at = { id: `${id}-${order + 1}`, order };
    findings.push("problem" in item ? aboutProblem(book, at, item.problem) : "move" in item ? aboutMove(book, at, item.move, workspace.currency, logged, settings, await saidAbout(ctx, week, item.move, sample)) : aboutHeard(book, at, item));
  }

  const notes = [
    ...(moves.late.length > 0 ? [`Not final: ${list.format(moves.late)} ${moves.late.length === 1 ? "has" : "have"} sent no new data for more than a day.`] : []),
    ...(moves.notFinal.length > 0 ? [`Not final: ${list.format(moves.notFinal.map((title, i) => (i === 0 ? title : inside(title))))} can still change, so ${moves.notFinal.length === 1 ? "it isn't" : "they aren't"} judged here.`] : []),
    ...(moves.early.length > 0 && moves.compared > 0 ? [`Too early to tell for ${list.format(moves.early.map(inside))}: that takes ${USUAL_WEEKS} whole weeks of history.`] : []),
    ...(moves.more.length > 0 ? [`Also unusual this week, and left out to keep this short: ${list.format(moves.more.map(inside))}.`] : []),
  ];
  const summary = summaryOf(book, findings.map((finding) => finding.body), moves);
  return { id, findings, body: { v: 1, week, version, rev: 0, summary, packet: { facts: book.facts, changes: book.changes }, notes, targets: targets.filter((one) => !one.sample), written: "template", writtenCode: null, sample, slack: null } };
}

/** Gives every number and logged change an ID, and remembers which finding it belongs to. */
class Book {
  readonly facts: ReviewBody["packet"]["facts"] = {};
  readonly changes: ReviewBody["packet"]["changes"] = {};
  /** The first finding that each logged change was given to. */
  readonly firstFor = new Map<string, string>();
  private readonly when: When;
  private readonly weekBefore: When;
  constructor(week: { from: string; to: string }) {
    this.when = { ...week, names: ["this week", "that week"], against: ["week before"] };
    this.weekBefore = { from: addDays(week.from, -7), to: addDays(week.to, -7), names: ["week before"] };
  }
  add(label: string, shown: string, about: string[], more: { direction?: "up" | "down"; before?: true } = {}): string {
    const id = `f${Object.keys(this.facts).length + 1}`;
    this.facts[id] = { label, shown, about, ...(more.direction && { direction: more.direction }), when: more.before ? this.weekBefore : this.when };
    return id;
  }
  /** With `after`, it happened on one of the days after that one, up to `day`. */
  change({ day, title, after = addDays(day, -1) }: Pick<Change, "day" | "title"> & { after?: string }): string {
    const known = Object.keys(this.changes).find((id) => this.changes[id]!.title === title && this.changes[id]!.when!.to === day);
    if (known) return known;
    const id = `c${Object.keys(this.changes).length + 1}`;
    const weekday = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][weekdayOf(day)]!;
    const from = addDays(after, 1);
    const inWeek = day >= this.when.from;
    if (from < day) {
      const names = [...(inWeek ? ["this week", "that week"] : []), ...(from < this.when.from ? ["week before"] : [])];
      this.changes[id] = { on: `between ${onDay(after)} and ${onDay(day)}`, title, when: { from, to: day, event: true, names } };
      return id;
    }
    this.changes[id] = { on: onDay(day), title, when: { from: day, to: day, event: true, names: [weekday, "that day", MONTH.format(new Date(`${day}T00:00:00Z`)).toLowerCase(), ...(inWeek ? ["this week", "that week"] : ["week before"])] } };
    return id;
  }
}
const hold = (id: string) => `{{${id}}}`;
type Place = { id: string; order: number };

function aboutMove(book: Book, { id, order }: Place, move: RealMove, currency: string, logged: readonly Change[], settings: readonly SettingChange[], said: Said | null): Finding {
  const words = wordsOf(move, currency);
  const { title, state } = move;
  const direction = state === "above" ? "up" : "down";
  const name = [title];
  const value = book.add(`${title} this week`, words.value, name, { direction });
  const difference = book.add(`${title}: how far ${state} the usual level`, words.difference, name, { direction });
  const usual = book.add(`${title} in a usual week`, words.usual, name);
  const ids = [value, difference, usual];
  if (move.percent !== null) ids.push(book.add(`${title}: how far ${state} the usual level, in percent`, `${move.percent}%`, name, { direction }));
  const before = words.before === null ? null : book.add(`${title} the week before`, words.before, name, { before: true });
  if (before) ids.push(before);

  const reasons: Reason[] = [];
  const reason = (grade: Reason["grade"], text: string, own: string[], evidence: string[] = []) => {
    ids.push(...own);
    reasons.push({ id: `${id}-r${reasons.length + 1}`, grade, statement: { text, change: own.find((one) => one.startsWith("c")) ?? null, ids: own }, evidence });
  };
  const word = state === "above" ? "rise" : "drop";
  const sits = move.splits.flatMap((split) => {
    if (split.by === "deal") return [];
    const most = split.parts.find((part) => Math.sign(part.difference) === Math.sign(move.difference) && Math.abs(part.difference) >= Math.abs(move.difference) / 2 && !/^No /.test(part.label));
    return most ? [{ by: split.by, part: most }] : [];
  });
  for (const { by, part } of sits.slice(0, 2)) {
    reason("shown", `Most of the ${word} came from ${by === "channel" ? part.label : `the ${by} "${part.label}"`}.`, [book.add(`${title} from ${part.label}: how far ${part.difference > 0 ? "above" : "below"} its usual level`, words.size(part.difference), [title, part.label], { direction: part.difference > 0 ? "up" : "down" })]);
  }
  const deals = move.splits.find((split) => split.by === "deal");
  if (deals && state === "above") {
    const few = mostIn(deals.parts, move.value);
    if (few) {
      reason("shown", `Most of it sits in ${many(few.count, "deal")}: ${words.show(few.value)} of ${words.value}.`, [book.add(`${title}: the few largest deals, how many`, String(few.count), name), book.add(`${title}: the few largest deals, together`, words.show(few.value), name)]);
    }
  }
  const channels = move.splits.find((split) => split.by === "channel");
  const where = sits.length === 0 && channels && channels.by !== "deal" && channels.parts.length > 1 ? `The ${word} is spread over several channels. No channel makes up most of it.` : null;

  if (FUNNEL.includes(move.id)) {
    const moved = (channel: string) => channels !== undefined && channels.by !== "deal" && channels.parts.some((part) =>
      part.label === channel && Math.sign(part.difference) === Math.sign(move.difference) && Math.abs(part.difference) >= Math.abs(move.difference) / 4);
    const fits = logged.filter((change) => ["website", "campaign", "product"].includes(change.kind) && (!change.channel || !channels || moved(change.channel)));
    for (const change of fits.slice(0, 2)) reason("same_time", "That may be related.", [book.change(change)], [change.id]);
    // What someone logged says more, such as why. The campaign's own settings fill in when nobody did. A cost can go either way, so they say nothing about it.
    if (fits.length === 0 && move.id !== "cost_per_qualified_lead") {
      for (const change of settings.filter((one) => one.direction === direction && one.channel !== null && moved(one.channel)).slice(0, 2)) reason("same_time", "That may be related.", [book.change(change)]);
    }
  }
  if (said) {
    reason("said", `${said.companies} of the ${many(said.of, "company", "companies")} behind this mentioned ${TOPIC_WORDS[said.topic]}.`, [book.add(`Companies behind ${inside(title)} that mentioned ${TOPIC_WORDS[said.topic]}`, String(said.companies), name), book.add(`Companies behind ${inside(title)}, all`, String(said.of), name)], said.quotes);
  }

  const change = reasons.find((one) => one.grade === "same_time")?.statement.change;
  const first = change ? book.firstFor.get(change) : undefined;
  if (change && !first) book.firstFor.set(change, title);
  const lead = `${title} came in at ${hold(value)}, ${hold(difference)} ${state} the usual ${hold(usual)}.`;
  return {
    id, metric: move.id, direction, size: move.difference, noiseCheck: NOISE[move.id === "win_rate" || /value|pipeline|revenue|spend|cost/.test(move.id) ? "level" : "count"], reasons,
    body: {
      kind: "move", order, title, lead, where, ids,
      text: `${lead}${before ? ` The week before had ${hold(before)}.` : ""}`,
      next: first ? `Decide this together with ${inside(first)}: the same change was logged for both.` : change ? `Decide whether this should stay as it is: ${hold(change)}.` : said ? TOPIC_NEXT[said.topic] : CHECKS[move.id],
      number: words.value, usual: words.usual, before: words.before, change: `${words.difference}${move.percent === null ? "" : ` (${move.percent}%)`} ${state}`,
      splits: move.splits.map((split) => showSplit(split, move, words)),
    },
  };
}
const NOISE = { count: "At least 20% and five away from usual, and unlikely to be luck.", level: "More than three typical deviations away from the usual level." };

/** The fewest deals that make up more than half, if that is three or fewer. */
function mostIn(parts: readonly { id: string | null; count: number; value: number }[], whole: number): { count: number; value: number } | null {
  const named = parts.filter((part) => part.id !== null);
  if (named.length < 2 && parts.length < 2) return null;
  let value = 0;
  for (const [i, part] of named.slice(0, 3).entries()) {
    value += part.value;
    if (value > whole / 2) return i + 1 < named.length || parts.length > named.length ? { count: i + 1, value } : null;
  }
  return null;
}

/** Small parts are added up into one line, so the table still adds up to the whole. */
function showSplit(split: Split, move: RealMove, words: ReturnType<typeof wordsOf>): FindingBody["splits"][number] {
  const signed = (value: number) => `${value > 0 ? "+" : value < 0 ? "-" : ""}${words.size(value)}`;
  if (split.by === "deal") {
    const total = { label: "All", deal: null, value: words.value, usual: null, difference: null };
    return { by: "deal", total, parts: split.parts.map((part) => ({ label: part.id ? "" : `${many(part.count, "other deal")}`, deal: part.id, value: words.show(part.value), usual: null, difference: null })) };
  }
  const shown = split.parts.length > PARTS_SHOWN ? split.parts.slice(0, PARTS_SHOWN - 1) : split.parts;
  const rest = split.parts.slice(shown.length);
  const sum = (key: "value" | "usual" | "difference") => rest.reduce((all, part) => all + part[key], 0);
  const rows = [...shown, ...(rest.length > 0 ? [{ label: `${rest.length} others`, value: sum("value"), usual: sum("usual"), difference: sum("difference") }] : [])];
  const row = (part: { label: string; value: number; usual: number; difference: number }) => ({ label: part.label, deal: null, value: words.show(part.value), usual: words.show(part.usual), difference: signed(part.difference) });
  return { by: split.by, parts: rows.map(row), total: row({ ...move, label: "All" }) };
}

function aboutProblem(book: Book, { id, order }: Place, problem: DataProblem): Finding {
  const titles = list.format([...problem.titles.slice(0, 4), ...(problem.titles.length > 4 ? ["others"] : [])].map((title) => inside(title)));
  const ids: string[] = [];
  const add = (label: string, shown: string) => { const one = book.add(label, shown, problem.titles); ids.push(one); return hold(one); };
  const [text, next] = (() => {
    if (problem.kind === "import") {
      const count = add("Contacts added by an import this week", problem.count!.toLocaleString("en-US"));
      return problem.counted
        ? [`An import added ${count} contacts this week, and your definition counts them. So ${titles} can't be compared with a usual week.`, "Decide whether imported contacts should count as new leads, and set that in the definition."]
        : [`An import added ${count} contacts this week. That is a data problem and says nothing about demand, so ${titles} can't be judged this week.`, "Check that this import was meant to happen. The number can be judged again next week."];
    }
    if (problem.kind === "sync") {
      return [`The last sync of ${problem.source} failed${problem.on ? `, and its newest data is from ${add(`Last good sync of ${problem.source}`, onDay(problem.on))}` : ""}. These numbers can't be trusted yet: ${titles}.`, `Open Connections, get ${problem.source} working again, and then make this review again.`];
    }
    return [`The definition behind ${titles} changed on ${add("Day the definition changed", onDay(problem.on!))}. That is a data problem until someone has checked it.`, "Check the new definition on the Brain page. If it is right, the number can be judged again next week."];
  })();
  return { id, metric: problem.metrics[0]!, direction: "flat", size: 0, noiseCheck: "Data problem, so nothing was compared.", reasons: [], body: { kind: "problem", order, title: `Data problem: ${titles}`, text, next, number: problem.kind === "import" ? many(problem.count!, "imported contact") : null, usual: null, before: null, change: null, where: null, splits: [], lead: text!, ids } };
}

type HeardItem = { topic: Heard["topics"][number] } | { loud: Heard["loud"][number] };
const heardItems = ({ topics, loud }: Heard): HeardItem[] => [...topics.map((topic) => ({ topic })), ...loud.map((one) => ({ loud: one }))];

function aboutHeard(book: Book, { id, order }: Place, item: HeardItem): Finding {
  const base = { kind: "heard" as const, order, before: null, change: null, where: null, splits: [] };
  if ("loud" in item) {
    const { name, mentions } = item.loud;
    const count = book.add(`Times ${name} was mentioned in calls this week`, mentions.toLocaleString("en-US"), [name]);
    const lead = `${name} came up ${hold(count)} times in calls this week, and always with the same company.`;
    return {
      id, metric: "heard", direction: "flat", size: mentions, noiseCheck: "All of it comes from one company, so it isn't a trend.", reasons: [],
      body: { ...base, lead, title: `Not a trend: ${name}`, number: `${mentions} mentions`, usual: null, ids: [count], text: `${lead} That is not a trend.`, next: `No action is needed. Look again if other companies bring up ${name}.` },
    };
  }
  const { topic, companies, usual, quotes } = item.topic;
  const known = topic as Topic;
  const says = Object.hasOwn(TOPIC_WORDS, topic) ? TOPIC_WORDS[known] : topic;
  const [count, typical] = [book.add(`Companies that mentioned ${says} in calls this week`, String(companies), [says]), book.add(`Companies that mention ${says} in a usual week`, String(usual), [says])];
  const lead = `${hold(count)} companies mentioned ${says} in calls this week.`;
  return {
    id, metric: "heard", direction: "up", size: companies - usual, noiseCheck: "At least four companies, and twice as many as in a usual week.",
    reasons: [{ id: `${id}-r1`, grade: "said", statement: { text: `${many(companies, "company", "companies")} mentioned ${says} this week.`, change: null, ids: [count] }, evidence: quotes.slice(0, QUOTES_KEPT) }],
    body: { ...base, lead, title: `Heard on calls: ${says}`, number: many(companies, "company", "companies"), usual: String(usual), ids: [count, typical], text: `${lead} In a usual week it is ${hold(typical)}.`, next: TOPIC_NEXT[known] ?? "Read the quotes, and decide what to do about them." },
  };
}

type Said = { topic: Topic; companies: number; of: number; quotes: string[] };
/** What the companies behind a move said around that time. It takes at least two of them, and a third of all, or the words are about something else. */
async function saidAbout({ db, workspace }: Context, week: { from: string; to: string }, move: RealMove, sample: boolean): Promise<Said | null> {
  const topics = SAID[move.id];
  if (!topics || move.state !== "above" || move.rows.length === 0) return null;
  const from = addDays(week.from, -QUOTE_DAYS_BEFORE);
  const [start, end] = [instantOf(from, "00:00", workspace.timeZone), instantOf(addDays(week.to, 1), "00:00", workspace.timeZone)].map((at) => at.getTime());
  const [behind, rows] = await Promise.all([
    db.all<{ n: number }>(sql`select count(distinct company_id) as n from deals where id in (select value from json_each(${JSON.stringify(move.rows)}))`),
    db.all<{ id: string; topic: Topic; company: string }>(sql`
      select q.id, q.topic, q.company_id as company from quotes q left join utterances u on u.id = q.utterance_id left join calls c on c.id = coalesce(u.call_id, q.call_id)
      where q.company_id in (select company_id from deals where id in (select value from json_each(${JSON.stringify(move.rows)}))) and (q.id glob ${`${SAMPLE_PREFIX}*`}) = ${sample ? 1 : 0}
        and q.topic in (select value from json_each(${JSON.stringify(topics)})) and coalesce(c.consent_confirmed, 1) = 1 and coalesce(u.is_customer, 1) = 1
        and case when c.id is null then q.said_on between ${from} and ${week.to} else c.started_at >= ${start} and c.started_at < ${end} end
      order by coalesce(c.started_at, 0) desc, q.id limit 500`),
  ]);
  const of = behind[0]?.n ?? 0;
  const best = TOPICS.filter((topic) => topics.includes(topic)).map((topic) => ({ topic, by: new Map(rows.filter((row) => row.topic === topic).map((row) => [row.company, row.id])) })).sort((a, b) => b.by.size - a.by.size)[0];
  if (!best || best.by.size < 2 || best.by.size * 3 < of) return null;
  return { topic: best.topic, companies: best.by.size, of, quotes: [...best.by.values()].slice(0, QUOTES_KEPT) };
}

/** One sentence for each thing found. Also used after a person takes a finding out. */
export function leadsOf(findings: readonly FindingBody[]): string {
  const about = (kind: FindingBody["kind"]) => findings.filter((finding) => finding.kind === kind);
  const [first, ...others] = about("move");
  return [
    ...(first ? [first.lead] : []),
    ...(others.length > 0 ? [`${list.format(others.map(({ title }, i) => (i === 0 ? title : inside(title))))} moved too.`] : []),
    ...[...about("problem").slice(0, 2), ...about("heard")].map((finding) => finding.lead),
  ].slice(0, 4).join(" ");
}

function summaryOf(book: Book, findings: readonly FindingBody[], moves: { ordinary: number; compared: number; known: number; early: string[]; notFinal: string[] }): string {
  const lines = findings.length > 0 ? [leadsOf(findings)] : [];
  const first = findings.some((finding) => finding.kind === "move");
  if (!first && moves.compared > 0) {
    const count = book.add("Numbers that could be compared this week", String(moves.ordinary), []);
    lines.push(moves.ordinary === 1 ? "The number we could compare is close to its usual level." : `All ${hold(count)} numbers we could compare are close to their usual level.`);
  }
  if (lines.length > 0) return lines.join(" ");
  if (moves.known === 0) return "There are no numbers for this week.";
  if (moves.early.length > 0) return `It is too early to tell. That takes ${hold(book.add("Whole weeks of history that a comparison takes", String(USUAL_WEEKS), []))} whole weeks of history.`;
  return "We can't say yet what moved, because the data for this week is late or not all here.";
}
