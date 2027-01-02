// The agreement between the Worker and the screens: every address, what it
// takes and what it returns. Both sides import it, so they can't drift apart.
import { z } from "zod";
import { accountListsApi } from "./api/account-lists.ts";
import { newsApi } from "./api/news.ts";
import { accountsApi } from "./api/accounts.ts";
import { answersApi } from "./api/answers.ts";
import { linksApi } from "./api/links.ts";
import { askApi } from "./api/ask.ts";
import { assistantApi } from "./api/assistant.ts";
import { automationsApi } from "./api/automations.ts";
import { routinesApi } from "./api/routines.ts";
import { callsApi } from "./api/calls.ts";
import { campaignsApi } from "./api/campaigns.ts";
import { eventsApi } from "./api/events.ts";
import { listsApi } from "./api/lists.ts";
import { outreachApi } from "./api/outreach.ts";
import { groupsApi } from "./api/groups.ts";
import { cleanupApi } from "./api/cleanup.ts";
import { copyOutApi } from "./api/copy-out.ts";
import { learnApi } from "./api/learn.ts";
import { email, entryApi, id, instant, moduleView, name, pageView, role, signedIn, stepCode, typedPassword, workspaceView } from "./api/entry.ts";
import { followupsApi } from "./api/followups.ts";
import { leadershipApi } from "./api/leadership.ts";
import { opsApi } from "./api/ops.ts";
import { reportsApi } from "./api/reports.ts";
import { reviewApi } from "./api/review.ts";
import { signalsApi } from "./api/signals.ts";
import { syncingApi, syncTimes } from "./api/syncing.ts";
import { targetView } from "./api/targets.ts";
import { voicesApi } from "./api/voices.ts";
import { writeApi } from "./api/write.ts";
import { columnName, TABLE_KINDS, tableName } from "../connectors/warehouse/names.ts";
import { REGION_CODES } from "./regions.ts";
import { newSignupRules, signupRules } from "../signups/shape.ts";

export { answerPart, answerSource, answerView, askedView, chatRow, readyQuestion, turnView } from "./api/ask.ts";
export { errorBody, IN_PARTS, instant, moduleView, pageView, role, TWO_STEP_ROLES, workspaceView } from "./api/entry.ts";

const password = z.string().min(12, "Use at least 12 characters.").max(128, "Use 128 characters or fewer.");
const token = z.string().min(20).max(100);
const timeZone = z.string().max(64).refine((v) => { try { new Intl.DateTimeFormat("en-US", { timeZone: v }); return true; } catch { return false; } }, "Choose a time zone from the list.");


export const personView = z.object({ id, name: z.string(), email: z.string(), role, lastSeenAt: instant.nullable(), twoStep: z.boolean() });
export const inviteView = z.object({ id, purpose: z.enum(["invite", "reset"]), email: z.string(), role, expiresAt: instant });
export const linkView = z.object({ url: z.string(), expiresAt: instant });
export const auditView = z.object({ id, happenedAt: instant, actorName: z.string().nullable(), action: z.string(), targetKind: z.string().nullable(), targetId: z.string().nullable(), result: z.enum(["ok", "refused", "failed"]) });
export const alertView = z.object({ id, kind: z.string(), subject: z.string(), what: z.string(), next: z.string(), openedAt: instant });
export const backupView = z.object({ key: z.string(), createdAt: instant, bytes: z.number() });
/** Where the main database is, as Cloudflare says with its answers. Null if it doesn't say. */
const region = z.enum(REGION_CODES).nullable();
export const healthView = z.object({
  ok: z.boolean(), version: z.string(), databaseBytes: z.number().nullable(), databaseLimitBytes: z.number(),
  /** Plain row counts, not metrics: those come from src/metrics. Kinds with no rows are left out. */
  stored: z.array(z.object({ kind: z.enum(["companies", "leads", "deals", "calls", "meetings", "campaigns"]), rows: z.number() })),
  jobs: z.array(z.object({ name: z.string(), lastOkAt: instant.nullable(), lastErrorCode: z.string().nullable(), failuresInARow: z.number() })),
  sources: z.array(z.object({ id, label: z.string(), kind: z.string(), status: z.string(), lastOkAt: instant.nullable(), /** For a tool with daily numbers. */ newestDay: z.iso.date().nullable(), late: z.boolean() })),
  errors: z.array(z.object({ code: z.string(), route: z.string(), version: z.string(), times: z.number(), lastSeen: instant })),
  aiSpendUsd: z.number(),
  /** `answerMs` is how long the app waited for one small answer. `isFarFromYou` is about the person who looks, and isn't kept. */
  place: z.object({ region, answerMs: z.number(), isFarFromYou: z.boolean() }),
});
export const sampleView = z.object({ loaded: z.boolean(), counts: z.record(z.string(), z.number()) });
/** What a module's page gets. `page` is there when it isn't the module's own page. `body` has the shape the module's output.ts allows. */
export const modulePage = z.object({ module: moduleView, page: pageView.optional(), state: z.enum(["ready", "needs_data", "late"]), asOf: instant.nullable(), sample: z.boolean(), body: z.unknown() });

// --- Connections ---
const text = (max: number) => z.string().trim().min(1).max(max);
export const toolKind = z.enum(["hubspot", "salesforce", "attio", "pipedrive", "google_analytics", "search_console", "google_calendar", "outlook_calendar", "google_ads", "ad_spend", "email_files", "stripe", "billing_files", "other_crm", "seo_files", "fireflies", "fathom", "zoom", "granola", "call_files", "intercom", "zendesk", "ticket_files", "slack", "teams", "slack_channels", "posthog", "other_product", "bigquery", "openai", "anthropic", "perplexity"]);
export const routeName = z.enum(["direct", "csv"]);
const tableKind = z.enum(TABLE_KINDS);
export const recordKind = z.enum(["companies", "contacts", "deals", "days", "searches", "links", "meetings", "calls", "signups", "tickets", "subscriptions", "invoices"]);
export const accessNote = z.object({ reads: z.array(z.string()), wider: z.string().nullable(), passesThrough: z.array(z.object({ name: z.string(), sees: z.string() })) });
/** What happened in the newest sync. `missing` lists, in plain words, what didn't come in. */
export const syncView = z.object({
  id, status: z.enum(["running", "ok", "partial", "failed"]), started: instant, finished: instant.nullable(),
  rowsIn: z.number(), rowsSkipped: z.number(), missing: z.string().nullable(),
  progress: z.array(z.object({ object: z.string(), label: z.string(), done: z.boolean() })),
});
export const activityKind = z.enum(["email", "call", "meeting", "note", "task"]);
export const connectionView = z.object({
  id, kind: toolKind, route: routeName, label: z.string(),
  state: z.enum(["connected", "needs_choice", "needs_file", "needs_attention", "disconnected"]),
  /** For needs_attention: what happened and what to do next. */
  problem: z.object({ what: z.string(), next: z.string() }).nullable(),
  choice: z.string().nullable(), brandWords: z.array(z.string()).nullable(),
  /** The address that the key signs in as, which the owner lets in at the tool. Only for owners, and only where there is one. */
  email: z.string().nullable(),
  lastOkAt: instant.nullable(), late: z.boolean(), access: accessNote, sync: syncView.nullable(),
  /** For a tool with daily numbers. `stopped`: it syncs, and yet no new days come in. */
  newestDay: z.object({ day: z.iso.date(), stopped: z.boolean() }).nullable(),
  /** For Slack channels, and only for owners. A channel is read once its notice is posted. "unsure": Slack didn't say whether it was. */
  channels: z.array(z.object({ id: z.string(), label: z.string(), notice: z.enum(["none", "unsure", "posted"]) })).nullable(),
  /** How many of the last days each sync reads again. null where an owner can't choose it. */
  reloadDays: z.number().nullable(),
  /** What the key may not read, as the last sync found it, and how to add it. Everything else goes on. */
  missing: z.object({ title: z.string(), how: z.string(), stillWorks: z.string(), what: z.array(z.string()), steps: z.array(z.string()) }).nullable(),
  /** The Google Sheet that is read in place of a file, if there is one. Only for owners. */
  sheet: z.object({ name: z.string(), tab: z.string() }).nullable(),
  /** How often it syncs by itself. null for a file, a chat, and whatever isn't connected. */
  often: syncTimes.nullable(),
  /** What of a CRM an owner left out of the numbers, in plain sentences. */
  leftOut: z.array(z.string()),
  /** Fields of the company's own that are copied, by the name people see. null where none can be picked. `gone`: the last sync couldn't find one of them. */
  fields: z.object({ names: z.array(z.string()), gone: z.boolean() }).nullable(),
  /** The kinds of activity that an owner can pick, for a CRM that is connected with a key. */
  activity: z.array(z.object({ kind: activityKind, label: z.string(), chosen: z.boolean(), /** Is what was written copied too? null for a kind that has no text to copy. */ text: z.boolean().nullable() })).nullable(),
});
const helpLink = z.object({ title: z.string(), url: z.url() });
/** What to paste, and how to get it. */
export const keyHelp = z.object({
  label: z.string(), heading: z.string(), submit: z.string(), steps: z.array(z.string()), links: z.array(helpLink),
  /** Text to take along to the tool, such as the description of a Slack app. */
  copy: z.object({ label: z.string(), text: z.string() }).nullable(),
  /** The key comes as a file, so offer to choose one too. */
  isFile: z.boolean(),
  /** The key alone doesn't say where to ask: also the address from the browser. */
  address: z.object({ label: z.string(), hint: z.string(), /** Not the address of a page, but an ID. */ isId: z.boolean().optional() }).nullable(),
  /** The key has two halves, and this one is no secret. */
  clientId: z.object({ label: z.string(), hint: z.string() }).nullable(),
  /** For a key that signs in as an address of its own: how to let that address in. */
  letIn: z.object({ steps: z.array(z.string()), links: z.array(helpLink) }).nullable(),
  /** Known obstacles, and the way around each. */
  trouble: z.array(z.object({ title: z.string(), text: z.string(), links: z.array(helpLink) })),
  /** Another tool that is connected with a key which works here too. */
  shared: z.object({ tool: z.string(), steps: z.array(z.string()), links: z.array(helpLink) }).nullable(),
});
export const toolView = z.object({
  kind: toolKind, title: z.string(), description: z.string(), brings: z.string(),
  /** Every way to connect it, best first. */
  routes: z.array(z.object({ route: routeName, title: z.string(), how: z.string(), needsKey: keyHelp.nullable(), access: accessNote })),
  choice: z.object({ title: z.string(), help: z.string(), asksBrandWords: z.boolean(), /** Websites, ad accounts and models are picked from a list. Calendars are typed. */ what: z.enum(["website", "account", "calendars", "channels", "steps", "tables", "model"]) }).nullable(),
  uploads: z.array(z.object({ object: recordKind, title: z.string(), columns: z.array(z.object({ name: z.string(), label: z.string(), help: z.string(), required: z.boolean(), /** Answers to offer when one is true for the whole file. Any other text works too. Left out: it needs a column. */ perFile: z.array(z.string()).optional() })) })),
  connection: connectionView.nullable(),
});
export const nextStep = z.object({ next: z.enum(["choose", "upload", "syncing", "done"]), id });
const sheetAddress = z.string().trim().min(1, "Paste the address of the sheet.").max(2000, "That is too long to be the address of a sheet.");
export const rejectedRow = z.object({ ref: z.string(), why: z.string() });
const ok = z.object({ ok: z.literal(true) });

// --- Numbers ---
// Money is in whole minor units (cents), and a rate is a share from 0 to 1.
export const metricId = z.enum(["leads", "qualified_leads", "deals_created", "deals_created_value", "open_pipeline", "pushed_deals", "pushed_value", "won_revenue", "win_rate", "sessions", "key_events", "brand_clicks", "non_brand_clicks", "ad_spend", "cost_per_qualified_lead"]);
export const periodView = z.object({ from: z.iso.date(), to: z.iso.date() });
export const definitionView = z.object({
  id: metricId, title: z.string(), unit: z.enum(["count", "money", "rate"]), version: z.number(), text: z.string(), factKey: z.string().nullable(),
  splitBy: z.enum(["channel", "campaign", "query"]).nullable(), better: z.enum(["up", "down"]).nullable(),
});
export const numberCard = z.object({
  definition: definitionView, period: periodView, currency: z.string().nullable(), value: z.number().nullable(),
  parts: z.array(z.object({ label: z.string(), value: z.number() })), asOf: instant.nullable(), late: z.boolean(), complete: z.boolean(), notes: z.array(z.string()),
  /** From the sample company, while a real tool brings other numbers. */
  sample: z.boolean(),
  /** Against the middle of the eight whole weeks before. `say` is the whole sentence. */
  comparison: z.object({ state: z.enum(["above", "below", "usual", "too_early", "not_over", "too_short", "too_few", "unknown"]), usual: z.number().nullable(), say: z.string() }),
  /** Each part next to its usual level, largest difference first. They add up. Empty unless the number is unusual and split by channel or campaign. */
  against: z.array(z.object({ label: z.string(), value: z.number(), usual: z.number(), difference: z.number() })),
  trend: z.array(z.object({ weekStart: z.iso.date(), value: z.number().nullable(), complete: z.boolean(), definitionVersion: z.number() })),
});
export const bridgeView = z.object({
  period: periodView, currency: z.string(), openAtStart: z.number(), new: z.number(), raised: z.number(), lowered: z.number(), won: z.number(), lost: z.number(), openAtEnd: z.number(),
  pushedDeals: z.number(), pushedValue: z.number(), notes: z.array(z.string()),
});
/** What is unusual, in sentences made by code. `held` names the numbers that can't be judged yet. */
export const standoutsView = z.object({
  state: z.enum(["found", "none", "nothing"]), say: z.string(), held: z.array(z.string()),
  found: z.array(z.object({ id: metricId, title: z.string(), state: z.enum(["above", "below"]), say: z.string(), short: z.string().optional(), where: z.string().nullable() })).max(3),
});
export const numbersBoard = z.object({ period: periodView, cards: z.array(numberCard), standouts: standoutsView, bridge: bridgeView.nullable(), /** The approved goal of each number that has one, today, whatever days the page shows. */ targets: z.array(targetView) });
export const presetName = z.enum(["this_week", "last_week", "last_4_weeks", "quarter_to_date"]);
export const bridgePart = z.enum(["new", "raised", "lowered", "won", "lost", "pushed"]);
export const rowsView = z.object({
  /** The number's definition, or null for a part of the bridge. */
  definition: definitionView.nullable(), period: periodView, currency: z.string(),
  rows: z.array(z.object({ id: z.string(), kind: z.enum(["lead", "deal", "day", "company", "signup", "quote"]), title: z.string(), detail: z.string().nullable(), on: z.iso.date(), value: z.number() })),
  total: z.number(), next: z.string().nullable(),
});
const rowsQuery = z.object({ from: z.iso.date("Pick a first day."), to: z.iso.date("Pick a last day."), after: z.string().max(200).optional() });

// --- Brain ---
export const FACT_TYPE_NAMES = ["company", "product", "ideal_customer", "persona", "positioning", "price", "competitor", "proof", "definition", "target", "tone", "feature", "buyer_question", "message_rule"] as const;
export const factType = z.enum(FACT_TYPE_NAMES);
/** The type, a dot and a short name, such as "price.standard". */
export const factKey = z.string().max(100).regex(new RegExp(`^(${FACT_TYPE_NAMES.join("|")})\\.[a-z0-9]+(_[a-z0-9]+)*$`), "Use the type, a dot and a short name in small letters, such as price.standard.");
const plainValue = z.union([z.string().max(2000), z.number(), z.boolean()]);
/** The part of a fact that code can read: names, each with a plain value or a list of them. */
export const factValue = z.record(z.string().regex(/^[a-z][a-z0-9_]{0,59}$/, "Use small letters, digits and _."), z.union([plainValue, z.array(plainValue).max(100)])).refine((value) => Object.keys(value).length <= 20, "Use 20 details or fewer.");
const statement = z.string().trim().min(1, "Write the fact in a sentence.").max(2000, "Use 2,000 characters or fewer.");
const factId = z.string().min(1).max(64);
/** "internal" stays with the team: no draft, shared link or assistant gets it. */
export const audience = z.enum(["public", "internal"], "Choose who may hear it.");
const sayLine = z.string().trim().max(600, "Use 600 characters or fewer.").nullable();
export const factView = z.object({
  id: factId, key: z.string(), type: factType, statement: z.string(), value: factValue.nullable(), status: z.enum(["draft", "approved", "retired"]),
  audience, sayLine: z.string().nullable(), confirmedAt: instant.nullable(),
  owner: z.object({ id, name: z.string() }).nullable(), reviewBy: z.iso.date().nullable(),
  approvedAt: instant.nullable(), approvedByName: z.string().nullable(), createdAt: instant, questioned: z.boolean(),
  /** The newest draft or approved version of this key. Sent back with an edit, so that nobody overwrites what they haven't seen. */
  newest: factId.nullable(),
  sources: z.array(z.object({ kind: z.string(), label: z.string(), link: z.url().nullable(), quote: z.string().nullable(), seenAt: instant })),
});
const side = z.object({ label: z.string(), detail: z.string().nullable(), then: z.string() });
export const decisionView = z.object({ id, kind: z.string(), question: z.string(), askedAt: instant, facts: z.array(z.string()), a: side, b: side, evidence: z.array(z.object({ label: z.string(), text: z.string() })) });
const slug = z.string().max(100).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use small letters, digits and -, such as price-list.");
const docTitle = z.string().trim().min(1, "Give it a title.").max(200, "Use 200 characters or fewer.");
const markdown = z.string().max(200_000, "Use 200,000 characters or fewer.");
export const documentRow = z.object({ slug: z.string(), title: z.string(), version: z.number(), savedAt: instant, savedByName: z.string().nullable() });
export const factFile = z.object({ key: factKey, type: factType, statement, value: factValue.nullable(), ownerId: id.nullable(), reviewBy: z.iso.date("Choose a date.").nullable(),
  /** Left out, both stay as they are in the version before, so that an old page or file can't open up an internal fact. */
  audience: audience.optional(), sayLine: sayLine.optional() });
/** `basedOn` is the version being edited, and `seen` the newest one the person was shown. */
export const saveFactBody = factFile.extend({ basedOn: factId.nullable(), seen: factId.nullable(), approve: z.boolean() });
export const documentFile = z.object({ slug, title: docTitle, markdown });
/** One file of an import. "same" needs nothing, and "refused" says why. `seen` goes back with the import. */
const looked = { path: z.string(), state: z.enum(["new", "changed", "same", "refused"]), note: z.string().nullable() };
export const importPreview = z.object({
  facts: z.array(z.object({ ...looked, asksApproval: z.boolean(), now: z.string().nullable(), file: factFile.nullable(), seen: factId.nullable() })),
  documents: z.array(z.object({ ...looked, file: documentFile.nullable(), seen: z.number().nullable() })),
});

// --- Your data ---
/** Who to forget: an email, a name for records without one, and the records the owner ticked. */
const whoToForget = z.object({ email: z.union([email, z.literal("")]), name: z.string().trim().max(100, "Use 100 characters or fewer."), picked: z.array(id).max(50) })
  .refine((who) => who.email !== "" || who.name !== "", { path: ["email"], error: "Enter an email address, or a name if there is none." });
/** Rows by kind. `leads` stay as numbers, without a link to the person. The rest is deleted or loses their name. */
export const personCounts = z.object({ records: z.number(), leads: z.number(), activities: z.number(), meetings: z.number(), lines: z.number(), quotes: z.number(), mentions: z.number(), answers: z.number(), uploads: z.number() });
export const personLookUp = z.object({
  people: z.array(z.object({ id, name: z.string().nullable(), company: z.string().nullable(), source: z.string(), hasEmail: z.boolean(), /** Found by the email typed, so it always goes. */ sure: z.boolean() })),
  /** The full names that are looked for in texts. */
  names: z.array(z.string()), counts: personCounts,
  /** Quotes whose call is gone, so nobody can tell any more who said them. */
  untraceable: z.number(),
});
export const yourDataView = z.object({
  export: z.object({ state: z.enum(["none", "running", "ready", "failed"]), readyAt: instant.nullable(), expiresAt: instant.nullable(), bytes: z.number().nullable(), problem: z.object({ what: z.string(), next: z.string() }).nullable() }),
  backups: z.object({ count: z.number(), oldest: instant.nullable() }),
  /** Set after this install was put back from a backup, until an owner says that the people forgotten since are forgotten again. */
  restored: z.object({ madeAt: instant }).nullable(),
  /** Our own tables in the company's BigQuery, if they may be there. "off": an old copy that nothing updates or deletes any more. */
  copy: z.object({ dataset: z.string(), state: z.enum(["on", "removing", "off"]) }).nullable(),
});

// --- Two-step sign-in ---
/** Shown once. */
const backupCodes = z.object({ backupCodes: z.array(z.string()) });

/** access: "public", or the roles allowed. The route itself must state the same rule, and a test compares them. */
export const API = {
  ...entryApi,
  setup: { method: "POST", path: "/api/setup", access: "public", body: z.object({ setupCode: z.string().min(1, "Enter the setup code.").max(200), name, email, password, workspaceName: name, timeZone, fiscalYearStartMonth: z.number().int().min(1).max(12) }), returns: z.object({ ok: z.literal(true) }) },
  /** Gives the key for the app. Nothing is on until it is confirmed. Someone who has it on already, and moves to a new phone, sends a code too. */
  startTwoStep: { method: "POST", path: "/api/two-step/start", access: ["owner", "editor", "reader"], body: z.object({ password: typedPassword, code: stepCode.optional() }), returns: z.object({ key: z.string(), link: z.string(), sealed: z.string() }) },
  /** `sealed` is what the start gave back. */
  confirmTwoStep: { method: "POST", path: "/api/two-step/confirm", access: ["owner", "editor", "reader"], body: z.object({ sealed: z.string().min(1).max(2000), code: stepCode }), returns: backupCodes },
  newBackupCodes: { method: "POST", path: "/api/two-step/codes", access: ["owner", "editor", "reader"], body: z.object({ password: typedPassword, code: stepCode }), returns: backupCodes },
  /** An owner can't turn it off, only move it to a new phone. */
  turnOffTwoStep: { method: "POST", path: "/api/two-step/off", access: ["owner", "editor", "reader"], body: z.object({ password: typedPassword, code: stepCode }), returns: z.object({ ok: z.literal(true) }) },
  signOut: { method: "POST", path: "/api/sign-out", access: ["owner", "editor", "reader"], returns: z.object({ ok: z.literal(true) }) },
  signOutEverywhere: { method: "POST", path: "/api/sign-out-everywhere", access: ["owner", "editor", "reader"], returns: z.object({ ok: z.literal(true) }) },
  /** Where this person is signed in. No address or browser is saved, so there is none to show. */
  sessions: { method: "GET", path: "/api/sessions", access: ["owner", "editor", "reader"], returns: z.object({ sessions: z.array(z.object({ id, startedAt: instant, lastUsedAt: instant, here: z.boolean() })) }) },
  endSession: { method: "POST", path: "/api/sessions/:id/end", access: ["owner", "editor", "reader"], body: z.object({ password: typedPassword }), returns: z.object({ ok: z.literal(true) }) },
  changePassword: { method: "POST", path: "/api/password", access: ["owner", "editor", "reader"], body: z.object({ current: z.string().min(1).max(128), next: password }), returns: z.object({ ok: z.literal(true) }) },
  // Links look like /invite#<token>. The part after # is never sent to a server or saved in its logs.
  lookUpLink: { method: "POST", path: "/api/links/look-up", access: "public", body: z.object({ token }), returns: z.object({ purpose: z.enum(["invite", "reset"]), email: z.string(), role, workspaceName: z.string() }) },
  acceptLink: { method: "POST", path: "/api/links/accept", access: "public", body: z.object({ token, name: name.optional(), password }), returns: signedIn },
  people: { method: "GET", path: "/api/people", access: ["owner"], returns: z.object({ people: z.array(personView), invites: z.array(inviteView) }) },
  invite: { method: "POST", path: "/api/invites", access: ["owner"], body: z.object({ email, role }), returns: linkView },
  cancelInvite: { method: "DELETE", path: "/api/invites/:id", access: ["owner"], returns: z.object({ ok: z.literal(true) }) },
  resetLink: { method: "POST", path: "/api/people/:id/reset-link", access: ["owner"], returns: linkView },
  changeRole: { method: "PATCH", path: "/api/people/:id", access: ["owner"], body: z.object({ role }), returns: z.object({ ok: z.literal(true) }) },
  removePerson: { method: "DELETE", path: "/api/people/:id", access: ["owner"], returns: z.object({ ok: z.literal(true) }) },
  /** Signs them out on every device. */
  endPersonSessions: { method: "DELETE", path: "/api/people/:id/sessions", access: ["owner"], returns: z.object({ ok: z.literal(true) }) },
  /** For someone who lost their phone and their backup codes. */
  resetTwoStep: { method: "DELETE", path: "/api/people/:id/two-step", access: ["owner"], returns: z.object({ ok: z.literal(true) }) },
  settings: { method: "PATCH", path: "/api/settings", access: ["owner"], body: z.object({ name, currency: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter code, such as USD."), timeZone, weekStartsOn: z.number().int().min(0).max(6), fiscalYearStartMonth: z.number().int().min(1).max(12), readersSeeTranscripts: z.boolean(), sellsByUsage: z.boolean() }).partial(), returns: workspaceView },
  module: { method: "GET", path: "/api/modules/:name", access: ["owner", "editor", "reader"], query: z.record(z.string(), z.string()), returns: modulePage },
  subPage: { method: "GET", path: "/api/modules/:name/:page", access: ["owner", "editor", "reader"], query: z.record(z.string(), z.string()), returns: modulePage },
  switchModule: { method: "PATCH", path: "/api/modules/:name", access: ["owner"], body: z.object({ enabled: z.boolean() }), returns: moduleView },
  audit: { method: "GET", path: "/api/audit", access: ["owner"], query: z.object({ before: z.string().max(200).optional() }), returns: z.object({ events: z.array(auditView), before: z.string().nullable() }) },
  exportAudit: { method: "GET", path: "/api/audit/export", access: ["owner"], returns: "file" },
  health: { method: "GET", path: "/api/health", access: ["owner"], returns: healthView },
  alerts: { method: "GET", path: "/api/alerts", access: ["owner"], returns: z.object({ alerts: z.array(alertView) }) },
  backups: { method: "GET", path: "/api/backups", access: ["owner"], returns: z.object({ backups: z.array(backupView), running: z.boolean() }) },
  startBackup: { method: "POST", path: "/api/backups", access: ["owner"], returns: z.object({ ok: z.literal(true) }) },
  downloadBackup: { method: "GET", path: "/api/backups/:key", access: ["owner"], returns: "file" },
  // Only on a new install, before setup. The body is the downloaded backup file, and the setup code comes in the header "x-setup-code".
  restore: { method: "POST", path: "/api/restore", access: "public", returns: z.object({ ok: z.literal(true), counts: z.record(z.string(), z.number()) }) },
  loadSample: { method: "POST", path: "/api/sample", access: ["owner"], returns: sampleView },
  removeSample: { method: "DELETE", path: "/api/sample", access: ["owner"], returns: sampleView },
  // Everyone who can open the Connections page reads it as a module. Only an owner changes anything.
  /** Starts, or changes the route of, one tool's connection. History stays. The direct route needs `key`, or `sharedKey` to use the one that the other Google tool already has. A Google key is a small file, so there is room for one. */
  connect: { method: "POST", path: "/api/connections", access: ["owner"], body: z.object({ kind: toolKind, route: routeName, key: text(10_000).optional(), address: text(300).optional(), clientId: text(500).optional(), sharedKey: z.boolean().optional() }), returns: nextStep },
  connectionChoices: { method: "GET", path: "/api/connections/:id/choices", access: ["owner"], returns: z.object({ choices: z.array(z.object({ id: z.string(), label: z.string() })), /** The address to let in at the tool, if one is missing. */ email: z.string().nullable() }) },
  /** Names to start from, for the person to check. `note` says why the website itself couldn't help. */
  suggestNames: { method: "POST", path: "/api/connections/:id/names", access: ["owner"], body: z.object({ choiceId: text(300) }), returns: z.object({ names: z.array(z.string()), note: z.string().nullable() }) },
  choose: { method: "POST", path: "/api/connections/:id/choice", access: ["owner"], body: z.object({ choiceId: text(300), brandWords: z.array(text(60)).max(20).optional() }), returns: nextStep },
  /** The Slack channels that the app is in, and those picked before. */
  channels: { method: "GET", path: "/api/connections/:id/channels", access: ["owner"], returns: z.object({ channels: z.array(z.object({ id: z.string(), label: z.string(), picked: z.boolean() })) }) },
  saveChannels: { method: "POST", path: "/api/connections/:id/channels", access: ["owner"], body: z.object({ channels: z.array(z.string().regex(/^[CG][A-Z0-9]{2,30}$/)).min(1, "Pick at least one channel.").max(20, "Pick 20 channels or fewer.") }), returns: nextStep },
  /** Posts one fixed text in one picked channel, which then is read from that moment on. `there`: an owner has seen it in Slack already. */
  postNotice: { method: "POST", path: "/api/connections/:id/notice", access: ["owner"], body: z.object({ channel: z.string().regex(/^[CG][A-Z0-9]{2,30}$/), there: z.boolean().optional() }), returns: ok },
  /** What counts as a signup, the steps, and who is left out. `events` is null for a file, which has columns instead. Testers can't be read back, so only their number comes. */
  /** Which tables an owner allows, and the address that the key signs in as. */
  tables: { method: "GET", path: "/api/connections/:id/tables", access: ["owner"], returns: z.object({ email: z.string().nullable(), tables: z.array(z.object({ object: tableKind, table: z.string(), match: z.record(z.string(), z.string()) })) }) },
  /** The columns of one table that an owner is about to allow, and our best guess at the match. No row is read. */
  tableColumns: { method: "GET", path: "/api/connections/:id/table-columns", access: ["owner"], query: z.object({ object: tableKind, table: tableName }), returns: z.object({ table: z.string(), columns: z.array(z.string()), match: z.record(z.string(), z.string()) }) },
  saveTables: { method: "POST", path: "/api/connections/:id/tables", access: ["owner"], body: z.object({ tables: z.array(z.object({ object: tableKind, table: tableName, match: z.record(z.string().max(40), columnName) })).min(1, "Add at least one table.").max(3).refine((all) => new Set(all.map((one) => one.object)).size === all.length, "One table for each.") }), returns: nextStep },
  /** For a Google Sheet that is read in place of a file: the address that the key signs in as, and the sheet in use. */
  sheet: { method: "GET", path: "/api/connections/:id/sheet", access: ["owner"], returns: z.object({ email: z.string().nullable(), sheet: z.object({ address: z.string(), name: z.string(), tab: z.string(), object: recordKind }).nullable() }) },
  /** These only look. They are POST because what stands in an address can end up in a log. */
  sheetTabs: { method: "POST", path: "/api/connections/:id/sheet/tabs", access: ["owner"], body: z.object({ address: sheetAddress }), returns: z.object({ name: z.string(), tabs: z.array(z.string()), picked: z.string().nullable() }) },
  sheetColumns: { method: "POST", path: "/api/connections/:id/sheet/columns", access: ["owner"], body: z.object({ address: sheetAddress, tab: z.string().min(1).max(200), object: recordKind }), returns: z.object({ columns: z.array(z.string()), examples: z.array(z.array(z.string())), match: z.record(z.string(), z.string()), fixed: z.record(z.string(), z.string()) }) },
  /** Reads all of it once to check it, then makes it the one in use. */
  saveSheet: { method: "POST", path: "/api/connections/:id/sheet", access: ["owner"], body: z.object({ address: sheetAddress, tab: z.string().min(1).max(200), object: recordKind, match: z.record(z.string().max(60), z.string().max(300)), fixed: z.record(z.string().max(60), z.string().max(300)).optional() }), returns: nextStep },
  signupRules: { method: "GET", path: "/api/connections/:id/signup-rules", access: ["owner"], returns: z.object({ rules: signupRules.omit({ testers: true }), testers: z.number(), ownDomains: z.array(z.string()), events: z.array(z.string()).nullable() }) },
  /** Signups are read again by the new rules, so the ones there are go first. */
  saveSignupRules: { method: "POST", path: "/api/connections/:id/signup-rules", access: ["owner"], body: newSignupRules, returns: nextStep },
  saveActivityKinds: { method: "POST", path: "/api/connections/:id/activity", access: ["owner"], body: z.object({
    kinds: z.array(activityKind).max(5),
    /** Of which of these to copy what was written. Left out, as a page from before an update does: as it was. */
    texts: z.array(z.enum(["email", "call", "meeting", "note"])).max(4).optional(),
  }).refine(({ kinds, texts = [] }) => texts.every((kind) => kinds.includes(kind)), { path: ["texts"], message: "To copy what was written, tick that kind of activity too." }), returns: ok },
  syncNow: { method: "POST", path: "/api/connections/:id/sync", access: ["owner"], returns: nextStep },
  /** How many of the last days each sync reads again, because the tool adds to them later. */
  reloadDays: { method: "PATCH", path: "/api/connections/:id/reload-days", access: ["owner"], body: z.object({ days: z.number().int("Enter whole days.").min(5, "Pick 5 days or more.").max(90, "Pick 90 days or fewer.") }), returns: ok },
  /** `data=delete` also removes every row that came from it. */
  disconnect: { method: "DELETE", path: "/api/connections/:id", access: ["owner"], query: z.object({ data: z.enum(["keep", "delete"]) }), returns: ok },
  /** The body is the file itself. Answers with its columns, a few rows and our best guess at the match. */
  uploadFile: { method: "POST", path: "/api/connections/:id/files", access: ["owner"], query: z.object({ object: recordKind }), returns: z.object({ fileId: z.string(), rows: z.number(), columns: z.array(z.string()), examples: z.array(z.array(z.string())), match: z.record(z.string(), z.string()), fixed: z.record(z.string(), z.string()) }) },
  /** `match` goes from our column name to theirs. `fixed` holds what the owner says is the same in every row, such as the ad platform. */
  importFile: { method: "POST", path: "/api/connections/:id/imports", access: ["owner"], body: z.object({ fileId: z.string().regex(/^[0-9a-f]{32}$/), object: recordKind, match: z.record(z.string().max(60), z.string().max(300)), fixed: z.record(z.string().max(60), z.string().max(300)).optional() }), returns: nextStep },
  rejectedRows: { method: "GET", path: "/api/connections/:id/rejected", access: ["owner"], returns: z.object({ rows: z.array(rejectedRow), more: z.number() }) },
  sendTestNote: { method: "POST", path: "/api/connections/:id/test-note", access: ["owner"], returns: ok },
  // --- Numbers ---
  /** Either a named period, or both `from` and `to`. */
  numbers: { method: "GET", path: "/api/numbers", access: ["owner", "editor", "reader"], query: z.object({ period: presetName.optional(), from: z.iso.date("Pick a first day.").optional(), to: z.iso.date("Pick a last day.").optional() }), returns: numbersBoard },
  numberRows: { method: "GET", path: "/api/numbers/:metric/rows", access: ["owner", "editor", "reader"], query: rowsQuery.extend({ part: z.string().max(500).optional() }), returns: rowsView },
  bridgeRows: { method: "GET", path: "/api/bridge/:part/rows", access: ["owner", "editor", "reader"], query: rowsQuery, returns: rowsView },

  // --- Brain ---
  // The page itself is a module. Readers get approved facts there, and only an owner or editor changes anything.
  /** Adds a fact, or a new version of one. `basedOn` is the version being edited. With `approve`, the person approves it in the same step. */
  saveFact: { method: "POST", path: "/api/brain/facts", access: ["owner", "editor"], body: saveFactBody, returns: z.object({ id: factId }) },
  /** `replaces` is the approved version the person saw next to the draft. */
  approveFact: { method: "POST", path: "/api/brain/facts/:id/approve", access: ["owner", "editor"], body: z.object({ replaces: factId.nullable() }), returns: ok },
  /** Whether the price calculator may be shown to customers. It only changes what the page says. */
  shareCalculator: { method: "POST", path: "/api/brain/price-calculator", access: ["owner"], body: z.object({ on: z.boolean() }), returns: ok },
  retireFact: { method: "POST", path: "/api/brain/facts/:id/retire", access: ["owner", "editor"], returns: ok },
  /** "Still right": the words stay, and the day someone last said so moves to today. */
  confirmFact: { method: "POST", path: "/api/brain/facts/:id/confirm", access: ["owner", "editor"], returns: ok },
  /** What a person makes of a suggestion from the nightly look. `fact` is what gets saved, as they saw or changed it. It is null when the suggestion is to take a fact out of use. */
  acceptChange: { method: "POST", path: "/api/brain/changes/:id/accept", access: ["owner", "editor"], body: z.object({ fact: saveFactBody.nullable() }), returns: ok },
  rejectChange: { method: "POST", path: "/api/brain/changes/:id/reject", access: ["owner", "editor"], returns: ok },
  factHistory: { method: "GET", path: "/api/brain/facts/:id/history", access: ["owner", "editor"], returns: z.object({ versions: z.array(factView) }) },
  answerDecision: { method: "POST", path: "/api/brain/decisions/:id", access: ["owner", "editor"], body: z.object({ answer: z.enum(["a", "b", "neither"]), reason: z.string().trim().max(500, "Use 500 characters or fewer.").nullable() }).refine((body) => body.answer !== "neither" || !!body.reason, { path: ["reason"], error: "Say why, so that others understand it later." }), returns: ok },
  document: { method: "GET", path: "/api/brain/documents/:slug", access: ["owner", "editor", "reader"], query: z.object({ version: z.string().regex(/^\d{1,6}$/).optional() }), returns: z.object({ slug: z.string(), title: z.string(), markdown: z.string(), version: z.number(), versions: z.array(documentRow) }) },
  /** `seen` is the version being edited, or null for a new document. */
  saveDocument: { method: "POST", path: "/api/brain/documents", access: ["owner", "editor"], maxBytes: 1_500_000, body: documentFile.extend({ seen: z.number().int().nullable() }), returns: z.object({ version: z.number() }) },
  exportBrain: { method: "GET", path: "/api/brain/export", access: ["owner", "editor"], returns: "file" },
  /** The body is the .zip or .md file itself. Nothing is saved. */
  previewImport: { method: "POST", path: "/api/brain/import/preview", access: ["owner", "editor"], returns: importPreview },
  /** What the person chose from the preview. `approve` is their own approval of that one fact. */
  importBrain: { method: "POST", path: "/api/brain/import", access: ["owner", "editor"], maxBytes: 16_000_000, body: z.object({ facts: z.array(factFile.extend({ seen: factId.nullable(), approve: z.boolean() })).max(1000), documents: z.array(documentFile.extend({ seen: z.number().int().nullable() })).max(200) }), returns: z.object({ facts: z.number(), approved: z.number(), documents: z.number() }) },

  // --- Your data ---
  yourData: { method: "GET", path: "/api/your-data", access: ["owner"], returns: yourDataView },
  /** Starts building the export in the background. Asking again while one runs changes nothing. */
  startExport: { method: "POST", path: "/api/your-data/export", access: ["owner"], returns: ok },
  downloadExport: { method: "GET", path: "/api/your-data/export", access: ["owner"], returns: "file" },
  /** Only counts. A POST, so that the email never stands in an address or a log. */
  lookUpPerson: { method: "POST", path: "/api/your-data/look-up", access: ["owner"], body: whoToForget, returns: personLookUp },
  forgetPerson: { method: "POST", path: "/api/your-data/forget", access: ["owner"], body: whoToForget.safeExtend({ confirm: z.literal("forget", "Type the word forget.") }), returns: z.object({ counts: personCounts }) },
  confirmRestored: { method: "POST", path: "/api/your-data/restored", access: ["owner"], returns: ok },
  /** `left` names the tools whose access we couldn't end from here. */
  deleteEverything: { method: "POST", path: "/api/your-data/delete-everything", access: ["owner"], body: z.object({ workspaceName: z.string().min(1, "Type the company name.").max(100), password: typedPassword, code: stepCode }), returns: z.object({ left: z.array(z.string()), /** Our tables in the company's BigQuery. `gone` only if Google confirmed it. */ copy: z.object({ dataset: z.string(), gone: z.boolean() }).nullable() }) },

  // --- One file for each ---
  ...askApi,
  ...callsApi,
  ...reportsApi,
  ...voicesApi,
  ...reviewApi,
  ...leadershipApi,
  ...accountsApi, ...accountListsApi, ...newsApi,
  ...followupsApi,
  ...writeApi,
  ...campaignsApi,
  ...listsApi,
  ...eventsApi,
  ...outreachApi,
  ...groupsApi,
  ...answersApi,
  ...linksApi,
  ...signalsApi,
  ...cleanupApi,
  ...copyOutApi,
  ...learnApi,
  ...automationsApi,
  ...routinesApi,
  ...opsApi,
  ...assistantApi,
  ...syncingApi,

  healthz: { method: "GET", path: "/healthz", access: "public", returns: z.object({ ok: z.boolean(), version: z.string() }) },
} as const;
export type Api = typeof API;
export type Returns<K extends keyof Api> = Api[K]["returns"] extends z.ZodType ? z.output<Api[K]["returns"]> : Response;
