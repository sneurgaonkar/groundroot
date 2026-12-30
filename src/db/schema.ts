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
}, (t) => [uniqueIndex("companies_external").on(t.sourceId, t.externalId), index("companies_domain").on(t.domain)]);

export const people = sqliteTable("people", {
  ...synced(),
  companyId: text("company_id").references(() => companies.id),
  name: text("name"),
  emailHash: text("email_hash"),
  emailEncrypted: text("email_encrypted"),
  isInternal: flag("is_internal").notNull().default(false),
}, (t) => [uniqueIndex("people_external").on(t.sourceId, t.externalId), index("people_email").on(t.emailHash), index("people_company").on(t.companyId)]);

/** People who asked to be forgotten, as one-way fingerprints of an email or of a tool's own ID, so that no sync or upload brings them back. */
export const forgotten = sqliteTable("forgotten", {
  ...base(),
  fingerprint: text("fingerprint").notNull().unique(),
});

export const leads = sqliteTable("leads", {
  ...synced(),
  companyId: text("company_id").references(() => companies.id),
  createdOn: time("created_on").notNull(),
  qualifiedOn: time("qualified_on"),
  source: text("source"),
  campaign: text("campaign"),
  createdByImport: flag("created_by_import").notNull().default(false),
}, (t) => [uniqueIndex("leads_external").on(t.sourceId, t.externalId), index("leads_created").on(t.createdOn), index("leads_qualified").on(t.qualifiedOn), index("leads_company").on(t.companyId)]);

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
}, (t) => [uniqueIndex("deals_external").on(t.sourceId, t.externalId), index("deals_open").on(t.isOpen), index("deals_closed").on(t.closedAt), index("deals_company").on(t.companyId)]);

export const dealEvents = sqliteTable("deal_events", {
  ...synced(),
  dealId: text("deal_id").notNull().references(() => deals.id),
  field: text("field", { enum: ["created", "stage", "amount", "close_date", "owner", "deleted"] }).notNull(),
  oldValue: text("old_value"),
  newValue: text("new_value"),
  happenedAt: time("happened_at").notNull(),
  origin: text("origin").notNull(),
}, (t) => [uniqueIndex("deal_events_external").on(t.sourceId, t.externalId), index("deal_events_deal").on(t.dealId, t.happenedAt), index("deal_events_time").on(t.happenedAt)]);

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
}, (t) => [uniqueIndex("calls_external").on(t.sourceId, t.externalId), index("calls_company").on(t.companyId, t.startedAt), index("calls_started").on(t.startedAt), index("calls_deal").on(t.dealId)]);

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
});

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

export const FACT_TYPES = ["company", "product", "ideal_customer", "persona", "positioning", "price", "competitor", "proof", "definition", "target", "tone"] as const;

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
}, (t) => [index("facts_key").on(t.key, t.status), uniqueIndex("facts_one_approved").on(t.key).where(sql`status = 'approved'`)]);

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
}, (t) => [index("outputs_module").on(t.module, t.kind, t.createdAt)]);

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
}, (t) => [index("quotes_topic").on(t.topic), index("quotes_company").on(t.companyId), index("quotes_utterance").on(t.utteranceId)]);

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
}, (t) => [index("proposals_status").on(t.status)]);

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
