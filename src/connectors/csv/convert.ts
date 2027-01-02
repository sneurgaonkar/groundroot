// Turns one row of a file into our own record, or says which column stopped it.
import { AppError } from "../../core/errors.ts";
import { z } from "zod";
import { addDays, weekStart } from "../../core/dates.ts";
import { domainOf } from "../../core/domains.ts";
import { AI_CHANNEL, isAssistantChannel } from "../assistants.ts";
import { adSourceOf, channelFrom, channelOf, mailSourceOf } from "../channels.ts";
import { isKept, pageAddress, type SearchPart } from "../searches.ts";
import { shortId } from "../salesforce/ids.ts";
import type { Upload } from "../tools.ts";
import { isUrgentWord, stateFrom, topicWord } from "../tickets.ts";
import { companyRecord, contactRecord, dealRecord, invoiceRecord, linkRecord, subscriptionRecord, signupRecord, SIGNUP_STEPS, ticketRecord, type SettingRecord, type TableObject, type ToolKind } from "../types.ts";
import type { Row } from "./table.ts";
import { type DateReader, isNoNumber, isShortenedNumber, readCount, readCurrency, readMoney, readStatus, readYesNo, stageOutcome, type Reading } from "./values.ts";

export type Setting = {
  kind: ToolKind; upload: Upload; dates: DateReader; currency: string; today: string; weekStartsOn: number;
  /** What may be a ticket's topic in this file. */
  topics: ReadonlySet<string>;
  /** A currency in the heading itself, such as "Amount spent (EUR)", by our column name. */
  headingCurrency: Record<string, string>;
};
/** `column` is our own name for it. null when the whole row is at fault. */
export type Problem = { column: string | null; why: string };
export type DayNumber = { day: string; source: string; metric: string; dimensions: Record<string, string>; value: number };
/** What a campaign is set to, as one row says it. */
export type SettingSeen = { source: string; campaign: string; day: string; status: SettingRecord["status"]; budget: { amount: number; currency: string } | null };
export type SearchSeen = SearchPart & { weekStart: string; isBrand: boolean };
export type Converted = { search: SearchSeen } | { record: unknown } | { days: DayNumber[]; setting: SettingSeen | null } | { problem: Problem } | { note: Problem };

const EMPTY = "this is empty";
export const FORGOTTEN = "This person asked to be forgotten, so the row was left out.";
const FAULTS: Record<NonNullable<Row["fault"]>, string> = {
  quotes: "A quotation mark is in the wrong place, so this row, and perhaps the one after it, couldn't be read.",
  extra: "This row has more cells than there are column names, so we can't tell which value belongs where.",
  second_table: "Another table starts here. Only the first table in a file is read.",
  forgotten: FORGOTTEN,
};

class Stop extends Error {
  constructor(readonly problem: Problem) {
    super("row");
  }
}

/** The matched cells of one row, by our column names. */
class Cells {
  readonly notes: Problem[] = [];
  constructor(private readonly values: Record<string, string>) {}
  text = (name: string): string => (Object.hasOwn(this.values, name) ? this.values[name]! : "");
  /** undefined if no column of the file was matched to it. Then what is saved stays. An empty cell is null and empties it. */
  known<T>(name: string, read: (text: string) => Reading<T>): T | null | undefined {
    return Object.hasOwn(this.values, name) ? this.extra(name, read) : undefined;
  }
  has = (name: string): boolean => this.text(name) !== "";
  stop(column: string, why: string): never {
    throw new Stop({ column, why });
  }
  /** An empty cell is null. One that can't be read stops the row. */
  maybe<T>(name: string, read: (text: string) => Reading<T>): T | null {
    if (!this.has(name)) return null;
    const result = read(this.text(name));
    return "why" in result ? this.stop(name, result.why) : result.value;
  }
  need<T>(name: string, read: (text: string) => Reading<T>): T {
    return this.maybe(name, read) ?? this.stop(name, EMPTY);
  }
  /** For details that no number depends on: the row still counts without them. */
  extra<T>(name: string, read: (text: string) => Reading<T>): T | null {
    if (!this.has(name)) return null;
    const result = read(this.text(name));
    if ("value" in result) return result.value;
    this.notes.push({ column: name, why: `${result.why}, so the row came in without it` });
    return null;
  }
}

const text = (value: string): Reading<string> => (value.length > 500 ? { why: "this is longer than 500 characters" } : { value });
export function readId(value: string): Reading<string> {
  if (isShortenedNumber(value)) return { why: "a spreadsheet program shortened this ID, so its last digits are lost. Export the file again and upload it without opening it first" };
  return value.length > 200 ? { why: "this is longer than an ID can be" } : { value };
}
/** An export lists every linked company in one cell, with the main one first or in a column of its own. */
const readLink = (value: string): Reading<string> => readId(value.split(";").map((part) => part.trim()).find(Boolean) ?? value);
const readEmail = (value: string): Reading<string> => (value.length <= 254 && z.email().safeParse(value).success ? { value: value.toLowerCase() } : { why: "this isn't a full email address" });
function readDomain(value: string): Reading<string> {
  const domain = value.toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").replace(/[/?#:].*$/, "");
  return domain.length <= 253 && /^([\p{L}\p{N}]([\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}\p{N}-]{2,}$/u.test(domain) ? { value: domain } : { why: "this isn't a website address" };
}
/** The domain in a website's address, or null. */
export function domainFrom(value: string): string | null {
  const read = readDomain(value);
  return "value" in read ? read.value : null;
}
/** Yes or no, or HubSpot's "Record source", which says "Import" or names something else. */
function readImported(value: string): Reading<boolean> {
  const answer = readYesNo(value);
  return "value" in answer ? answer : { value: /\bimport/i.test(value) };
}
/** Yes or no, or what email tools call it, such as "Unsubscribed". */
function readOptedOut(value: string): Reading<boolean> {
  const word = value.toLowerCase().replaceAll(/[\s_-]+/g, " ").trim();
  if (["unsubscribed", "opted out", "opt out"].includes(word)) return { value: true };
  if (["subscribed", "opted in", "opt in", "no consent", "archived"].includes(word)) return { value: false };
  return readYesNo(value);
}
/** An export lists every linked contact in one cell. */
function readLinks(value: string): Reading<string[]> {
  const all = [...new Set(value.split(/[;,]/).map((part) => part.trim()).filter(Boolean))].map(readId);
  const wrong = all.find((one) => "why" in one);
  return wrong && "why" in wrong ? wrong : { value: all.flatMap((one) => ("value" in one ? [one.value] : [])) };
}
function readBrand(value: string): Reading<string> {
  const word = value.toLowerCase().replaceAll(/[\s-]/g, "");
  if (["brand", "branded"].includes(word)) return { value: "yes" };
  if (["nonbrand", "nonbranded", "generic"].includes(word)) return { value: "no" };
  const answer = readYesNo(value);
  return "why" in answer ? answer : { value: answer.value ? "yes" : "no" };
}

/** Salesforce's reports have the short form of an ID, and its data exports the long one. */
const idIn = (kind: ToolKind, id: string): string => (kind === "salesforce" ? shortId(id) : id);
const linkIn = (kind: ToolKind, cells: Cells): string | null => { const id = cells.maybe("companyExternalId", readLink); return id && idIn(kind, id); };

function company(cells: Cells, { kind, dates }: Setting) {
  return {
    externalId: idIn(kind, cells.need("externalId", readId)), name: cells.need("name", text), domain: cells.extra("domain", readDomain),
    employees: cells.extra("employees", (value) => readCount(value)), segment: cells.extra("segment", text),
    ownerName: cells.known("ownerName", text), region: cells.known("region", text), contractStartsOn: cells.known("contractStartsOn", dates.day), renewsOn: cells.known("renewsOn", dates.day),
  };
}

function contact(cells: Cells, { kind, dates }: Setting) {
  const parts = [cells.extra("firstName", text), cells.extra("lastName", text)].filter(Boolean).join(" ");
  return {
    externalId: idIn(kind, cells.need("externalId", readId)), name: cells.extra("name", text) || (parts.slice(0, 500) || null), email: cells.extra("email", readEmail),
    companyExternalId: linkIn(kind, cells), createdAt: cells.need("createdAt", dates.instant), qualifiedAt: cells.maybe("qualifiedAt", dates.instant),
    source: channelFrom(cells.text("source"), cells.text("sourceDetail")), campaign: cells.extra("campaign", text), createdByImport: cells.maybe("createdByImport", readImported) ?? false,
    jobTitle: cells.known("jobTitle", text), ownerName: cells.known("ownerName", text), optedOut: cells.known("optedOut", readOptedOut),
  };
}

function signup(cells: Cells, { dates }: Setting) {
  const steps = Object.fromEntries(SIGNUP_STEPS.flatMap((step) => { const at = cells.extra(step, dates.instant); return at ? [[step, at]] : []; }));
  return { externalId: cells.need("externalId", readId), email: cells.extra("email", readEmail), signedUpAt: cells.need("signedUpAt", dates.instant), lastSeenAt: cells.extra("lastSeenAt", dates.instant), steps };
}

const readTicketId = (value: string): Reading<string> => { const id = readId(value); return "value" in id && !/^[\w.:#/-]{1,64}$/.test(value) ? { why: "this isn't the ID of a ticket" } : id; };
/** Of an address, only the part that names the company. */
const readMailDomain = (value: string): Reading<string> => { const email = readEmail(value); return "value" in email ? { value: domainOf(email.value) } : email; };
const readCompanyName = (value: string): Reading<string> => (value.length > 200 ? { why: "this is longer than a company's name can be" } : { value });
function ticket(cells: Cells, { dates, topics }: Setting) {
  const closedAt = cells.maybe("closedAt", dates.instant), word = cells.need("state", (value) => ({ value }));
  const state = stateFrom(word) ?? (closedAt ? "closed" : cells.stop("state", "we don't know this status. Use words such as Open, Pending or Solved"));
  const topic = cells.extra("topic", (value) => { const read = topicWord(value); return read && topics.has(read) ? { value: read } : { why: "this may be something a customer wrote, and not a category" }; });
  return {
    externalId: cells.need("externalId", readTicketId), openedAt: cells.need("openedAt", dates.instant), closedAt: state === "closed" ? closedAt : null, state, isUrgent: isUrgentWord(cells.text("priority")), topic,
    domain: cells.extra("domain", readDomain) ?? cells.extra("email", readMailDomain), companyName: cells.extra("companyName", readCompanyName),
  };
}

/** What billing tools call the state of a subscription. null for one that never began. */
const STATES: [RegExp, "trial" | "active" | "late" | "paused" | "ended" | null][] = [
  [/^(?:in )?(?:free )?trial(?:ing)?$/, "trial"], [/^(?:active|live|current|future|non renewing|canceling|cancelling)$/, "active"], [/^(?:past due|overdue|late|dunning)$/, "late"],
  [/^(?:paused|unpaid|on hold|suspended)$/, "paused"], [/^(?:canceled|cancelled|ended|expired|terminated|churned)$/, "ended"], [/^incomplete(?: expired)?$/, null],
];
const words = (value: string): string => value.toLowerCase().replaceAll(/[\s_-]+/g, " ").trim();
function readState(value: string): Reading<{ state: (typeof STATES)[number][1] }> {
  const known = STATES.find(([rule]) => rule.test(words(value)));
  return known ? { value: { state: known[1] } } : { why: "we don't know this status. Use Active, Trial, Past due, Paused or Canceled" };
}
/** How many months one payment stands for, such as 12 for a year. */
function readEvery(value: string): Reading<number> {
  const word = words(value).replace(/^(?:per|every|each|a) /, ""), names: Record<string, number> = { monthly: 1, quarterly: 3, annual: 12, annually: 12, yearly: 12, "half yearly": 6, "semi annual": 6, biennial: 24, weekly: 12 * 7 / 365, daily: 12 / 365 };
  const [, count = "1", unit] = /^(?:(\d{1,3}) )?(day|week|month|quarter|year)s?$/.exec(word) ?? [], of = { day: 12 / 365, week: 12 * 7 / 365, month: 1, quarter: 3, year: 12 };
  const months = names[word] ?? (unit ? Number(count) * of[unit as keyof typeof of] : 0);
  return months > 0 ? { value: months } : { why: "we couldn't read how often this is paid. Use Month, Quarter or Year" };
}
const money = (cells: Cells, name: string, { currency, headingCurrency }: Setting) => {
  const code = cells.maybe("currency", readCurrency), found = isNoNumber(cells.text(name)) ? null : cells.maybe(name, (value) => readMoney(value, code ?? headingCurrency[name] ?? currency));
  if (code && found && found.currency !== code) cells.stop("currency", "this names another currency than the amount does");
  return found;
};
/** The day comes first if both are in the row: one that ended on a day in the past has ended, whatever a report calls it. */
function paidAgain(cells: Cells, setting: Setting) {
  const { dates, today } = setting, said = cells.maybe("status", readState)?.state ?? "active";
  const price = money(cells, "amount", setting) ?? cells.stop("amount", EMPTY), startedOn = cells.need("startedOn", dates.day), endedOn = cells.maybe("endedOn", dates.day);
  if (price.amount < 0) cells.stop("amount", "this is less than zero");
  if (said === "ended" && !endedOn) cells.stop("endedOn", "this subscription ended, but nothing says when");
  const status = endedOn && endedOn <= today ? "ended" : said === "ended" ? "active" : said;
  return {
    externalId: cells.need("externalId", readId), customerRef: cells.need("customerRef", readId), email: cells.extra("email", readEmail), product: cells.extra("product", text), status,
    monthlyAmount: Math.round(price.amount / cells.need("every", readEvery)), currency: price.currency, startedOn, endedOn, renewsOn: endedOn ? null : cells.extra("renewsOn", dates.day), paysFrom: status === "trial" ? null : startedOn,
  };
}
const NOT_SENT = /^(?:draft|void|voided|canceled|cancelled|deleted|pending)$/, IS_PAID = /^(?:paid|paid in full|succeeded|settled)$/;
function billed(cells: Cells, setting: Setting) {
  const sum = money(cells, "billed", setting) ?? cells.stop("billed", EMPTY), isPaid = IS_PAID.test(words(cells.text("status")));
  const said = /^(?:true|false|yes|no)$/i.test(cells.text("paid")) ? null : money(cells, "paid", setting), yes = /^(?:true|yes)$/i.test(cells.text("paid"));
  if (said === null && !cells.has("paid") && !cells.has("status")) cells.stop("paid", "nothing says whether this was paid. Match the paid amount or the status");
  const most = Math.max(0, sum.amount);
  return {
    externalId: cells.need("externalId", readId), customerRef: cells.need("customerRef", readId), email: cells.extra("email", readEmail), month: cells.need("billedOn", setting.dates.day).slice(0, 7), currency: sum.currency, billed: sum.amount,
    // What was paid has the tax in it, so it is at most what was billed without.
    paid: said ? Math.min(most, Math.max(0, said.amount)) : isPaid || yes ? most : 0,
  };
}

/** The Won and Closed columns decide where they are filled in. The stage's own words fill the gap. */
function outcome(cells: Cells, stage: string): "open" | "won" | "lost" {
  const won = cells.maybe("isWon", readYesNo);
  const closed = cells.maybe("isClosed", readYesNo);
  const said = stageOutcome(stage);
  if (won && closed === false) cells.stop("isClosed", "this says no, but the deal is marked as won");
  if (won) return "won";
  if (closed === false) return "open";
  if (won === false && said === "won") cells.stop("isWon", "this says no, but the stage says won");
  if (said === "won" || said === "lost") return said;
  if (closed === null && said === "open") return "open";
  return won === false ? "lost" : cells.stop("stage", "this deal is closed, but nothing says whether it was won or lost. Match the Won column");
}

function deal(cells: Cells, { kind, dates, currency, headingCurrency }: Setting) {
  const stage = cells.need("stage", text);
  const result = outcome(cells, stage);
  const code = cells.maybe("currency", readCurrency);
  const money = isNoNumber(cells.text("amount")) ? null : cells.maybe("amount", (value) => readMoney(value, code ?? headingCurrency.amount ?? currency));
  if (code && money && money.currency !== code) cells.stop("currency", "this names another currency than the amount does");
  const reason = cells.known("closeReason", text), won = cells.known("wonReason", text);
  const people = cells.known("contactExternalIds", readLinks);
  const closedAt = cells.maybe("closeDate", dates.instant);
  if (result !== "open" && !closedAt) cells.notes.push({ column: "closeDate", why: "this closed deal has no close date, so it can't be counted in any week" });
  return {
    externalId: idIn(kind, cells.need("externalId", readId)), name: cells.need("name", text), companyExternalId: linkIn(kind, cells), ownerRef: cells.extra("ownerRef", text), stage,
    amount: money?.amount ?? null, currency: money?.currency ?? code ?? currency, createdAt: cells.need("createdAt", dates.instant),
    closedAt: result === "open" ? null : closedAt, closeDate: cells.maybe("closeDate", dates.day), source: channelFrom(cells.text("source"), cells.text("sourceDetail")),
    isOpen: result === "open", isWon: result === "won", history: null,
    closeReason: result === "won" && won !== undefined ? won : reason !== undefined && result !== "open" ? reason : reason === undefined && won === undefined ? undefined : null,
    // A cell that couldn't be read says nothing about who is on the deal.
    people: people ? people.map((id) => ({ contactExternalId: idIn(kind, id), role: null })) : people === null && !cells.has("contactExternalIds") ? [] : undefined,
  };
}

function days(cells: Cells, { kind, dates, currency, headingCurrency, today }: Setting): { days: DayNumber[]; setting: SettingSeen | null } {
  const day = cells.need("day", dates.day);
  if (day > addDays(today, 1)) cells.stop("day", "this day is in the future"); // a report in UTC can be a day ahead
  const list: DayNumber[] = [];
  let setting: SettingSeen | null = null;
  const add = (source: string, metric: string, dimensions: Record<string, string>, value: number | null) => {
    if (value !== null) list.push({ day, source, metric, dimensions, value });
  };
  const count = (name: string, whole = true) => (isNoNumber(cells.text(name)) ? null : cells.maybe(name, (value) => readCount(value, whole)));
  if (kind === "google_analytics") {
    const name = cells.need("channel", text);
    const channel = isAssistantChannel(name) ? AI_CHANNEL : channelOf(name)!;
    add(kind, "sessions", { channel }, count("sessions") ?? cells.stop("sessions", EMPTY));
    add(kind, "key_events", { channel }, count("keyEvents", false)); // Google splits one key event between channels
  } else if (kind === "search_console") {
    const brand = cells.maybe("brand", readBrand) ?? "unknown";
    add(kind, "search_clicks", { brand }, count("clicks") ?? cells.stop("clicks", EMPTY));
    add(kind, "search_impressions", { brand }, count("impressions"));
  } else if (kind === "email_files") {
    const source = mailSourceOf(cells.need("platform", text)) ?? cells.stop("platform", "this has no letters or numbers in it");
    const campaign = cells.need("campaign", text);
    // A list of the people it went to has the same headings. Those belong in no number.
    if ("value" in readEmail(campaign)) cells.stop("campaign", "this is a person's address. Upload the report with one row for each email you sent, and not the list of people");
    for (const [what, value] of Object.entries(email(cells, count))) add(source, `email_${what}`, { campaign }, value);
  } else {
    const source = adSourceOf(cells.need("platform", text)) ?? cells.stop("platform", "this has no letters or numbers in it");
    const campaign = cells.need("campaign", text);
    // One row for a whole month would put all of its spend on the first day.
    if ((cells.maybe("lastDay", dates.day) ?? day) !== day) cells.stop("lastDay", "this row covers more than one day. In Meta Ads Manager, open Breakdown, By time, pick Day, and export again");
    const code = cells.maybe("currency", readCurrency);
    if (isNoNumber(cells.text("spend"))) cells.stop("spend", EMPTY);
    const spend = cells.need("spend", (value) => readMoney(value, code ?? headingCurrency.spend ?? currency));
    if (code && spend.currency !== code) cells.stop("currency", "this names another currency than the spend does");
    add(source, "ad_spend", { campaign, currency: spend.currency }, spend.amount);
    add(source, "ad_clicks", { campaign }, count("clicks"));
    add(source, "ad_leads", { campaign }, count("leads", false)); // a platform may share one lead between two campaigns
    const status = cells.extra("status", readStatus);
    const budget = isNoNumber(cells.text("budget")) ? null : cells.extra("budget", (value) => readMoney(value, code ?? headingCurrency.budget ?? currency));
    if (status || budget) setting = { source, campaign, day, status, budget };
  }
  return { days: list, setting };
}

/**
 * One email. Every rate is worked out from what was delivered, so a number of people that is larger than that
 * counts something else, such as every click, and is left out.
 */
function email(cells: Cells, count: (name: string) => number | null): Record<string, number | null> {
  const sent = count("sent") ?? cells.stop("sent", EMPTY), bounced = count("bounced"), said = count("delivered");
  if (bounced !== null && bounced > sent) cells.stop("bounced", "this is more than were sent. Check which columns are matched");
  if (said !== null && said > sent) cells.stop("delivered", "this is more than were sent. Check which columns are matched");
  const delivered = said ?? (bounced === null ? null : sent - bounced);
  const people = (name: string): number | null => {
    const value = count(name);
    if (value === null || value <= (delivered ?? sent)) return value;
    cells.notes.push({ column: name, why: "this is more than were delivered, so it seems to count some people twice, and the row came in without it. Match the column that counts each person once" });
    return null;
  };
  return { sent, delivered, bounced, clicks: people("clicks"), replies: people("replies"), unsubscribes: people("unsubscribes"), complaints: people("complaints"), opens: people("opens") };
}

const readPlace = (value: string): Reading<number> => { const place = readCount(value, false); return "value" in place && place.value < 1 ? { why: "a place in the results is 1 or more" } : place; };
const readPageAddress = (value: string): Reading<string> => { const page = pageAddress(/^[a-z]+:\/\//i.test(value) ? value : `https://${value}`); return page && page.includes(".") ? { value: page } : { why: "this isn't the address of a page" }; };

/** A place that was looked up in a week that isn't over counts for the last whole one, because the reports know only those. */
function search(cells: Cells, { dates, today, weekStartsOn }: Setting): SearchSeen {
  const last = addDays(weekStart(today, weekStartsOn), -7);
  const day = cells.maybe("day", dates.day) ?? last;
  if (day > addDays(today, 1)) cells.stop("day", "this day is in the future");
  const week = weekStart(day, weekStartsOn), page = cells.maybe("page", readPageAddress) ?? "", query = cells.text("query").toLowerCase();
  if (page === "" && query === "") cells.stop("query", "there is no page and no search in this row");
  if (query !== "" && !isKept(query)) cells.stop("query", "this is very long, or may hold someone's email or phone number, so it isn't kept");
  const count = (name: string) => (isNoNumber(cells.text(name)) ? 0 : cells.extra(name, (value) => readCount(value)) ?? 0);
  return { weekStart: week < last ? week : last, page, query, isBrand: (cells.maybe("brand", readBrand) ?? "no") === "yes", clicks: count("clicks"), impressions: count("impressions"), position: cells.need("position", readPlace) };
}

/**
 * An ad export can end with the sum of all campaigns, dated like the others. Meta leaves its campaign empty, or calls it
 * "All" or "Results from 12 campaigns". It covers all days, so an empty name counts as a sum only if the row does too.
 */
function isAdSum(cells: Cells): boolean {
  const name = cells.text("campaign").toLowerCase();
  if (/^(?:grand )?totals?$|^results from [\d,]+ (?:campaign|ad set|ad)s?$/.test(name)) return true;
  return cells.has("lastDay") && (name === "all" || (name === "" && cells.text("day") !== cells.text("lastDay")));
}

const SCHEMAS = { companies: companyRecord, contacts: contactRecord, deals: dealRecord, links: linkRecord, signups: signupRecord, tickets: ticketRecord, subscriptions: subscriptionRecord, invoices: invoiceRecord };

export function convertRow(object: TableObject, row: { values: Record<string, string>; fault?: Row["fault"]; total?: true }, setting: Setting): { result: Converted; notes: Problem[] } {
  if (row.fault) return { result: { [row.fault === "second_table" || row.fault === "forgotten" ? "note" : "problem"]: { column: null, why: FAULTS[row.fault] } } as Converted, notes: [] };
  if (object === "meetings") throw new AppError("upload_wrong_kind"); // a calendar comes as another kind of file
  const cells = new Cells(row.values);
  if (object === "days" && ((row.total && !cells.has("day")) || (setting.kind === "ad_spend" && isAdSum(cells)))) return { result: { note: { column: null, why: "This looks like a line of totals, so it was left out." } }, notes: [] };
  if (setting.kind === "email_files" && cells.has("channel") && !/^e-?mails?$/i.test(cells.text("channel"))) return { result: { note: { column: "channel", why: "this wasn't sent as an email, so the row was left out" } }, notes: [] };
  const state = object === "subscriptions" && cells.has("status") ? readState(cells.text("status")) : null;
  if (state && "value" in state && state.value.state === null) return { result: { note: { column: "status", why: "this subscription never began, so the row was left out" } }, notes: [] };
  if (object === "invoices" && NOT_SENT.test(words(cells.text("status")))) return { result: { note: { column: "status", why: "this invoice was never sent or was taken back, so the row was left out" } }, notes: [] };
  try {
    if (object === "days") return { result: days(cells, setting), notes: cells.notes };
    if (object === "searches") return { result: { search: search(cells, setting) }, notes: cells.notes };
    const record = object === "links" ? { page: cells.need("page", readPageAddress), sites: cells.need("sites", (value) => readCount(value)), on: setting.today }
      : object === "companies" ? company(cells, setting) : object === "contacts" ? contact(cells, setting) : object === "signups" ? signup(cells, setting) : object === "tickets" ? ticket(cells, setting) : object === "subscriptions" ? paidAgain(cells, setting) : object === "invoices" ? billed(cells, setting) : deal(cells, setting);
    const checked = SCHEMAS[object].safeParse(record);
    if (!checked.success) return { result: { problem: { column: String(checked.error.issues[0]?.path[0] ?? "") || null, why: "this can't be used" } }, notes: [] };
    return { result: { record: checked.data }, notes: cells.notes };
  } catch (error) {
    if (error instanceof Stop) return { result: { problem: error.problem }, notes: [] };
    throw error;
  }
}
