// The whole database shape. docs/plan.md, "Data model", explains each table.
// Times are UTC milliseconds. Days are "YYYY-MM-DD" text. Money is whole minor
// units (cents) with a currency code. Rows of the sample company have an id
// that starts with "smp_", so they can be found and removed.
import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const SAMPLE_PREFIX = "smp_";

const time = (name: string) => integer(name, { mode: "timestamp_ms" });
const flag = (name: string) => integer(name, { mode: "boolean" });
const json = <T>(name: string) => text(name, { mode: "json" }).$type<T>();
const now = sql`(unixepoch('subsec') * 1000)`;
const base = () => ({
  id: text("id").primaryKey(),
  createdAt: time("created_at").notNull().default(now),
  updatedAt: time("updated_at").notNull().default(now).$onUpdate(() => new Date()),
});

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export const ROLES = ["owner", "editor", "reader"] as const;

// --- Sign-in. The first four tables are the ones Better Auth expects. ---

export const user = sqliteTable("user", {
  ...base(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: flag("email_verified").notNull().default(false),
  image: text("image"),
  role: text("role", { enum: ROLES }).notNull().default("reader"),
  twoFactorEnabled: flag("two_factor_enabled").notNull().default(false),
});

/** The second step of signing in. `secret` and `backup_codes` are always encrypted. */
export const twoFactor = sqliteTable("two_factor", {
  ...base(),
  userId: text("user_id").notNull().unique().references(() => user.id, { onDelete: "cascade" }),
  secret: text("secret").notNull(),
  backupCodes: text("backup_codes").notNull(),
  /** False until the first right code, so that nobody is locked out by a setup they didn't finish. */
  verified: flag("verified").notNull().default(false),
  failedVerificationCount: integer("failed_verification_count").notNull().default(0),
  lockedUntil: time("locked_until"),
});

export const session = sqliteTable("session", {
  ...base(),
  expiresAt: time("expires_at").notNull(),
  token: text("token").notNull().unique(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
}, (t) => [index("session_user").on(t.userId)]);

export const account = sqliteTable("account", {
  ...base(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: time("access_token_expires_at"),
  refreshTokenExpiresAt: time("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
}, (t) => [index("account_user").on(t.userId)]);

export const verification = sqliteTable("verification", {
  ...base(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: time("expires_at").notNull(),
}, (t) => [index("verification_identifier").on(t.identifier)]);

/** Single-use links: an invite for a new person, or a password reset for an existing one. */
export const invites = sqliteTable("invites", {
  ...base(),
  purpose: text("purpose", { enum: ["invite", "reset"] }).notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  email: text("email").notNull(),
  role: text("role", { enum: ROLES }).notNull(),
  userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
  createdBy: text("created_by").notNull(),
  expiresAt: time("expires_at").notNull(),
  usedAt: time("used_at"),
});

/** Counts tries per key in a time window. Keys are one-way hashes, never an address or email. */
export const attempts = sqliteTable("attempts", {
  key: text("key").notNull(),
  windowStart: time("window_start").notNull(),
  times: integer("times").notNull(),
}, (t) => [primaryKey({ columns: [t.key, t.windowStart] })]);

/** One row, id "workspace". It exists only after setup, so its presence ends the setup code. */
export const workspace = sqliteTable("workspace", {
  ...base(),
  name: text("name").notNull(),
  currency: text("currency").notNull().default("USD"),
  timeZone: text("time_zone").notNull().default("America/New_York"),
  weekStartsOn: integer("week_starts_on").notNull().default(1),
  fiscalYearStartMonth: integer("fiscal_year_start_month").notNull().default(1),
  readersSeeTranscripts: flag("readers_see_transcripts").notNull().default(false),
  /** An owner confirmed that everyone on the company's calls is told and agrees. Without it, no transcript comes in. */
  callsConsentAt: time("calls_consent_at"),
  callsConsentBy: text("calls_consent_by"),
  /** Transcripts older than this are deleted. Quotes that a person approved stay. */
  transcriptDays: integer("transcript_days").notNull().default(180),
  /** The approved weekly review also goes to Slack. */
  reviewToSlack: flag("review_to_slack").notNull().default(false),
  /** A chat with Ask that nobody has continued for this long is deleted. */
  chatDays: integer("chat_days").notNull().default(90),
  /** What needs someone goes to Slack once each morning, as one message. */
  morningNote: flag("morning_note").notNull().default(false),
  /** Prices depend on how much a customer uses, so the price calculator makes sense. */
  sellsByUsage: flag("sells_by_usage").notNull().default(false),
  /** For the signup report: the steps in their order, and who doesn't count, such as staff and testers. */
  signupRulesJson: json<Json>("signup_rules_json"),
});

export const moduleSettings = sqliteTable("module_settings", {
  ...base(), // id is the module name
  enabled: flag("enabled").notNull(),
  recipe: text("recipe"),
});

// --- Layer 1: data ---

export const sources = sqliteTable("sources", {
  ...base(),
  kind: text("kind").notNull(),
  route: text("route", { enum: ["corsair", "direct", "csv", "sample"] }).notNull(),
  label: text("label").notNull(),
  status: text("status", { enum: ["connected", "needs_attention", "disconnected"] }).notNull(),
  secretEncrypted: text("secret_encrypted"),
  allowedActions: json<string[]>("allowed_actions").notNull(),
  lastOkAt: time("last_ok_at"),
  /** A second key, only for changes a person approved in Clean-up. The reading key can't change anything. */
  writeSecretEncrypted: text("write_secret_encrypted"),
  writesOn: flag("writes_on").notNull().default(false),
  /** How many of the last days each sync reads again, because a tool adds to them later. Empty means the standard for that tool. */
  reloadDays: integer("reload_days"),
  /** Which kinds of activity an owner chose to copy from the CRM, such as "note", and of which kinds the text too, such as "note_text". Empty means none has been chosen. */
  activityKinds: json<string[]>("activity_kinds"),
  /** What the key may not read, found at the last sync, such as "owners". The page says what is missing because of it. */
  missingRights: json<string[]>("missing_rights"),
  /** How often it syncs. Empty means the standard for that tool, 0 only by hand. */
  syncHours: integer("sync_hours"),
  /** What comes in, and which of the company's own fields holds what, such as the reason a deal was lost. */
  syncRulesJson: json<Json>("sync_rules_json"),
});

const synced = () => ({
  ...base(),
  sourceId: text("source_id").notNull().references(() => sources.id),
  externalId: text("external_id").notNull(),
});

export const syncRuns = sqliteTable("sync_runs", {
  ...base(),
  sourceId: text("source_id").notNull().references(() => sources.id),
  workflowId: text("workflow_id"),
  started: time("started").notNull(),
  finished: time("finished"),
  rowsIn: integer("rows_in").notNull().default(0),
  rowsSkipped: integer("rows_skipped").notNull().default(0),
  status: text("status", { enum: ["running", "ok", "partial", "failed"] }).notNull(),
  errorPlain: text("error_plain"),
}, (t) => [index("sync_runs_source").on(t.sourceId, t.started)]);

export const syncCursors = sqliteTable("sync_cursors", {
  ...base(),
  sourceId: text("source_id").notNull().references(() => sources.id),
  object: text("object").notNull(),
  position: text("position"),
  updatedThrough: time("updated_through"),
}, (t) => [uniqueIndex("sync_cursors_one").on(t.sourceId, t.object)]);

export const companies = sqliteTable("companies", {
  ...synced(),
  name: text("name").notNull(),
  domain: text("domain"),
  employees: integer("employees"),
  segment: text("segment"),
  ownerId: text("owner_id").references(() => owners.id, { onDelete: "set null" }),
  region: text("region"),
  /** Days, from a CRM field that an owner picked or from a file. Never guessed. */
  contractStartsOn: text("contract_starts_on"),
  renewsOn: text("renews_on"),
  /** Up to 20 of the company's own CRM fields, by the name they have there. */
  extraJson: json<Record<string, string | number | boolean | null>>("extra_json"),
}, (t) => [index("companies_owner").on(t.ownerId), index("companies_renews").on(t.renewsOn), uniqueIndex("companies_external").on(t.sourceId, t.externalId), index("companies_domain").on(t.domain)]);

export const people = sqliteTable("people", {
  ...synced(),
  companyId: text("company_id").references(() => companies.id),
  name: text("name"),
  emailHash: text("email_hash"),
  emailEncrypted: text("email_encrypted"),
  isInternal: flag("is_internal").notNull().default(false),
  jobTitle: text("job_title"),
  ownerId: text("owner_id").references(() => owners.id, { onDelete: "set null" }),
  /** Since when they don't want emails, as the CRM says. */
  optedOutAt: time("opted_out_at"),
}, (t) => [index("people_owner").on(t.ownerId), uniqueIndex("people_external").on(t.sourceId, t.externalId), index("people_email").on(t.emailHash), index("people_company").on(t.companyId)]);

/** People who asked to be forgotten, as one-way fingerprints of an email or of a tool's own ID, so that no sync or upload brings them back. */
export const forgotten = sqliteTable("forgotten", {
  ...base(),
  fingerprint: text("fingerprint").notNull().unique(),
});

/**
 * The history of each source's deals, put together. It can always be made again from the deals, so it is in no backup and
 * no export. Triggers in migration 0008 end `is_fresh` whenever a deal, a change or a stage does change: src/metrics/history.ts.
 */
export const dealHistories = sqliteTable("deal_histories", {
  ...base(),
  id: text("id").primaryKey().references(() => sources.id, { onDelete: "cascade" }),
  isFresh: flag("is_fresh").notNull(),
  currency: text("currency").notNull(),
  /** A fingerprint of the rules it was made by. */
  rules: text("rules").notNull(),
  /** The highest row number of any deal then. */
  lastDeal: integer("last_deal"),
  withoutHistory: integer("without_history").notNull(),
});
/** One row for each moment a deal changed. States are those of src/metrics/deals.ts: s0 and a0 are the state and amount before, s1 and a1 after. */
export const dealSteps = sqliteTable("deal_steps", {
  /** The deal's row number. It takes far less room than its ID, and sorts faster. */
  id: integer("id").notNull(),
  sourceId: text("source_id").notNull().references(() => sources.id, { onDelete: "cascade" }),
  at: integer("at").notNull(),
  closeBefore: text("close_before"),
  closeAfter: text("close_after"),
  s0: integer("s0"),
  a0: integer("a0"),
  s1: integer("s1").notNull(),
  a1: integer("a1"),
}, (t) => [uniqueIndex("deal_steps_once").on(t.id, t.at)]);
export const leads = sqliteTable("leads", {
  ...synced(),
  companyId: text("company_id").references(() => companies.id),
  createdOn: time("created_on").notNull(),
  qualifiedOn: time("qualified_on"),
  source: text("source"),
  campaign: text("campaign"),
  createdByImport: flag("created_by_import").notNull().default(false),
  personId: text("person_id").references(() => people.id, { onDelete: "set null" }),
  ownerId: text("owner_id").references(() => owners.id, { onDelete: "set null" }),
}, (t) => [index("leads_person").on(t.personId), index("leads_owner").on(t.ownerId), uniqueIndex("leads_external").on(t.sourceId, t.externalId), index("leads_created").on(t.createdOn), index("leads_qualified").on(t.qualifiedOn), index("leads_company").on(t.companyId)]);

/** People who own deals and activity in the CRM. */
export const owners = sqliteTable("owners", {
  ...synced(),
  name: text("name"),
  emailHash: text("email_hash"),
  isActive: flag("is_active").notNull().default(true),
  /** The person in Groundroot who this is, if someone linked them. */
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
}, (t) => [uniqueIndex("owners_external").on(t.sourceId, t.externalId)]);

export const pipelines = sqliteTable("pipelines", {
  ...synced(),
  name: text("name").notNull(),
  position: integer("position").notNull(),
  isActive: flag("is_active").notNull().default(true),
}, (t) => [uniqueIndex("pipelines_external").on(t.sourceId, t.externalId)]);

/** A stage is known by its ID in the CRM, so a new name changes nothing else. */
export const stages = sqliteTable("stages", {
  ...synced(),
  pipelineId: text("pipeline_id").notNull().references(() => pipelines.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  position: integer("position").notNull(),
  isOpen: flag("is_open").notNull(),
  isWon: flag("is_won").notNull(),
  isActive: flag("is_active").notNull().default(true),
}, (t) => [uniqueIndex("stages_external").on(t.sourceId, t.externalId), index("stages_pipeline").on(t.pipelineId, t.position)]);

export const deals = sqliteTable("deals", {
  ...synced(),
  companyId: text("company_id").references(() => companies.id),
  name: text("name").notNull(),
  ownerRef: text("owner_ref"),
  stage: text("stage").notNull(),
  amount: integer("amount"),
  currency: text("currency").notNull().default("USD"),
  createdOn: time("created_on").notNull(),
  closedAt: time("closed_at"),
  closeDate: text("close_date"),
  source: text("source"),
  isOpen: flag("is_open").notNull(),
  isWon: flag("is_won").notNull(),
  deletedAt: time("deleted_at"),
  /** Empty for a deal from a file, or from before these were read. `stage` holds the name then. */
  ownerId: text("owner_id").references(() => owners.id, { onDelete: "set null" }),
  pipelineId: text("pipeline_id").references(() => pipelines.id, { onDelete: "set null" }),
  stageId: text("stage_id").references(() => stages.id, { onDelete: "set null" }),
  /** Why it was won or lost, as the CRM says. */
  closeReason: text("close_reason"),
  /** Up to 20 of the company's own CRM fields, by the name they have there. */
  extraJson: json<Record<string, string | number | boolean | null>>("extra_json"),
}, (t) => [index("deals_owner").on(t.ownerId), index("deals_stage").on(t.stageId), uniqueIndex("deals_external").on(t.sourceId, t.externalId), index("deals_open").on(t.isOpen), index("deals_closed").on(t.closedAt), index("deals_company").on(t.companyId)]);

export const dealEvents = sqliteTable("deal_events", {
  ...synced(),
  dealId: text("deal_id").notNull().references(() => deals.id),
  field: text("field", { enum: ["created", "stage", "amount", "close_date", "owner", "deleted"] }).notNull(),
  oldValue: text("old_value"),
  newValue: text("new_value"),
  happenedAt: time("happened_at").notNull(),
  origin: text("origin").notNull(),
}, (t) => [uniqueIndex("deal_events_external").on(t.sourceId, t.externalId), index("deal_events_deal").on(t.dealId, t.happenedAt), index("deal_events_time").on(t.happenedAt)]);

export const forms = sqliteTable("forms", {
  ...synced(),
  name: text("name").notNull(),
  kind: text("kind"),
  isActive: flag("is_active").notNull().default(true),
}, (t) => [uniqueIndex("forms_external").on(t.sourceId, t.externalId)]);

/** That something took place between us and a company. Only its header. What was written is in activity_text, if an owner wants that. */
export const activities = sqliteTable("activities", {
  ...synced(),
  kind: text("kind", { enum: ["email", "call", "meeting", "note", "task"] }).notNull(),
  direction: text("direction", { enum: ["in", "out"] }),
  happenedAt: time("happened_at").notNull(),
  ownerId: text("owner_id").references(() => owners.id, { onDelete: "set null" }),
  companyId: text("company_id").references(() => companies.id, { onDelete: "set null" }),
  dealId: text("deal_id").references(() => deals.id, { onDelete: "set null" }),
  personId: text("person_id").references(() => people.id, { onDelete: "set null" }),
  outcome: text("outcome"),
  subject: text("subject"),
}, (t) => [uniqueIndex("activities_external").on(t.sourceId, t.externalId), index("activities_company").on(t.companyId, t.happenedAt), index("activities_deal").on(t.dealId, t.happenedAt), index("activities_owner").on(t.ownerId, t.happenedAt), index("activities_time").on(t.happenedAt), index("activities_person").on(t.personId)]);

/**
 * What was written in the CRM about one activity, cleaned, for the kinds whose text an owner turned on. It goes with its
 * activity. Only src/crm-text reads and writes it. A row never changes: a new text gets a new row, so the search can't show an old one.
 */
export const activityText = sqliteTable("activity_text", {
  ...base(),
  activityId: text("activity_id").notNull().references(() => activities.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  expiresAt: time("expires_at").notNull(),
}, (t) => [uniqueIndex("activity_text_activity").on(t.activityId), index("activity_text_expires").on(t.expiresAt)]);

/** What a campaign was set to on a day, so that an old report can explain a change. external_id is made from the day and the campaign's own ID. */
export const settingsSnapshots = sqliteTable("settings_snapshots", {
  ...synced(),
  day: text("day").notNull(),
  campaignRef: text("campaign_ref").notNull(),
  name: text("name").notNull(),
  status: text("status"),
  budget: integer("budget"),
  currency: text("currency"),
}, (t) => [uniqueIndex("settings_snapshots_external").on(t.sourceId, t.externalId), index("settings_snapshots_campaign").on(t.campaignRef, t.day)]);

/** external_id is made from day, metric and dimensions, so a repeated sync updates the same row. */
export const dailyMetrics = sqliteTable("daily_metrics", {
  ...synced(),
  day: text("day").notNull(),
  source: text("source").notNull(),
  metric: text("metric").notNull(),
  dimensionsJson: json<Record<string, string>>("dimensions_json").notNull(),
  value: real("value").notNull(),
  isFinal: flag("is_final").notNull(),
}, (t) => [uniqueIndex("daily_metrics_external").on(t.sourceId, t.externalId), index("daily_metrics_metric").on(t.metric, t.day)]);

export const calls = sqliteTable("calls", {
  ...synced(),
  companyId: text("company_id").references(() => companies.id),
  dealId: text("deal_id").references(() => deals.id),
  title: text("title").notNull(),
  startedAt: time("started_at").notNull(),
  minutes: integer("minutes"),
  consentConfirmed: flag("consent_confirmed").notNull().default(false),
  matchConfidence: real("match_confidence"),
  fileKey: text("file_key"),
  /** Whether quotes were taken from it. Empty for a call without a transcript. */
  readState: text("read_state", { enum: ["waiting", "read", "failed"] }),
  readAt: time("read_at"),
  transcriptDeletedAt: time("transcript_deleted_at"),
  /** Why no quotes are taken from it, such as "internal" or "too_short". */
  leftOut: text("left_out"),
}, (t) => [uniqueIndex("calls_external").on(t.sourceId, t.externalId), index("calls_company").on(t.companyId, t.startedAt), index("calls_started").on(t.startedAt), index("calls_deal").on(t.dealId), index("calls_read").on(t.readState)]);

export const utterances = sqliteTable("utterances", {
  ...base(),
  callId: text("call_id").notNull().references(() => calls.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  speakerRef: text("speaker_ref").notNull(),
  isCustomer: flag("is_customer").notNull(),
  startSecond: integer("start_second"),
  text: text("text").notNull(),
}, (t) => [uniqueIndex("utterances_position").on(t.callId, t.position)]);

export const meetings = sqliteTable("meetings", {
  ...synced(),
  companyId: text("company_id").references(() => companies.id),
  startsAt: time("starts_at").notNull(),
  title: text("title").notNull(),
  guestsHashJson: json<string[]>("guests_hash_json").notNull(),
}, (t) => [uniqueIndex("meetings_external").on(t.sourceId, t.externalId), index("meetings_starts").on(t.startsAt), index("meetings_company").on(t.companyId)]);

export const campaigns = sqliteTable("campaigns", {
  ...base(),
  name: text("name").notNull(),
  goal: text("goal"),
  channel: text("channel").notNull(),
  startsOn: text("starts_on"),
  endsOn: text("ends_on"),
  budget: integer("budget"),
  currency: text("currency").notNull().default("USD"),
  linkTag: text("link_tag"),
  status: text("status", { enum: ["planned", "running", "paused", "ended"] }).notNull(),
  audience: text("audience"),
  ownerId: text("owner_id"),
  checklistJson: json<{ id: string; text: string; done: boolean }[]>("checklist_json"),
  linksJson: json<{ id: string; label: string; url: string }[]>("links_json"),
  plannedLeads: integer("planned_leads"),
  /** Other names that the same campaign goes by in the tools. */
  matchRules: json<string[]>("match_rules"),
  formIds: json<string[]>("form_ids"),
});

export const changes = sqliteTable("changes", {
  ...base(),
  happenedOn: text("happened_on").notNull(),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  channel: text("channel"),
  link: text("link"),
  origin: text("origin").notNull(),
}, (t) => [index("changes_day").on(t.happenedOn)]);

export const watchedPages = sqliteTable("watched_pages", {
  ...base(),
  url: text("url").notNull().unique(),
  kind: text("kind").notNull(),
  lastHash: text("last_hash"),
  lastSeenAt: time("last_seen_at"),
  title: text("title"),
  /** Tries in a row that didn't work. */
  misses: integer("misses").notNull().default(0),
  lastState: text("last_state", { enum: ["ok", "refused", "failed"] }),
  addedBy: text("added_by"),
});

/** What Google Search showed and how often it was clicked, by week. Only the searches and pages that count most are kept. */
export const searchRows = sqliteTable("search_rows", {
  ...base(),
  sourceId: text("source_id").notNull().references(() => sources.id),
  weekStart: text("week_start").notNull(),
  /** Empty for a search over all pages. */
  page: text("page").notNull().default(""),
  /** Empty for a page over all searches. */
  query: text("query").notNull().default(""),
  isBrand: flag("is_brand").notNull().default(false),
  clicks: integer("clicks").notNull(),
  impressions: integer("impressions").notNull(),
  /** The average place in the results, weighted by how often it was shown. */
  position: real("position").notNull(),
  isFinal: flag("is_final").notNull().default(true),
}, (t) => [uniqueIndex("search_rows_one").on(t.sourceId, t.weekStart, t.page, t.query), index("search_rows_page").on(t.page, t.weekStart)]);

/** The company's own public pages, from its website's list of pages. */
export const sitePages = sqliteTable("site_pages", {
  ...base(),
  url: text("url").notNull().unique(),
  title: text("title"),
  /** An article, or any other kind of page. */
  kind: text("kind"),
  publishedOn: text("published_on"),
  changedOn: text("changed_on"),
  words: integer("words"),
  firstSeenAt: time("first_seen_at").notNull(),
  lastSeenAt: time("last_seen_at").notNull(),
  /** From an uploaded file: how many other websites link to it, and as of which day. */
  linksIn: integer("links_in"),
  linksOn: text("links_on"),
  /** What Google says about it: indexed, not indexed, or not known yet. */
  indexState: text("index_state"),
  indexCheckedAt: time("index_checked_at"),
}, (t) => [index("site_pages_checked").on(t.indexCheckedAt)]);

/** Similar pages that were launched together and are judged together. */
export const pageGroups = sqliteTable("page_groups", {
  ...base(),
  name: text("name").notNull(),
  /** The start of their addresses, with "*" for any part. Or a list. */
  pattern: text("pattern"),
  urlsJson: json<string[]>("urls_json"),
  launchedOn: text("launched_on").notNull(),
  /** Set before the launch: after how many days to decide, and what has to be true by then. */
  ruleJson: json<Json>("rule_json").notNull(),
  decision: text("decision", { enum: ["continue", "pause", "stop"] }),
  decidedBy: text("decided_by").references(() => user.id, { onDelete: "set null" }),
  decidedAt: time("decided_at"),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
});

/** A place on one of the company's own pages where a link to another one would help. A person adds the link on the website. */
export const linkSuggestions = sqliteTable("link_suggestions", {
  ...base(),
  fromUrl: text("from_url").notNull(),
  toUrl: text("to_url").notNull(),
  /** Stands word for word on the page. */
  phrase: text("phrase").notNull(),
  sentence: text("sentence").notNull(),
  status: text("status", { enum: ["open", "approved", "rejected"] }).notNull(),
  decidedBy: text("decided_by").references(() => user.id, { onDelete: "set null" }),
  decidedAt: time("decided_at"),
}, (t) => [uniqueIndex("link_suggestions_one").on(t.fromUrl, t.toUrl), index("link_suggestions_status").on(t.status)]);

/** What buyers ask an AI assistant, without the company's name in it. */
export const aiQuestions = sqliteTable("ai_questions", {
  ...base(),
  question: text("question").notNull().unique(),
  isActive: flag("is_active").notNull().default(true),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
});

/** What an AI model answered, once a month for each question and provider. */
export const aiAnswers = sqliteTable("ai_answers", {
  ...base(),
  questionId: text("question_id").notNull().references(() => aiQuestions.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  model: text("model"),
  month: text("month").notNull(),
  askedAt: time("asked_at").notNull(),
  answer: text("answer").notNull(),
  /** Which companies it names, in their order. */
  namedJson: json<Json>("named_json").notNull(),
  /** Which pages it gives as sources. */
  citedJson: json<Json>("cited_json").notNull(),
  /** Sentences about the company that don't fit an approved fact, and what a person said about each. */
  claimsJson: json<Json>("claims_json").notNull(),
}, (t) => [uniqueIndex("ai_answers_one").on(t.questionId, t.provider, t.month)]);

/** Someone who signed up for the product. No name or email, only one-way fingerprints. */
export const signups = sqliteTable("signups", {
  ...synced(),
  signedUpAt: time("signed_up_at").notNull(),
  lastSeenAt: time("last_seen_at"),
  companyId: text("company_id").references(() => companies.id, { onDelete: "set null" }),
  leadId: text("lead_id").references(() => leads.id, { onDelete: "set null" }),
  /** Each setup step with the time it was first done. */
  stepsJson: json<Record<string, number>>("steps_json").notNull(),
  /** Why this one doesn't count, such as "staff". */
  leftOut: text("left_out"),
}, (t) => [uniqueIndex("signups_source").on(t.sourceId, t.externalId), index("signups_at").on(t.signedUpAt), index("signups_company").on(t.companyId), index("signups_lead").on(t.leadId)]);

/** One sentence from a team chat channel that an owner picked, kept because it says something about the product or a buyer. Never the whole channel. */
export const teamMessages = sqliteTable("team_messages", {
  ...synced(),
  channel: text("channel").notNull(),
  text: text("text").notNull(),
  link: text("link"),
  saidAt: time("said_at").notNull(),
  /** Whoever wrote it, if they have an account here. */
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  roleGroup: text("role_group"),
}, (t) => [uniqueIndex("team_messages_source").on(t.sourceId, t.externalId), index("team_messages_said").on(t.saidAt), index("team_messages_user").on(t.userId)]);

export const metricSnapshots = sqliteTable("metric_snapshots", {
  ...base(),
  weekStart: text("week_start").notNull(),
  metric: text("metric").notNull(),
  dimensionsJson: json<Record<string, string>>("dimensions_json").notNull(),
  value: real("value"),
  definitionVersion: integer("definition_version").notNull(),
  complete: flag("complete").notNull(),
}, (t) => [uniqueIndex("metric_snapshots_one").on(t.weekStart, t.metric, t.dimensionsJson, t.definitionVersion)]);

// --- Layer 2: brain ---

export const FACT_TYPES = ["company", "product", "ideal_customer", "persona", "positioning", "price", "competitor", "proof", "definition", "target", "tone", "feature", "buyer_question", "message_rule"] as const;

/** A finished report, kept so that the page opens at once. Made again after each sync, and safe to delete at any time. */
export const reportCache = sqliteTable("report_cache", {
  ...base(), // id is the report and what it was asked for
  report: text("report").notNull(),
  builtAt: time("built_at").notNull(),
  dataThrough: text("data_through"),
  bodyJson: json<Json>("body_json").notNull(),
}, (t) => [index("report_cache_report").on(t.report)]);

export const facts = sqliteTable("facts", {
  ...base(),
  key: text("key").notNull(),
  type: text("type", { enum: FACT_TYPES }).notNull(),
  statement: text("statement").notNull(),
  valueJson: json<Json>("value_json"),
  status: text("status", { enum: ["draft", "approved", "retired"] }).notNull(),
  ownerId: text("owner_id"),
  approvedBy: text("approved_by"),
  approvedAt: time("approved_at"),
  reviewBy: text("review_by"),
  supersedesId: text("supersedes_id"),
  /** Internal facts never reach a draft, a shared link or anything else that leaves the team. */
  audience: text("audience", { enum: ["public", "internal"] }).notNull().default("public"),
  /** The sentence to say to a buyer. Notes for the team stay in the statement. */
  sayLine: text("say_line"),
  /** When a person last said that it's still right. Empty means since it was approved. */
  lastConfirmedAt: time("last_confirmed_at"),
}, (t) => [index("facts_key").on(t.key, t.status), uniqueIndex("facts_one_approved").on(t.key).where(sql`status = 'approved'`)]);

/** A change to a fact that new evidence points to. Only a person can accept it. Changes to other tools are in `proposals`. */
export const proposedChanges = sqliteTable("proposed_changes", {
  ...base(),
  factId: text("fact_id").references(() => facts.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["new", "edit", "retire"] }).notNull(),
  changeJson: json<Json>("change_json").notNull(),
  evidenceJson: json<Json>("evidence_json").notNull(),
  saidByRole: text("said_by_role"),
  /** Of the fact and the change, so that a rejected idea doesn't come back. */
  fingerprint: text("fingerprint").notNull().unique(),
  status: text("status", { enum: ["open", "accepted", "rejected"] }).notNull(),
  decidedBy: text("decided_by").references(() => user.id, { onDelete: "set null" }),
  decidedAt: time("decided_at"),
}, (t) => [index("proposed_changes_status").on(t.status), index("proposed_changes_fact").on(t.factId)]);

export const factSources = sqliteTable("fact_sources", {
  ...base(),
  factId: text("fact_id").notNull().references(() => facts.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  ref: text("ref").notNull(),
  quote: text("quote"),
  seenAt: time("seen_at").notNull(),
}, (t) => [index("fact_sources_fact").on(t.factId)]);

export const documents = sqliteTable("documents", {
  ...base(),
  slug: text("slug").notNull(),
  title: text("title").notNull(),
  markdown: text("markdown").notNull(),
  version: integer("version").notNull(),
  editedBy: text("edited_by"),
}, (t) => [uniqueIndex("documents_version").on(t.slug, t.version)]);

export const decisions = sqliteTable("decisions", {
  ...base(),
  kind: text("kind").notNull(),
  question: text("question").notNull(),
  optionAJson: json<Json>("option_a_json").notNull(),
  optionBJson: json<Json>("option_b_json").notNull(),
  evidenceJson: json<Json>("evidence_json").notNull(),
  status: text("status", { enum: ["open", "decided", "dismissed"] }).notNull(),
  chosen: text("chosen"),
  reason: text("reason"),
  decidedBy: text("decided_by"),
}, (t) => [index("decisions_status").on(t.status)]);

// --- Layer 3: modules ---

export const moduleRuns = sqliteTable("module_runs", {
  ...base(),
  module: text("module").notNull(),
  started: time("started").notNull(),
  finished: time("finished"),
  status: text("status", { enum: ["running", "ok", "partial", "failed"] }).notNull(),
  inputIdsJson: json<string[]>("input_ids_json").notNull(),
  errorPlain: text("error_plain"),
}, (t) => [index("module_runs_module").on(t.module, t.started)]);

export const outputs = sqliteTable("outputs", {
  ...base(),
  module: text("module").notNull(),
  kind: text("kind").notNull(),
  subjectRef: text("subject_ref"),
  bodyJson: json<Json>("body_json").notNull(),
  sourcesJson: json<Json>("sources_json").notNull(),
  status: text("status", { enum: ["draft", "approved", "dismissed"] }).notNull(),
  approvedBy: text("approved_by"),
  approvedAt: time("approved_at"),
  createdBy: text("created_by"),
  /** A draft on a legal, tax, medical or money topic needs a person to take responsibility for it. */
  signedOffBy: text("signed_off_by"),
  signedOffAt: time("signed_off_at"),
}, (t) => [index("outputs_module").on(t.module, t.kind, t.createdAt)]);

/** What to write about next. */
export const topics = sqliteTable("topics", {
  ...base(),
  title: text("title").notNull(),
  brief: text("brief"),
  status: text("status", { enum: ["idea", "planned", "writing", "done", "dropped"] }).notNull(),
  /** Where it came from: a search we don't show up for, a buyer's question, or a person. */
  origin: text("origin", { enum: ["search", "question", "person"] }).notNull(),
  originRef: text("origin_ref"),
  /** So that the same idea isn't added twice, also after someone dropped it. */
  fingerprint: text("fingerprint").notNull().unique(),
  dueOn: text("due_on"),
  ownerId: text("owner_id").references(() => user.id, { onDelete: "set null" }),
  outputId: text("output_id").references(() => outputs.id, { onDelete: "set null" }),
}, (t) => [index("topics_status").on(t.status), index("topics_owner").on(t.ownerId), index("topics_output").on(t.outputId)]);

/** How someone writes, and the stories that they agreed may be told. Only they can approve it. */
export const voiceProfiles = sqliteTable("voice_profiles", {
  ...base(),
  userId: text("user_id").notNull().unique().references(() => user.id, { onDelete: "cascade" }),
  howJson: json<Json>("how_json").notNull(),
  storiesJson: json<Json>("stories_json").notNull(),
  approvedAt: time("approved_at"),
});

/** What the quality check found in one version of a draft. */
export const reviewComments = sqliteTable("review_comments", {
  ...base(),
  outputId: text("output_id").notNull().references(() => outputs.id, { onDelete: "cascade" }),
  /** Which version of the text it is about. */
  textHash: text("text_hash").notNull(),
  pass: text("pass", { enum: ["filler", "machine", "buyer", "stop"] }).notNull(),
  grade: text("grade", { enum: ["must", "should", "small"] }).notNull(),
  quote: text("quote").notNull(),
  note: text("note").notNull(),
  status: text("status", { enum: ["open", "fixed", "dismissed"] }).notNull(),
  decidedBy: text("decided_by").references(() => user.id, { onDelete: "set null" }),
}, (t) => [index("review_comments_output").on(t.outputId, t.textHash)]);

/** An AI skill, prompt or recipe that someone shares with the team. It is only ever text, and never run. */
export const libraryItems = sqliteTable("library_items", {
  ...base(),
  kind: text("kind", { enum: ["skill", "prompt", "recipe"] }).notNull(),
  title: text("title").notNull(),
  purpose: text("purpose").notNull(),
  needs: text("needs"),
  worksWith: json<string[]>("works_with").notNull(),
  body: text("body").notNull(),
  status: text("status", { enum: ["waiting", "approved", "refused", "retired"] }).notNull(),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
  approvedBy: text("approved_by").references(() => user.id, { onDelete: "set null" }),
  approvedAt: time("approved_at"),
}, (t) => [index("library_items_status").on(t.status)]);

export const findings = sqliteTable("findings", {
  ...base(),
  outputId: text("output_id").notNull().references(() => outputs.id, { onDelete: "cascade" }),
  metric: text("metric").notNull(),
  direction: text("direction", { enum: ["up", "down", "flat"] }).notNull(),
  size: real("size"),
  noiseCheck: text("noise_check").notNull(),
  contributorsJson: json<Json>("contributors_json").notNull(),
}, (t) => [index("findings_output").on(t.outputId)]);

export const reasons = sqliteTable("reasons", {
  ...base(),
  findingId: text("finding_id").notNull().references(() => findings.id, { onDelete: "cascade" }),
  grade: text("grade", { enum: ["shown", "said", "same_time"] }).notNull(),
  statementJson: json<Json>("statement_json").notNull(),
  evidenceIdsJson: json<string[]>("evidence_ids_json").notNull(),
  ownerVerdict: text("owner_verdict", { enum: ["right", "wrong"] }),
}, (t) => [index("reasons_finding").on(t.findingId)]);

export const quotes = sqliteTable("quotes", {
  ...base(),
  utteranceId: text("utterance_id").references(() => utterances.id, { onDelete: "set null" }),
  companyId: text("company_id").references(() => companies.id),
  topic: text("topic").notNull(),
  text: text("text").notNull(),
  startSecond: integer("start_second"),
  approvedForUse: flag("approved_for_use").notNull().default(false),
  /** What it says, in one line. Written by the AI, never shown as the customer's words. */
  summary: text("summary"),
  /** Kept when the transcript is deleted, so a quote still knows its call and day. */
  callId: text("call_id").references(() => calls.id, { onDelete: "set null" }),
  saidOn: text("said_on"),
  /** Finer than `topic`, for copywriters. */
  theme: text("theme"),
  speakerRoleGroup: text("speaker_role_group"),
  companyType: text("company_type"),
  callType: text("call_type"),
  isStrong: flag("is_strong"),
  /** Word for word. False if it was lightly trimmed. */
  exact: flag("exact"),
}, (t) => [index("quotes_topic").on(t.topic), index("quotes_company").on(t.companyId), index("quotes_utterance").on(t.utteranceId), index("quotes_call").on(t.callId)]);

export const proposals = sqliteTable("proposals", {
  ...base(),
  targetTool: text("target_tool").notNull(),
  recordRef: text("record_ref").notNull(),
  field: text("field").notNull(),
  oldValue: text("old_value"),
  newValue: text("new_value"),
  why: text("why").notNull(),
  status: text("status", { enum: ["open", "approved", "dismissed", "applied", "undone", "failed"] }).notNull(),
  decidedBy: text("decided_by"),
  undoneAt: time("undone_at"),
  kind: text("kind"),
  /** The connection it belongs to. Not called source_id: that name marks rows that a sync owns. */
  connectionId: text("connection_id"),
  /** The record in the tool: its kind and the tool's own ID. */
  recordKind: text("record_kind"),
  externalId: text("external_id"),
  /** Proposals approved together, 100 at most. */
  batchId: text("batch_id"),
  decidedAt: time("decided_at"),
  appliedAt: time("applied_at"),
  errorCode: text("error_code"),
}, (t) => [index("proposals_status").on(t.status), index("proposals_batch").on(t.batchId), index("proposals_record").on(t.connectionId, t.recordKind, t.externalId)]);

/** Private links to an approved output, for people without an account. Only a one-way fingerprint of the link is kept. */
export const sharedLinks = sqliteTable("shared_links", {
  ...base(),
  outputId: text("output_id").notNull().references(() => outputs.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  showNames: flag("show_names").notNull().default(false),
  createdBy: text("created_by"),
  expiresAt: time("expires_at").notNull(),
  revokedAt: time("revoked_at"),
}, (t) => [index("shared_links_output").on(t.outputId)]);

/** One trigger joined to one action, both from a short list in the code. */
export const automations = sqliteTable("automations", {
  ...base(),
  name: text("name").notNull(),
  triggerKind: text("trigger_kind").notNull(),
  triggerJson: json<Json>("trigger_json").notNull(),
  actionKind: text("action_kind").notNull(),
  actionJson: json<Json>("action_json").notNull(),
  enabled: flag("enabled").notNull(),
  createdBy: text("created_by"),
  /** A rule runs in code. A routine asks the AI each time, and only reads. */
  mode: text("mode", { enum: ["rule", "routine"] }).notNull().default("rule"),
  /** The whole automation as one text file. The builder shows the same thing. */
  skillText: text("skill_text"),
  scheduleJson: json<Json>("schedule_json"),
  conditionsJson: json<Json>("conditions_json"),
  stepsJson: json<Json>("steps_json"),
  /** Who hears it: a channel, or people of the team. Empty means the one channel of the webhook, as before. */
  targetJson: json<Json>("target_json"),
  /** For a routine, in US dollars. */
  dailyLimitUsd: real("daily_limit_usd"),
});

/** `event_key` names what set it off, so the same event never acts twice. */
export const automationRuns = sqliteTable("automation_runs", {
  ...base(),
  automationId: text("automation_id").notNull().references(() => automations.id, { onDelete: "cascade" }),
  eventKey: text("event_key").notNull(),
  happenedAt: time("happened_at").notNull(),
  status: text("status", { enum: ["running", "ok", "failed"] }).notNull(),
  errorCode: text("error_code"),
  /** What a routine wrote, what it looked at, and what it cost. */
  outputId: text("output_id").references(() => outputs.id, { onDelete: "set null" }),
  readJson: json<Json>("read_json"),
  costEstimate: real("cost_estimate"),
}, (t) => [index("automation_runs_output").on(t.outputId), uniqueIndex("automation_runs_once").on(t.automationId, t.eventKey), index("automation_runs_time").on(t.happenedAt)]);

/** Who of the customer is involved in a deal. */
export const dealPeople = sqliteTable("deal_people", {
  ...base(),
  dealId: text("deal_id").notNull().references(() => deals.id, { onDelete: "cascade" }),
  personId: text("person_id").notNull().references(() => people.id, { onDelete: "cascade" }),
  /** Linked in the CRM. A sync takes away only such links, and never one that a person made here. */
  inCrm: flag("in_crm").notNull(),
  /** The role as the CRM says it. */
  crmRole: text("crm_role"),
  /** The role that someone of the team set here. It wins. A guess from a job title isn't saved. */
  role: text("role", { enum: ["decides", "pays", "uses", "checks"] }),
  setBy: text("set_by").references(() => user.id, { onDelete: "set null" }),
}, (t) => [uniqueIndex("deal_people_one").on(t.dealId, t.personId), index("deal_people_person").on(t.personId)]);

/** A named list of companies that a team works. */
export const accountLists = sqliteTable("account_lists", {
  ...base(),
  name: text("name").notNull(),
  ownerId: text("owner_id").references(() => user.id, { onDelete: "set null" }),
  /** What it was made from, if that was a filter. The list doesn't change by itself. */
  filterJson: json<Json>("filter_json"),
  /** Look each week at what these companies publish. */
  watchNews: flag("watch_news").notNull().default(false),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
});
export const accountListCompanies = sqliteTable("account_list_companies", {
  ...base(),
  listId: text("list_id").notNull().references(() => accountLists.id, { onDelete: "cascade" }),
  companyId: text("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  addedBy: text("added_by").references(() => user.id, { onDelete: "set null" }),
}, (t) => [uniqueIndex("account_list_companies_one").on(t.listId, t.companyId), index("account_list_companies_company").on(t.companyId)]);

/** Who gets a new lead. The first rule that fits decides, and only suggests. */
export const routingRules = sqliteTable("routing_rules", {
  ...base(),
  position: integer("position").notNull(),
  name: text("name").notNull(),
  enabled: flag("enabled").notNull(),
  /** Which leads it is for, such as a region, a size or an industry. */
  conditionsJson: json<Json>("conditions_json").notNull(),
  /** One owner in the CRM, or several who take turns. */
  ownerIdsJson: json<string[]>("owner_ids_json").notNull(),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
}, (t) => [index("routing_rules_position").on(t.position)]);

/** A list of people that was checked before a campaign. Only counts stay here. The file is in R2, encrypted, and goes after a day. */
export const checkedLists = sqliteTable("checked_lists", {
  ...base(),
  name: text("name").notNull(),
  campaignId: text("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  verdict: text("verdict", { enum: ["go", "fix", "stop"] }),
  countsJson: json<Json>("counts_json"),
  /** Empty once the file is deleted. */
  fileKey: text("file_key"),
  expiresAt: time("expires_at").notNull(),
  createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
}, (t) => [index("checked_lists_expires").on(t.expiresAt), index("checked_lists_campaign").on(t.campaignId)]);

/** Someone who doesn't want emails, as a one-way fingerprint. It keeps them out of the next list. */
export const optOuts = sqliteTable("opt_outs", {
  ...base(),
  emailHash: text("email_hash").notNull().unique(),
  /** Where we know it from: a results file, or a person. What the CRM says is in `people`. */
  origin: text("origin", { enum: ["results", "person"] }).notNull(),
  optedOutAt: time("opted_out_at").notNull(),
});

/** Someone on the list of an event. Deleted when the time ends that an owner set. */
export const eventPeople = sqliteTable("event_people", {
  ...base(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  emailHash: text("email_hash").notNull(),
  emailEncrypted: text("email_encrypted").notNull(),
  nameEncrypted: text("name_encrypted"),
  companyId: text("company_id").references(() => companies.id, { onDelete: "set null" }),
  personId: text("person_id").references(() => people.id, { onDelete: "set null" }),
  /** Each only if a list says so. Someone who signed up didn't come unless `came` is true. */
  invited: flag("invited").notNull().default(false),
  signedUp: flag("signed_up").notNull().default(false),
  came: flag("came").notNull().default(false),
  talked: flag("talked").notNull().default(false),
  expiresAt: time("expires_at").notNull(),
}, (t) => [uniqueIndex("event_people_one").on(t.campaignId, t.emailHash), index("event_people_hash").on(t.emailHash), index("event_people_company").on(t.companyId), index("event_people_person").on(t.personId), index("event_people_expires").on(t.expiresAt)]);

/** What happened to one email of a series, from the file of the tool that sent it. A file loaded twice counts once. */
export const emailResults = sqliteTable("email_results", {
  ...base(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  emailHash: text("email_hash").notNull(),
  personId: text("person_id").references(() => people.id, { onDelete: "set null" }),
  /** Which email of the series, from 1, and which version of it. */
  step: integer("step").notNull(),
  version: text("version", { enum: ["A", "B"] }).notNull(),
  event: text("event", { enum: ["delivered", "bounced", "replied", "opted_out"] }).notNull(),
  happenedOn: text("happened_on"),
}, (t) => [uniqueIndex("email_results_one").on(t.campaignId, t.emailHash, t.step, t.event), index("email_results_hash").on(t.emailHash), index("email_results_person").on(t.personId)]);

/** From billing. Never a card, a bank or an address. */
export const subscriptions = sqliteTable("subscriptions", {
  ...synced(),
  /** The customer's ID in the billing tool. */
  customerRef: text("customer_ref").notNull(),
  companyId: text("company_id").references(() => companies.id, { onDelete: "set null" }),
  product: text("product"),
  status: text("status", { enum: ["trial", "active", "late", "paused", "ended"] }).notNull(),
  /** What it brings each month. A yearly price is divided by 12. */
  monthlyAmount: integer("monthly_amount").notNull(),
  currency: text("currency").notNull(),
  startedOn: text("started_on").notNull(),
  renewsOn: text("renews_on"),
  endedOn: text("ended_on"),
}, (t) => [uniqueIndex("subscriptions_external").on(t.sourceId, t.externalId), index("subscriptions_company").on(t.companyId)]);
/** One customer's revenue in a month, in one currency. external_id is made from the customer, the month and the currency. */
export const revenueMonths = sqliteTable("revenue_months", {
  ...synced(),
  customerRef: text("customer_ref").notNull(),
  companyId: text("company_id").references(() => companies.id, { onDelete: "set null" }),
  month: text("month").notNull(),
  currency: text("currency").notNull(),
  /** What the subscriptions bring each month, at the end of this one. */
  recurring: integer("recurring").notNull(),
  billed: integer("billed").notNull(),
  paid: integer("paid").notNull(),
}, (t) => [uniqueIndex("revenue_months_external").on(t.sourceId, t.externalId), index("revenue_months_month").on(t.month), index("revenue_months_company").on(t.companyId, t.month)]);

/** That a customer asked for help. Never what they wrote, and not who did. */
export const tickets = sqliteTable("tickets", {
  ...synced(),
  companyId: text("company_id").references(() => companies.id, { onDelete: "set null" }),
  openedAt: time("opened_at").notNull(),
  closedAt: time("closed_at"),
  state: text("state", { enum: ["open", "waiting", "closed"] }).notNull(),
  isUrgent: flag("is_urgent").notNull().default(false),
  /** A topic or tag from the support tool. */
  topic: text("topic"),
}, (t) => [uniqueIndex("tickets_external").on(t.sourceId, t.externalId), index("tickets_company").on(t.companyId, t.openedAt), index("tickets_opened").on(t.openedAt)]);

/** Something a company on a list published about itself. About companies, never about a person. */
export const companyNews = sqliteTable("company_news", {
  ...base(),
  companyId: text("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["funding", "product", "place", "hiring", "tool", "merger"] }).notNull(),
  title: text("title").notNull(),
  /** Stands word for word on the page. */
  sentence: text("sentence").notNull(),
  url: text("url").notNull(),
  happenedOn: text("happened_on"),
  seenAt: time("seen_at").notNull(),
  /** So that the same news isn't added twice, also after someone dismissed it. */
  fingerprint: text("fingerprint").notNull().unique(),
  dismissedAt: time("dismissed_at"),
}, (t) => [index("company_news_company").on(t.companyId, t.seenAt), index("company_news_seen").on(t.seenAt)]);

/** Someone started a play. It stops at drafts and lists. */
export const playRuns = sqliteTable("play_runs", {
  ...base(),
  play: text("play").notNull(),
  subjectRef: text("subject_ref"),
  status: text("status", { enum: ["running", "waiting", "done", "stopped", "failed"] }).notNull(),
  /** Each step with its state and what it made. */
  stepsJson: json<Json>("steps_json").notNull(),
  /** What people did with the result. */
  outcome: text("outcome", { enum: ["used", "dropped"] }),
  errorCode: text("error_code"),
  startedBy: text("started_by").references(() => user.id, { onDelete: "set null" }),
}, (t) => [index("play_runs_play").on(t.play, t.createdAt)]);

/** An automation as it was, so that it can come back. */
export const automationVersions = sqliteTable("automation_versions", {
  ...base(),
  automationId: text("automation_id").notNull().references(() => automations.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  bodyJson: json<Json>("body_json").notNull(),
  changedBy: text("changed_by").references(() => user.id, { onDelete: "set null" }),
}, (t) => [uniqueIndex("automation_versions_one").on(t.automationId, t.version)]);
/** A step that comes later, such as "after 7 days, if it's still true". */
export const automationWaits = sqliteTable("automation_waits", {
  ...base(),
  automationId: text("automation_id").notNull().references(() => automations.id, { onDelete: "cascade" }),
  eventKey: text("event_key").notNull(),
  step: integer("step").notNull(),
  subjectRef: text("subject_ref"),
  /** What was true when it began to wait. */
  stateJson: json<Json>("state_json"),
  dueAt: time("due_at").notNull(),
  status: text("status", { enum: ["waiting", "done", "dropped"] }).notNull(),
}, (t) => [uniqueIndex("automation_waits_one").on(t.automationId, t.eventKey, t.step), index("automation_waits_due").on(t.status, t.dueAt)]);
/** Someone doesn't want to hear from this automation. */
export const automationMutes = sqliteTable("automation_mutes", {
  ...base(),
  automationId: text("automation_id").notNull().references(() => automations.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
}, (t) => [uniqueIndex("automation_mutes_one").on(t.automationId, t.userId), index("automation_mutes_user").on(t.userId)]);
/** A note kept back, so that several for one place become one message. */
export const notesWaiting = sqliteTable("notes_waiting", {
  ...base(),
  automationId: text("automation_id").notNull().references(() => automations.id, { onDelete: "cascade" }),
  eventKey: text("event_key").notNull(),
  /** A channel, or someone of the team by their ID here. Never an email. */
  targetKind: text("target_kind", { enum: ["channel", "person"] }).notNull(),
  targetRef: text("target_ref").notNull(),
  subjectRef: text("subject_ref"),
  text: text("text").notNull(),
  dueAt: time("due_at").notNull(),
  status: text("status", { enum: ["waiting", "sent", "dropped", "failed"] }).notNull(),
  errorCode: text("error_code"),
}, (t) => [uniqueIndex("notes_waiting_one").on(t.automationId, t.eventKey, t.targetKind, t.targetRef), index("notes_waiting_due").on(t.status, t.dueAt)]);

/** Personal keys for someone's own AI assistant. They only read, and follow the person's role. */
/** Someone dealt with a follow-up, or wants it back later. `item` says what it was about, such as the meeting or the deal. */
export const followupMarks = sqliteTable("followup_marks", {
  ...base(),
  item: text("item").notNull().unique(),
  action: text("action", { enum: ["done", "snooze"] }).notNull(),
  until: time("until"),
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
}, (t) => [index("followup_marks_until").on(t.until)]);

/** A conversation with Ask. Only the person who had it can open it. */
export const chats = sqliteTable("chats", {
  ...base(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  lastAt: time("last_at").notNull(),
}, (t) => [index("chats_user").on(t.userId, t.lastAt)]);

export const chatTurns = sqliteTable("chat_turns", {
  ...base(),
  chatId: text("chat_id").notNull().references(() => chats.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  question: text("question").notNull(),
  answerJson: json<Json>("answer_json"),
  /** The pages, reports and facts that the answer came from. */
  lookedAtJson: json<Json>("looked_at_json").notNull(),
}, (t) => [uniqueIndex("chat_turns_position").on(t.chatId, t.position)]);

export const personalKeys = sqliteTable("personal_keys", {
  ...base(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  keyHash: text("key_hash").notNull().unique(),
  lastFour: text("last_four").notNull(),
  expiresAt: time("expires_at").notNull(),
  lastUsedAt: time("last_used_at"),
  revokedAt: time("revoked_at"),
}, (t) => [index("personal_keys_user").on(t.userId)]);

/** Programs that asked to connect, such as Claude: what each one says about itself at its own web address. Nothing secret. */
export const oauthClients = sqliteTable("oauth_clients", {
  ...base(),
  /** The https address of that description. It is also the program's name in the sign-in. */
  clientId: text("client_id").notNull().unique(),
  name: text("name").notNull(),
  /** Where it may be sent back to. Compared letter by letter. */
  redirectUrisJson: json<string[]>("redirect_uris_json").notNull(),
  fetchedAt: time("fetched_at").notNull(),
});

/** One program that one person let in. It reads as that person until it ends. */
export const oauthConsents = sqliteTable("oauth_consents", {
  ...base(),
  clientId: text("client_id").notNull().references(() => oauthClients.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  /** The address that this is for. Nothing given out here opens another one. */
  resource: text("resource").notNull(),
  expiresAt: time("expires_at").notNull(),
  lastUsedAt: time("last_used_at"),
  endedAt: time("ended_at"),
}, (t) => [index("oauth_consents_user").on(t.userId), index("oauth_consents_client").on(t.clientId)]);

/** What a program holds for a connection: a code for a minute, then access for an hour and a renewal code. Only fingerprints. */
export const oauthTokens = sqliteTable("oauth_tokens", {
  ...base(),
  consentId: text("consent_id").notNull().references(() => oauthConsents.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["code", "access", "refresh"] }).notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: time("expires_at").notNull(),
  /** A code works once. Kept after that, because a second use means that someone else has it. */
  usedAt: time("used_at"),
  /** Only for the first code: what its exchange must show, and repeat. */
  challenge: text("challenge"),
  redirectUri: text("redirect_uri"),
}, (t) => [index("oauth_tokens_consent").on(t.consentId), index("oauth_tokens_expires").on(t.expiresAt)]);

export const aiRuns = sqliteTable("ai_runs", {
  ...base(),
  module: text("module").notNull(),
  model: text("model").notNull(),
  tokensIn: integer("tokens_in").notNull(),
  tokensOut: integer("tokens_out").notNull(),
  costEstimate: real("cost_estimate").notNull(),
  status: text("status", { enum: ["ok", "rejected", "failed"] }).notNull(),
}, (t) => [index("ai_runs_time").on(t.createdAt)]);

// --- Running the app ---

/** Rows can be added, never edited: triggers in the migration refuse changes and deletes. */
export const auditEvents = sqliteTable("audit_events", {
  ...base(),
  happenedAt: time("happened_at").notNull(),
  actorId: text("actor_id"),
  action: text("action").notNull(),
  targetKind: text("target_kind"),
  targetId: text("target_id"),
  result: text("result", { enum: ["ok", "refused", "failed"] }).notNull(),
  ipHash: text("ip_hash"),
}, (t) => [index("audit_events_time").on(t.happenedAt), index("audit_events_actor").on(t.actorId, t.happenedAt)]);

/** Codes only. Never a value, a message from a tool or any customer text. */
export const appErrors = sqliteTable("app_errors", {
  ...base(),
  fingerprint: text("fingerprint").notNull().unique(),
  code: text("code").notNull(),
  route: text("route").notNull(),
  version: text("version").notNull(),
  firstSeen: time("first_seen").notNull(),
  lastSeen: time("last_seen").notNull(),
  times: integer("times").notNull(),
}, (t) => [index("app_errors_last").on(t.lastSeen)]);

export const jobs = sqliteTable("jobs", {
  ...base(),
  name: text("name").notNull().unique(),
  lockedUntil: time("locked_until"),
  lockToken: text("lock_token"),
  lastDueKey: text("last_due_key"),
  lastOkAt: time("last_ok_at"),
  lastErrorCode: text("last_error_code"),
  failuresInARow: integer("failures_in_a_row").notNull().default(0),
});

export const alerts = sqliteTable("alerts", {
  ...base(),
  kind: text("kind").notNull(),
  subject: text("subject").notNull().default(""),
  openedAt: time("opened_at").notNull(),
  closedAt: time("closed_at"),
  sentTo: text("sent_to"),
}, (t) => [uniqueIndex("alerts_one_open").on(t.kind, t.subject).where(sql`closed_at is null`)]);
