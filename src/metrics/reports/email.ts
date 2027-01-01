// The Email report: what came of the emails you sent, one by one and week by
// week, and what it led to in the CRM. The numbers of an email come from a file
// of the tool that sent it. Leads and deals come from the CRM. Opens are only a
// note, because mail programs open emails by themselves.
import { like, notLike } from "drizzle-orm";
import { channelOf, mailName } from "../../connectors/channels.ts";
import { addDays, formatDay, localDay } from "../../core/dates.ts";
import { AppError } from "../../core/errors.ts";
import { campaigns, SAMPLE_PREFIX } from "../../db/schema.ts";
import { compared, expected, TREND_WEEKS } from "../board.ts";
import { finder } from "../campaigns.ts";
import { dayRows, firstLead } from "../days.ts";
import { inWords, lookFirst, rateOf, readSends, shareOf, total, whenSent, type EmailPart, type Send } from "../emails.ts";
import { formatValue } from "../format.ts";
import { newPeople, peopleRows, type PeopleSum } from "../people.ts";
import { spanOf, weeksUpTo } from "../periods.ts";
import { prepare, readAll } from "../read.ts";
import { page, numbered, readCursor, ROWS_AT_ONCE } from "../rows.ts";
import { coverage, halfSample, isLate, lastOkOf, pickSources, tooFew, type Coverage, type Picked } from "../sources.ts";
import { standoutsOf } from "../standouts.ts";
import { USUAL_WEEKS } from "../usual.ts";
import type { MetricsContext, MetricValue, Period, RowPage } from "../types.ts";
import { HALF, mainOf, notesOf, numberOf, oldest, trendOf, whole, windows, type Opens, type Report, type ReportCard, type ReportRow, type ReportTable } from "./shape.ts";
import { wordsOf, type OwnId } from "./words.ts";

const IDS = ["email_click_rate", "email_reply_rate", "email_delivered", "email_arrived_rate", "email_unsubscribe_rate", "email_people"] as const;
type Id = (typeof IDS)[number];
const SHOWS = [...IDS, "email_clicks", "email_replies"] as const;
type Show = (typeof SHOWS)[number];
export const isEmail = (id: string): id is Show => (SHOWS as readonly string[]).includes(id);
/** The most important one first. */
const ORDER: Id[] = ["email_click_rate", "email_reply_rate", "email_people", "email_unsubscribe_rate", "email_arrived_rate", "email_delivered"];
const RATES: Partial<Record<Show, [part: EmailPart, of: "delivered" | "sent"]>> = { email_click_rate: ["clicks", "delivered"], email_reply_rate: ["replies", "delivered"], email_unsubscribe_rate: ["unsubscribes", "delivered"], email_arrived_rate: ["delivered", "sent"] };
const COUNTS: Partial<Record<Show, EmailPart>> = { email_delivered: "delivered", email_clicks: "clicks", email_replies: "replies" };
/** What is usual for your emails comes from these weeks. */
const LOOK_BACK_WEEKS = 26;
const SHOWN = 20;
/** The CRM's own numbers that this report shows for the channel Email. */
export const CRM = ["qualified_leads", "deals_created", "won_revenue"] as const;
const EMAIL = "Email";

type Plan = { name: string; linkTag: string | null; matchRules: string[] | null };
const plansFor = ({ db }: MetricsContext, source: Picked): Promise<Plan[]> =>
  db.select({ name: campaigns.name, linkTag: campaigns.linkTag, matchRules: campaigns.matchRules }).from(campaigns).where((source.route === "sample" ? like : notLike)(campaigns.id, `${SAMPLE_PREFIX}%`)).orderBy(campaigns.id);

/** As in the Paid media report: the plan's name if there is one, and spaces, dashes and capitals make no difference. So an email and the leads from its links are one row. */
function namesOf(plans: readonly Plan[], labels: readonly string[]): (label: string) => string {
  const find = finder(plans), key = finder([...new Set(labels)].filter(Boolean).sort().map((label) => ({ name: label, linkTag: null })));
  return (label) => (label === "" ? "" : find(label)?.name ?? key(label)?.name ?? label);
}
const fromEmail = (people: readonly PeopleSum[]) => people.filter((one) => channelOf(one.channel) === EMAIL);
const within = (sends: readonly Send[], { from, to }: Period) => sends.filter((one) => one.day >= from && one.day <= to);
const headcount = (people: readonly PeopleSum[]) => people.reduce((sum, one) => sum + one.people, 0);

export async function email(ctx: MetricsContext): Promise<Report> {
  const { workspace: { timeZone, currency } } = ctx;
  const { period, before } = windows(ctx);
  const usual = weeksUpTo(addDays(period.from, -7), USUAL_WEEKS), weeks = weeksUpTo(addDays(period.to, -6), TREND_WEEKS);
  const periods = [period, before, ...usual, ...weeks], spans = periods.map((one) => spanOf(one, timeZone));
  const [setup, picked, words] = await Promise.all([prepare(ctx, ["leads", ...CRM]), pickSources(ctx, ["emails"]), wordsOf(ctx, IDS)]);
  const source = picked.sources.emails, crm = setup.sources.leads;
  const half = halfSample({ ...setup.sources, emails: source }, ["emails", "leads"]), halfDeals = halfSample({ ...setup.sources, emails: source }, ["emails", "deals"]);
  const [sends, plans, people, first, deals] = await Promise.all([
    source ? readSends(ctx, source, { from: addDays(period.to, 1 - 7 * LOOK_BACK_WEEKS), to: period.to }) : [],
    source ? plansFor(ctx, source) : [],
    source && crm && !half ? newPeople(ctx, { sourceId: crm.id, imports: setup.definitions.settings.countImports }, spans) : [],
    crm ? firstLead(ctx, crm.id) : null,
    source ? readAll(ctx, setup, CRM, [period, before]) : null,
  ]);
  const mine = fromEmail(people), sent = periods.map((one) => within(sends, one));
  const covers = periods.map((one, i) => {
    const leads = coverage(ctx, "leads", crm, one, spans[i]!, setup.without.leads);
    return { emails: coverage(ctx, "emails", source, one, spans[i]!, picked.without.emails), leads: half ? NOT_HALF : first !== null && spans[i]!.to <= first ? { ...leads, known: false } : leads };
  });
  const cover = (id: Id, i: number): Coverage => {
    const { emails, leads } = covers[i]!;
    if (id === "email_people") return source ? leads : emails;
    return emails;
  };
  const value = (id: Id, i: number): number | null => {
    if (!cover(id, i).known) return null;
    if (id === "email_people") return source ? headcount(mine.filter((one) => one.i === i)) : null;
    const rate = RATES[id];
    // No email in a week is zero emails, and no rate at all.
    return rate ? rateOf(shareOf(sent[i]!, ...rate)) : sent[i]!.length === 0 ? 0 : total(sent[i]!, "delivered");
  };
  const complete = (id: Id, i: number) => cover(id, i).complete && (id === "email_people" || !sent[i]!.some((one) => one.unsettled > 0));

  const has = (part: EmailPart) => sends.some((one) => one[part] !== null);
  const cards = words.map((definition): ReportCard => {
    const id = definition.id as Id, now = value(id, 0), sources = (id === "email_people" ? [source, crm] : [source]).filter((one) => one !== undefined), asOf = lastOkOf(sources);
    const isRate = id in RATES, part = RATES[id]?.[0];
    const why = now !== null || !source || !covers[0]!.emails.known || id === "email_people" ? []
      : [sent[0]!.length === 0 ? "No email was sent in these days." : !has("delivered") ? MATCH("Delivered or Bounced") : part && !has(part) ? MATCH({ clicks: "People who clicked", replies: "People who replied", unsubscribes: "Unsubscribed" }[part as "clicks"] ?? "Delivered") : "The emails of these days don't have it."];
    const settling = id !== "email_people" && now !== null && sent[0]!.some((one) => one.unsettled > 0) ? ["The newest emails are less than three days old in the file, so more people can still click. Upload a newer file later."] : [];
    const card = {
      definition, period, currency: null, value: now, parts: [], against: [], asOf: asOf === null ? null : new Date(asOf).toISOString(), late: sources.some((one) => isLate(one, ctx.now)), sample: half && source?.route === "sample",
      complete: complete(id, 0), notes: [...new Set([...why, ...settling, ...cover(id, 0).notes])],
      trend: weeks.map((week, n) => { const i = 2 + USUAL_WEEKS + n; return { weekStart: week.from, value: value(id, i), complete: complete(id, i), definitionVersion: definition.version }; }),
    };
    const past = usual.map((_, n) => value(id, 2 + n)), gaps = past.filter((one) => one === null).length;
    // Whoever sends one email a month has no usual week, however long the history is.
    const few = id === "email_people" ? tooFew(setup.sources, ["leads"]) : isRate && gaps > 0 && source?.firstDay && source.firstDay <= usual[0]!.to ? `That takes an email in each of the eight weeks before, and ${gaps} of them had none.` : null;
    // How much someone sends is their own choice. A week with the newsletter in it isn't news.
    const comparison = id === "email_delivered" && now !== null ? { state: "unknown" as const, usual: null, say: "How many you send is up to you, so it isn't compared." } : compared(card, true, past, few, isRate);
    return { ...card, comparison, expected: expected({ ...card, comparison }, isRate) };
  });
  const card = (id: Id) => cards.find((one) => one.definition.id === id)!;
  // A tool for cold email often knows replies and no clicks.
  const main: Id = !has("clicks") && has("replies") ? "email_reply_rate" : "email_click_rate";
  const ids: Id[] = [main, "email_people", "email_delivered", "email_arrived_rate", "email_unsubscribe_rate"], shown = ids.map(card);
  const standouts = standoutsOf(shown, ORDER), nothing = ids.every((id) => card(id).value === null);

  const nameOf = namesOf(plans, [...sends.map((one) => one.name), ...mine.map((one) => one.campaign)]);
  const look = covers[0]!.emails.known ? lookFirst(sends, period, nameOf) : null;
  const leadsKnown = card("email_people").value !== null, opened = rateOf(shareOf(sent[0]!, "opens"));
  const trend = card(main);
  const sentence = mainOf(trend, standouts, period);
  return {
    report: "email", period, before, currency, main: look ? `${sentence} ${inWords(look)}` : sentence,
    numbers: ids.map((id) => numberOf(card(id), complete(id, 1) ? value(id, 1) : null)),
    trend: trend.trend.some((point) => point.value !== null) ? trendOf(trend, `${main === "email_click_rate" ? "People who clicked" : "People who replied"}, as a share of the emails delivered in each week. A week without an email has none.`) : null,
    standouts,
    tables: nothing || !source ? [] : [
      lookTable(look, sent[0]!), emailTable(sent[0]!, mine.filter((one) => one.i === 0), nameOf, leadsKnown, period),
      weekTable(weeks, (id, n) => value(id, 2 + USUAL_WEEKS + n), (n) => complete("email_delivered", 2 + USUAL_WEEKS + n), (n, part) => total(sent[2 + USUAL_WEEKS + n]!, part)),
      crmTable([period, before], [card("email_people").value, complete("email_people", 1) ? value("email_people", 1) : null], CRM.map((id) => ({ id, values: (id === "qualified_leads" ? half : halfDeals) ? [] : deals!.get(id)! }))),
    ],
    notes: [
      ...(nothing ? [] : ["Click, reply and unsubscribe rates are shares of the emails that were delivered, not of those that were sent."]), ...notesOf(shown),
      ...(half && source && !nothing ? [HALF] : []),
      ...(opened === null ? [] : [`Opens: ${formatValue(opened, "rate", null)} of delivered emails. It isn't among the numbers, because some mail programs, such as Apple Mail, open emails by themselves. So it says little about who read one.`]),
    ].filter((one, i, all) => all.indexOf(one) === i),
    asOf: oldest(shown),
  };
}
const NOT_HALF: Coverage = { known: false, complete: false, notes: [HALF] };
const MATCH = (column: string) => `The file doesn't have this. Match the column ${column} when you upload one.`;

function lookTable(look: ReturnType<typeof lookFirst>, sends: readonly Send[]): ReportTable {
  const columns = (what: string): ReportTable["columns"] => [{ title: what, unit: "rate" }, { title: "Your other emails", unit: "rate" }];
  const measured = sends.some((one) => one.delivered !== null);
  return {
    id: "look", title: "What to look at first", rowTitle: "Email", bars: false, columns: columns(look?.what ?? "This email"),
    note: look ? `${look.title}. One thing at a time: whether it arrives, then who gets it, then what it says, then the day.`
      : measured ? "Nothing. The emails arrived, few people left the list, and none did clearly worse than your others." : "That can't be said yet, because no email of these days has a number of delivered emails.",
    rows: look ? [{ label: look.name, note: look.why, values: [look.rate, look.others], opens: [null, null] }] : [],
  };
}

const COLUMNS: ReportTable["columns"] = [{ title: "Delivered", unit: "count" }, { title: "Arrived", unit: "rate" }, { title: "Clicked", unit: "count" }, { title: "Click rate", unit: "rate" }, { title: "Replies", unit: "count" }, { title: "Unsubscribed", unit: "rate" }, { title: "Leads", unit: "count" }];
const OPENS: (Show | null)[] = ["email_delivered", null, "email_clicks", null, "email_replies", null, "email_people"];
const valuesOf = (sends: readonly Send[], leads: number | null): (number | null)[] =>
  [total(sends, "delivered"), rateOf(shareOf(sends, "delivered", "sent")), total(sends, "clicks"), rateOf(shareOf(sends, "clicks")), total(sends, "replies"), rateOf(shareOf(sends, "unsubscribes")), leads];
const opensFor = (values: readonly (number | null)[], part: string | null, period: Period): (Opens | null)[] => OPENS.map((show, i) => (show && values[i] ? { show, part, ...period } : null));

function emailTable(sends: readonly Send[], people: readonly PeopleSum[], nameOf: (name: string) => string, leadsKnown: boolean, period: Period): ReportTable {
  const names = [...new Set(sends.map((one) => nameOf(one.name)))];
  const leadsOf = (keep: (name: string) => boolean) => (leadsKnown ? headcount(people.filter((one) => keep(nameOf(one.campaign)))) : null);
  const rows = names.map((name) => {
    const own = sends.filter((one) => nameOf(one.name) === name), values = valuesOf(own, leadsOf((one) => one === name));
    return { last: own.at(-1)!.day, row: { label: name || "No name given", note: whenSent(own), values, opens: name ? opensFor(values, name, period) : OPENS.map(() => null) } satisfies ReportRow };
  }).sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : a.row.label < b.row.label ? -1 : 1));
  const rest = rows.slice(SHOWN).map(({ row }) => row.label);
  const others = leadsOf((name) => !names.includes(name)), all = valuesOf(sends, leadsOf(() => true));
  const none = OPENS.map(() => null);
  return {
    id: "emails", title: "Email by email", rowTitle: "Email", bars: false, columns: COLUMNS,
    note: "The newest first. Leads are new people in your CRM. They stand beside an email if the campaign in its links has the same name. Spaces, dashes and capitals make no difference.",
    rows: [
      ...rows.slice(0, SHOWN).map(({ row }) => row),
      ...(rest.length > 0 ? [{ label: `${rest.length} older emails`, values: valuesOf(sends.filter((one) => rest.includes(nameOf(one.name))), leadsOf((name) => rest.includes(name))), opens: none }] : []),
      ...(others ? [{ label: "Leads from other emails", note: "Sent before these days, or the links name another campaign.", values: [null, null, null, null, null, null, others], opens: none }] : []),
      { label: "All emails", total: true, values: all, opens: opensFor(all, null, period) },
    ],
  };
}

function weekTable(weeks: readonly Period[], value: (id: Id, n: number) => number | null, complete: (n: number) => boolean, count: (n: number, part: EmailPart) => number | null): ReportTable {
  return {
    id: "weeks", title: "By week", rowTitle: "Week from", bars: false, columns: COLUMNS, note: "Clicks, replies and unsubscribes stand in the week the email was sent. Leads stand in the week they came.",
    rows: weeks.map((week, n) => {
      const values = [value("email_delivered", n), value("email_arrived_rate", n), count(n, "clicks"), value("email_click_rate", n), count(n, "replies"), value("email_unsubscribe_rate", n), value("email_people", n)];
      return { label: `${formatDay(week.from)}${complete(n) ? "" : ", not complete"}`, values, opens: opensFor(values, null, week) };
    }).filter((one) => one.values.some((each) => each !== null)),
  };
}

/** Everything in the CRM whose first contact was an email, whichever one it was. So it is more than the leads with a matching name. */
function crmTable(periods: readonly [Period, Period], leads: readonly (number | null)[], rest: { id: (typeof CRM)[number]; values: readonly MetricValue[] }[]): ReportTable {
  const of = (number: MetricValue | undefined) => (number && number.value !== null ? number.parts.filter((part) => channelOf(part.label) === EMAIL).reduce((sum, part) => sum + part.value, 0) : null);
  return {
    id: "crm", title: "What came of it in your CRM", rowTitle: "Days", bars: false, note: "Everyone and every deal that your CRM puts down to the channel Email, whenever the email was sent. A deal takes longer than four weeks, so a deal here can have begun with a much earlier email.",
    columns: [{ title: "Leads", unit: "count" }, { title: "Qualified leads", unit: "count" }, { title: "New deals", unit: "count" }, { title: "Won revenue", unit: "money" }],
    rows: periods.map((one, i) => {
      // Half of the earlier days would look like growth.
      const values = [leads[i]!, ...rest.map(({ values: list }) => of(i === 0 || whole(list[i]) !== null ? list[i] : undefined))];
      return { label: i === 0 ? "These 28 days" : "The 28 days before", values, opens: values.map((value, n) => (value ? { show: n === 0 ? "email_people" : CRM[n - 1]!, part: n === 0 ? null : EMAIL, ...one } : null)) };
    }),
  };
}

/** The rows behind one number of this report. `part` is the name of one email. A rate has one row for each email, with its own rate. */
export async function emailRows(ctx: MetricsContext, show: OwnId & Show, period: Period, { part, after }: { part?: string; after?: string }): Promise<RowPage> {
  const nothing: RowPage = { rows: [], total: 0, next: null }, size = ROWS_AT_ONCE + 1, zone = ctx.workspace.timeZone;
  const [setup, { sources: { emails: source } }] = await Promise.all([prepare(ctx, ["leads"]), pickSources(ctx, ["emails"])]);
  if (!source) return nothing;
  const crm = setup.sources.leads, half = halfSample({ ...setup.sources, emails: source }, ["emails", "leads"]);
  const from = crm && !half && show === "email_people" ? { sourceId: crm.id, imports: setup.definitions.settings.countImports } : null;
  const [sends, plans, people] = await Promise.all([readSends(ctx, source, period), plansFor(ctx, source), from ? newPeople(ctx, from, [spanOf(period, zone)]) : []]);
  const mine = fromEmail(people), nameOf = namesOf(plans, [...sends.map((one) => one.name), ...mine.map((one) => one.campaign)]);
  if (show === "email_people") {
    if (!from) return nothing;
    const labels = part === undefined ? null : [...new Set(mine.map((one) => one.campaign))].filter((label) => nameOf(label) === part);
    const rows = await peopleRows(ctx, from, spanOf(period, zone), { channels: [...new Set(mine.map((one) => one.channel))], campaigns: labels, after: numbered(after), size });
    return page(rows, (row) => row.at, (row) => ({ id: row.id, kind: "lead", title: row.title, detail: row.detail, on: localDay(new Date(row.at), zone), value: 1 }));
  }
  const cursor = readCursor(after);
  if (cursor && !/^\d{4}-\d{2}-\d{2}$/.test(cursor.value)) throw new AppError("bad_input");
  const own = sends.filter((one) => part === undefined || nameOf(one.name) === part);
  const rate = RATES[show];
  if (!rate) {
    const rows = await dayRows(ctx, `email_${COUNTS[show]!}`, source, period, { ...(part !== undefined && { labels: [...new Set(own.map((one) => one.name))] }), terms: null, after: cursor, size });
    return page(rows, (row) => row.at, (row) => ({ id: row.id, kind: "day", title: row.title || "No name given", detail: row.detail && mailName(row.detail), on: String(row.at), value: row.value }));
  }
  // The newest first. They come in the same order each time, so the place in the list says where the last page stopped.
  const all = own.flatMap((one) => { const share = shareOf([one], ...rate); return share ? [{ on: one.day, one, share }] : []; }).reverse().map((row, i) => ({ ...row, id: String(i) }));
  const start = cursor ? Number(cursor.id) + 1 : 0;
  if (!Number.isInteger(start)) throw new AppError("bad_input");
  return page(all.slice(start, start + size).map((row) => ({ ...row, total: all.length })), (row) => row.on, ({ id, on, one, share }) => ({ id: `${on} ${id}`, kind: "day", title: one.name || "No name given", detail: `${mailName(one.tool)}, ${formatValue(share.did, "count", null)} of ${formatValue(share.base, "count", null)}`, on, value: share.did / share.base }));
}
