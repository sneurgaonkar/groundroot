// The one way to read from another tool. Every connector has the same five
// functions and gives back the same plain records, whichever route it uses, so
// a source can change route and keep its history.
import type { OfferedField } from "./sync-rules.ts";
import { z } from "zod";
import type { IndexState } from "../core/api/groups.ts";
import type { sources } from "../db/schema.ts";
import { earlierIds } from "./earlier.ts";
import { topicWord } from "./tickets.ts";
import { approvedTable } from "./warehouse/names.ts";

export const TOOL_KINDS = ["hubspot", "salesforce", "attio", "pipedrive", "google_analytics", "search_console", "google_calendar", "outlook_calendar", "google_ads", "ad_spend", "email_files", "stripe", "billing_files", "other_crm", "seo_files", "fireflies", "fathom", "zoom", "granola", "call_files", "intercom", "zendesk", "ticket_files", "slack", "teams", "slack_channels", "posthog", "other_product", "bigquery", "openai", "anthropic", "perplexity"] as const;
export type ToolKind = (typeof TOOL_KINDS)[number];
/** Companies whose AI models are asked what buyers ask. Nothing is copied from them, so they have no syncs. */
export const ANSWER_KINDS = ["openai", "anthropic", "perplexity"] as const satisfies readonly ToolKind[];
export type AnswerKind = (typeof ANSWER_KINDS)[number];
export const isAnswerKind = (kind: string): kind is AnswerKind => (ANSWER_KINDS as readonly string[]).includes(kind);
/** Where meetings come from. Each can also take a calendar file. */
export const CALENDAR_KINDS = ["google_calendar", "outlook_calendar"] as const satisfies readonly ToolKind[];
/** Where support tickets come from. */
export const TICKET_KINDS = ["intercom", "zendesk", "ticket_files"] as const satisfies readonly ToolKind[];
export const isTickets = (kind: string): boolean => (TICKET_KINDS as readonly string[]).includes(kind);
export const isCalendar = (kind: string): boolean => (CALENDAR_KINDS as readonly string[]).includes(kind);
/** What Google calls a spreadsheet by, in the middle of its address. */
export const SHEET_ID = /^[\w-]{20,100}$/;
export { earlierIds };
/** "direct": a key pasted here. "csv": an uploaded file. */
export type RouteName = "direct" | "csv";
export type SourceRow = typeof sources.$inferSelect;

// --- What a connector may be asked to do. Anything else is refused. ---

/** What someone in sales notes in a CRM. An owner picks which of them are copied, and only their headers are. */
export const ACTIVITY_KINDS = ["email", "call", "meeting", "note", "task"] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];
/** The kinds whose text an owner can turn on, one by one. A task has none. */
export const TEXT_KINDS = ["note", "meeting", "call", "email"] as const satisfies readonly ActivityKind[];
export type TextKind = (typeof TEXT_KINDS)[number];
/** How `sources.activity_kinds` says that the text of a kind is copied too. An older version doesn't know the word and passes over it. */
export const textFlag = (kind: TextKind): string => `${kind}_text`;
/** Each kind is read by itself, because a key may be allowed to read one and not another. */
export type ActivityObject = `activity_${ActivityKind}`;
export const ACTIVITY_OBJECTS = ["activity_email", "activity_call", "activity_meeting", "activity_note", "activity_task"] as const satisfies readonly ActivityObject[];
export const OBJECTS = ["companies", "contacts", "deals", "days", "searches", "links", "meetings", "calls", "tickets", "pipelines", "owners", "forms", "messages", "signups", "events", "subscriptions", "invoices", ...ACTIVITY_OBJECTS] as const;
export type ObjectName = (typeof OBJECTS)[number];
export const isActivity = (object: string): object is ActivityObject => (ACTIVITY_OBJECTS as readonly string[]).includes(object);
/** What a table can hold. Transcripts have an upload of their own, in src/calls. */
export type TableObject = "companies" | "contacts" | "deals" | "days" | "meetings" | "signups" | "searches" | "links" | "tickets" | "subscriptions" | "invoices";
export type Action = `${ObjectName}.page` | "index.page" | "count" | "choices" | "fields";
export const ACTIONS: readonly Action[] = [...OBJECTS.map((object) => `${object}.page` as const), "index.page", "count", "choices", "fields"];

// --- The records. Every answer is checked against these before anyone uses it. ---

const instant = z.iso.datetime();
const day = z.iso.date();
const externalId = z.string().min(1).max(200);
const short = z.string().max(500);
/** Beyond this it is an event for a crowd, and the first ones have to do. */
export const MOST_GUESTS = 100;

// In these three, what may be left out is what a route can't tell. Then the saved value stays. null means that the tool says there is none.
/** Fields of the company's own that an owner picked, by the tool's name for each. An empty one isn't in it. */
const extra = z.record(z.string().max(100), z.union([short, z.number(), z.boolean()])).nullish();
export const companyRecord = z.object({
  externalId, name: short.min(1), domain: short.nullable(), employees: z.number().int().nonnegative().nullable(), segment: short.nullable(),
  ownerExternalId: externalId.nullish(), /** Only from a file, which knows an owner by name. */ ownerName: short.nullish(),
  region: short.nullish(), contractStartsOn: day.nullish(), renewsOn: day.nullish(), extra,
});
export const contactRecord = z.object({
  externalId, name: short.nullable(), email: z.string().max(254).nullable(), companyExternalId: externalId.nullable(),
  createdAt: instant, qualifiedAt: instant.nullable(), source: short.nullable(), campaign: short.nullable(), createdByImport: z.boolean(),
  /** Contacts that were merged into this one at the tool, by their old IDs. */
  mergedFrom: z.array(externalId).default([]),
  jobTitle: short.nullish(), ownerExternalId: externalId.nullish(), /** Only from a file, which knows an owner by name. */ ownerName: short.nullish(),
  /** They don't want email from the company any more. The sync notes when it first saw that, because no tool says since when. */
  optedOut: z.boolean().nullish(),
});
/** One saved change to a deal. Amounts are whole minor units (cents) written as text, dates are YYYY-MM-DD. */
export const dealChange = z.object({
  field: z.enum(["stage", "amount", "close_date", "owner"]), value: short.nullable(), happenedAt: instant,
  /** The tool's own ID of the stage or owner. The name we show is looked up by it when the deal is saved. */
  ref: externalId.nullish(),
});
export const dealRecord = z.object({
  externalId, name: short.min(1), companyExternalId: externalId.nullable(), ownerRef: short.nullable(), stage: short.min(1),
  amount: z.number().int().nullable(), currency: z.string().regex(/^[A-Z]{3}$/), createdAt: instant, closedAt: instant.nullable(), closeDate: day.nullable(),
  source: short.nullable(), isOpen: z.boolean(), isWon: z.boolean(),
  /** The tool's own IDs, which stay the same when someone renames a stage. A file has only names, so it leaves these out. */
  stageExternalId: externalId.nullish(), pipelineExternalId: externalId.nullish(), ownerExternalId: externalId.nullish(),
  /** Why it was won or lost, in the words of the CRM. */
  closeReason: short.nullish(), extra,
  /** The contacts that the CRM links to this deal, each with the buying role it has there. Left out if the route can't tell. */
  people: z.array(z.object({ contactExternalId: externalId, role: short.nullable() })).optional(),
  /** The tool has more of them than it sent, so one that isn't named may still be there. */
  morePeople: z.boolean().optional(),
  /** false: of this deal's owners the tool says only who it is now. The sync then notes when that changes, as it does for a file. */
  ownerHistory: z.boolean().optional(),
  /** Oldest first. null when this route has no history: the sync then notes what changed since last time. */
  history: z.array(dealChange).nullable(),
});
/** One number for one day. Metric names and dimensions are listed in tools.ts. */
export const dayRecord = z.object({ day, source: short.min(1), metric: short.min(1), dimensions: z.record(z.string(), short), value: z.number(), isFinal: z.boolean() });
/** One week of search. An empty `query` stands for all searches of a page, and an empty `page` for all pages of a search. The three are never added to each other. */
export const searchRecord = z.object({
  weekStart: day, page: short, query: z.string().max(200), isBrand: z.boolean(), clicks: z.number().int().nonnegative(), impressions: z.number().int().nonnegative(),
  position: z.number().nonnegative(), isFinal: z.boolean(),
});
/** How many other websites link to one page. */
export const linkRecord = z.object({ page: short.min(1), sites: z.number().int().nonnegative(), on: day });
/**
 * What one ad campaign is set to on one day, so that a review can tell when that changed. `source` is the platform as in the
 * daily numbers, and `name` is the campaign as it is called there. null means that the tool doesn't say.
 */
export const settingRecord = z.object({
  day, source: short.min(1), campaignId: externalId, name: short.min(1), status: z.enum(["running", "paused", "ended"]).nullable(),
  /** In minor units, for whatever time the platform means: usually a day. */
  budget: z.number().int().nonnegative().nullable(), currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
});
/** One meeting at one time. Guests are the addresses of everyone else, and only their fingerprints are kept. */
export const meetingRecord = z.object({ externalId: z.string().min(1).max(1100), title: short.min(1), startsAt: instant, guests: z.array(z.string().max(254)).min(1).max(MOST_GUESTS) });
/** One call with its words. Who the guests were decides which company it belongs to, in src/calls. */
export const callRecord = z.object({
  externalId, title: short.nullable(), startedAt: instant, minutes: z.number().int().positive().nullable(),
  /** The tool itself says that nobody from outside was on it. */
  internalOnly: z.boolean(),
  /** `internal`: whether the tool counts them as the owner's own team. null when it doesn't say. */
  guests: z.array(z.object({ name: short.nullable(), email: short.nullable(), internal: z.boolean().nullable() })).max(2_000),
  lines: z.array(z.object({ speaker: z.string(), email: short.nullable(), startSecond: z.number().int().nonnegative().nullable(), text: z.string() })).min(1),
});
/** One sentence from a team chat, already picked. Of the author's email only a fingerprint is kept. */
export const messageRecord = z.object({ externalId, channel: short.min(1), text: short.min(1), link: z.url({ protocol: /^https$/ }).max(300), saidAt: instant, authorEmail: z.string().max(254).nullable() });
/** What someone did for the first time: a setup step by its place, or real use. */
export const SIGNUP_STEPS = ["s1", "s2", "s3", "s4", "s5", "s6", "use"] as const;
/** Someone who signed up for the product. Of the ID and the email only fingerprints are kept. */
export const signupRecord = z.object({ externalId, email: z.string().max(254).nullable(), signedUpAt: instant, lastSeenAt: instant.nullable(), steps: z.partialRecord(z.enum(SIGNUP_STEPS), instant) });
/** One word, so it can be shown in a list of what was left out. */
export const TICKET_ID = /^[\w.:#/-]{1,64}$/;
/**
 * One support ticket, without a word that a customer wrote. An ID has no space in it, so that no subject fits there.
 * `domain` and `companyName` are there to find the company, and aren't kept with the ticket.
 */
export const ticketRecord = z.strictObject({
  externalId: z.string().regex(TICKET_ID), openedAt: instant, closedAt: instant.nullable(), state: z.enum(["open", "waiting", "closed"]), isUrgent: z.boolean(),
  topic: z.string().refine((word) => topicWord(word) === word).nullable(), domain: z.string().regex(/^[^\s@]{1,253}$/).nullable(), companyName: z.string().max(200).nullable(),
});
const place = z.number().int();
/** One pipeline with all of its stages, in order. */
export const pipelineRecord = z.object({
  externalId, name: short.min(1), position: place, isActive: z.boolean(),
  stages: z.array(z.object({ externalId, name: short.min(1), position: place, isOpen: z.boolean(), isWon: z.boolean(), isActive: z.boolean() })).max(1_000),
});
/** Someone who owns deals or activity. Of the email only a fingerprint is kept. */
export const ownerRecord = z.object({ externalId, name: short.nullable(), email: z.string().max(254).nullable(), isActive: z.boolean() });
export const formRecord = z.object({ externalId, name: short.min(1), kind: short.nullable(), isActive: z.boolean() });
/** The header of one email, call, meeting, note or task. What was written has no place here, on purpose: it comes beside it, in `texts` of the page. */
export const activityRecord = z.strictObject({
  externalId, kind: z.enum(ACTIVITY_KINDS), direction: z.enum(["in", "out"]).nullable(), happenedAt: instant, ownerExternalId: externalId.nullable(),
  companyExternalId: externalId.nullable(), dealExternalId: externalId.nullable(),
  /** Everyone from outside who was part of it. Only the first is kept. */
  contactExternalIds: z.array(externalId), outcome: short.nullable(), subject: short.nullable(),
});
const currency = z.string().regex(/^[A-Z]{3}$/), wholeMoney = z.number().int();
/** How many months of invoices are read, and how far back the subscriptions of today are followed. */
export const REVENUE_MONTHS = 36;
/** Something a customer pays for again and again. The email only finds the company, and isn't kept. */
export const subscriptionRecord = z.object({
  externalId, customerRef: externalId, email: z.string().max(254).nullable(), product: short.nullable(), status: z.enum(["trial", "active", "late", "paused", "ended"]),
  /** What it brings each month, in minor units and without tax. */
  monthlyAmount: wholeMoney.nonnegative(), currency, startedOn: day, renewsOn: day.nullable(), /** The day it ended, or will end. */ endedOn: day.nullable(),
  /** The first day that isn't free. null while nobody pays. */
  paysFrom: day.nullable(),
});
/** One invoice that was sent, without its lines. Amounts are in minor units, without tax and less what was credited. */
export const invoiceRecord = z.object({ externalId, customerRef: externalId, email: z.string().max(254).nullable(), month: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/), currency, billed: wholeMoney, paid: wholeMoney.nonnegative() });
export type SubscriptionRecord = z.output<typeof subscriptionRecord>;
export type InvoiceRecord = z.output<typeof invoiceRecord>;
export type PipelineRecord = z.output<typeof pipelineRecord>;
export type OwnerRecord = z.output<typeof ownerRecord>;
export type FormRecord = z.output<typeof formRecord>;
export type ActivityRecord = z.output<typeof activityRecord>;
export type CompanyRecord = z.output<typeof companyRecord>;
export type ContactRecord = z.output<typeof contactRecord>;
export type DealRecord = z.output<typeof dealRecord>;
export type DealChange = z.output<typeof dealChange>;
export type DayRecord = z.output<typeof dayRecord>;
export type SearchRecord = z.output<typeof searchRecord>;
export type LinkRecord = z.output<typeof linkRecord>;
export type SettingRecord = z.output<typeof settingRecord>;
export type MeetingRecord = z.output<typeof meetingRecord>;
export type MessageRecord = z.output<typeof messageRecord>;
export type SignupRecord = z.output<typeof signupRecord>;
export type TicketRecord = z.output<typeof ticketRecord>;
export type CallRecord = z.output<typeof callRecord>;

/** A record that couldn't be used. `ref` is its id or row number, and `why` is our own wording: never a value from it. */
export type Skipped = { ref: string; why: string };
export type ActivityText = { externalId: string; text: string; html: boolean };
export type Page<T> = {
  records: T[];
  /** Only from an ad platform, next to its days: what each campaign is set to. */
  settings?: SettingRecord[];
  /** Only from a product tool, next to its signups: how many the tool itself counts. */
  days?: DayRecord[];
  /** Only of activity whose text was asked for: what was written, as the tool holds it. An email that belongs to no deal is never in it. */
  texts?: ActivityText[];
  /** The key may not read the text. The records themselves came in. */
  textsRefused?: true;
  /** What this account has no place for, such as a close date. The Connections page names it. */
  lacks?: string[];
  /** How many requests this page took, if that is many more than usual. One sync may only make so many. */
  asked?: number;
  skipped: Skipped[];
  /** Where the next page starts. null at the end. It must work again after a stop, days later. */
  next: string | null;
};
export type Choice = { id: string; label: string };

type Position = { position: string | null };
/** `from` and `to` are days, both included. For meetings they are days in UTC. */
export type Reads = {
  "companies.page": { params: Position; gives: Page<CompanyRecord> };
  /** `createdSince`: only those who were new at that moment or later. A tool that can't tell is never asked for it. */
  "contacts.page": { params: Position & { createdSince?: string }; gives: Page<ContactRecord> };
  "deals.page": { params: Position; gives: Page<DealRecord> };
  /** `assistantsFrom`: the first day on which visits from AI assistants get a channel of their own. Left out, no day does. */
  "days.page": { params: Position & { from: string; to: string; assistantsFrom?: string }; gives: Page<DayRecord> };
  "meetings.page": { params: Position & { from: string; to: string }; gives: Page<MeetingRecord> };
  /** `from` and `to` are moments here, because a call has a time. */
  "calls.page": { params: Position & { from: string; to: string }; gives: Page<CallRecord> };
  /** Every open ticket, and the ones of the last year. */
  "tickets.page": { params: Position; gives: Page<TicketRecord> };
  /** `from` is the first day of a week, and `to` the last day of one. A page is one week. */
  "searches.page": { params: Position & { from: string; to: string }; gives: Page<SearchRecord> };
  /** What the search engine knows about one page. null if the connection is for another website. */
  "index.page": { params: { page: string }; gives: { state: IndexState } | null };
  "links.page": { params: Position; gives: Page<LinkRecord> };
  "messages.page": { params: Position & { from: string; to: string }; gives: Page<MessageRecord> };
  /** `from` and `to` are days in the workspace's time zone. */
  "signups.page": { params: Position & { from: string; to: string }; gives: Page<SignupRecord> };
  /** How often each event happened on each day. `from` and `to` are days in the workspace's time zone. */
  "events.page": { params: Position & { from: string; to: string }; gives: Page<DayRecord> };
  "subscriptions.page": { params: Position; gives: Page<SubscriptionRecord> };
  /** Those of the last three years. */
  "invoices.page": { params: Position; gives: Page<InvoiceRecord> };
  "pipelines.page": { params: Position; gives: Page<PipelineRecord> };
  "owners.page": { params: Position; gives: Page<OwnerRecord> };
  "forms.page": { params: Position; gives: Page<FormRecord> };
  /** How many records the tool itself says it has. null when it can't say. */
  count: { params: { object: ObjectName }; gives: number | null };
  /** What the owner can pick from once the key works, such as a web property. */
  choices: { params: Record<never, never>; gives: Choice[] };
  /** The fields of the company's own that an owner can pick for companies and deals. */
  fields: { params: Record<never, never>; gives: { companies: OfferedField[]; deals: OfferedField[] } };
} & {
  /** What happened from the day `from` on. With `since`, a moment, only what was added or changed after it. `texts`: also what was written, which has to be asked for each time. */
  [A in `${ActivityObject}.page`]: { params: Position & { from: string; since: string | null; texts?: boolean }; gives: Page<ActivityRecord> };
};

// --- The five functions ---

export type Status = { state: "connected" } | { state: "waiting" } | { state: "broken"; code: string };
export type AccessNote = {
  /** What Groundroot reads, in plain words. */
  reads: string[];
  /** What the key itself would allow beyond that, or null if nothing. */
  wider: string | null;
  /** Every company the data passes through, and what each one sees. */
  passesThrough: { name: string; sees: string }[];
};
export type Connector = {
  /** Tries the key. It throws when the key can't be used. */
  connect(): Promise<void>;
  status(): Promise<Status>;
  read<A extends Action>(action: A, params: Reads[A]["params"]): Promise<Reads[A]["gives"]>;
  describeAccess(): AccessNote;
  /** Ends the access on the other side where that is possible. Safe to repeat. */
  disconnect(): Promise<void>;
};

/**
 * Saved with a source, encrypted together with its key. It holds what the
 * owner chose: never a customer's data.
 */
export const connectionSettings = z.object({
  /** A key as text. For Google it is a small piece of JSON, and for Slack it is the address that notes go to. */
  key: z.string().optional(),
  /** The web property or site. For a calendar, the addresses of all calendars with a space between them, and for Slack channels their IDs. For PostHog it is the project, and the label says how many steps were set. For a company that runs AI models, the model. */
  choice: z.object({ id: z.string(), label: z.string() }).optional(),
  /** The picked Slack channels, by ID. A channel is read only from `at`, once its notice is "posted". "unsure": Slack gave no clear answer, so an owner has to look. */
  channels: z.record(z.string(), z.object({ label: z.string(), notice: z.enum(["none", "unsure", "posted"]), at: z.iso.datetime().nullable() })).optional(),
  /** For a data warehouse: the tables that an owner allows, by what each holds, and which column goes where. Nothing else there may be read. */
  tables: z.object({ companies: approvedTable, contacts: approvedTable, deals: approvedTable }).partial().optional(),
  /** For a Google Sheet that is read in place of a file: one tab of one spreadsheet, what it holds, and which column goes where. Nothing else is read with this key here. */
  sheet: z.object({ id: z.string().regex(SHEET_ID), name: z.string().max(300), tab: z.string().min(1).max(200), object: z.enum(OBJECTS), match: z.record(z.string(), z.string()), fixed: z.record(z.string(), z.string()) }).optional(),
  brandWords: z.array(z.string()).optional(),
  /** For uploads: which column goes where, by kind of record. */
  matches: z.partialRecord(z.enum(OBJECTS), z.record(z.string(), z.string())).optional(),
  /** For uploads: what the owner said is the same in every row, by kind of record. */
  fixed: z.partialRecord(z.enum(OBJECTS), z.record(z.string(), z.string())).optional(),
  /** Uploads waiting to be read, or last read. */
  file: z.object({ id: z.string(), object: z.enum(OBJECTS) }).optional(),
  /**
   * A file that was asked for and isn't read yet. Until it is, the source keeps
   * working the old way. An earlier version could also keep a sign-in here, which
   * counts as nothing now. That version expects `signedIn`, so it stays.
   */
  pending: z.object({ route: z.literal("csv"), startedAt: z.iso.datetime(), signedIn: z.boolean() }).optional().catch(undefined),
  /** Where people find this account's records in the tool itself. links.ts makes and checks it. */
  webAddress: z.string().max(100).optional(),
  /** A key that works, for which no website is picked yet. Until one is, the source keeps working the old way. */
  waiting: z.object({ key: z.string(), startedAt: z.iso.datetime() }).optional(),
});
export type ConnectionSettings = z.output<typeof connectionSettings>;

/** The key isn't allowed to read something that Groundroot can do without. The sync goes on, and the Connections page says what is missing. */
export class MissingRight extends Error {
  constructor() {
    super("missing_right");
    this.name = "MissingRight";
  }
}

/**
 * A tool asked us to slow down or didn't answer. The sync waits and tries
 * again. Any other AppError from a connector is final for that part.
 */
export class TryAgain extends Error {
  constructor(readonly code: "tool_slow_down" | "tool_timeout" | "tool_unavailable", readonly waitSeconds: number | null = null) {
    super(code);
    this.name = "TryAgain";
  }
}
