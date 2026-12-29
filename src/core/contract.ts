// The agreement between the Worker and the screens: every address, what it
// takes and what it returns. Both sides import it, so they can't drift apart.
import { z } from "zod";

export const role = z.enum(["owner", "editor", "reader"]);
const instant = z.iso.datetime(); // UTC, such as 2027-03-01T11:00:00.000Z
const id = z.string().min(1).max(64);
const name = z.string().trim().min(1, "Enter a name.").max(100, "Use 100 characters or fewer.");
const email = z.email("Enter a full email address, such as maya@quillmere.example.").max(254).transform((v) => v.toLowerCase());
const password = z.string().min(12, "Use at least 12 characters.").max(128, "Use 128 characters or fewer.");
const token = z.string().min(20).max(100);
const timeZone = z.string().max(64).refine((v) => { try { new Intl.DateTimeFormat("en-US", { timeZone: v }); return true; } catch { return false; } }, "Choose a time zone from the list.");

export const errorBody = z.object({ error: z.object({ code: z.string(), what: z.string(), next: z.string(), ref: z.string(), fields: z.record(z.string(), z.string()).optional() }) });

export const workspaceView = z.object({ name: z.string(), currency: z.string(), timeZone: z.string(), weekStartsOn: z.number(), fiscalYearStartMonth: z.number(), readersSeeTranscripts: z.boolean() });
export const moduleView = z.object({ name: z.string(), title: z.string(), description: z.string(), release: z.number(), roles: z.array(role), enabled: z.boolean(), dataReady: z.boolean(), needs: z.array(z.string()) });
export const personView = z.object({ id, name: z.string(), email: z.string(), role, lastSeenAt: instant.nullable() });
export const inviteView = z.object({ id, purpose: z.enum(["invite", "reset"]), email: z.string(), role, expiresAt: instant });
export const linkView = z.object({ url: z.string(), expiresAt: instant });
export const auditView = z.object({ id, happenedAt: instant, actorName: z.string().nullable(), action: z.string(), targetKind: z.string().nullable(), targetId: z.string().nullable(), result: z.enum(["ok", "refused", "failed"]) });
export const alertView = z.object({ id, kind: z.string(), subject: z.string(), what: z.string(), next: z.string(), openedAt: instant });
export const backupView = z.object({ key: z.string(), createdAt: instant, bytes: z.number() });
export const healthView = z.object({
  ok: z.boolean(), version: z.string(), databaseBytes: z.number().nullable(), databaseLimitBytes: z.number(),
  jobs: z.array(z.object({ name: z.string(), lastOkAt: instant.nullable(), lastErrorCode: z.string().nullable(), failuresInARow: z.number() })),
  sources: z.array(z.object({ id, label: z.string(), kind: z.string(), status: z.string(), lastOkAt: instant.nullable(), late: z.boolean() })),
  errors: z.array(z.object({ code: z.string(), route: z.string(), version: z.string(), times: z.number(), lastSeen: instant })),
  aiSpendUsd: z.number(),
});
export const sampleView = z.object({ loaded: z.boolean(), counts: z.record(z.string(), z.number()) });
/** What a module's page gets. `body` has the shape the module's output.ts allows. */
export const modulePage = z.object({ module: moduleView, state: z.enum(["ready", "needs_data", "late"]), asOf: instant.nullable(), sample: z.boolean(), body: z.unknown() });

/** access: "public", or the roles allowed. The route itself must state the same rule, and a test compares them. */
export const API = {
  session: { method: "GET", path: "/api/session", access: "public", returns: z.object({
    setupNeeded: z.boolean(), version: z.string(),
    person: z.object({ id, name: z.string(), email: z.string(), role }).nullable(),
    // Only for someone signed in. Before that, both are empty.
    workspace: workspaceView.nullable(), modules: z.array(moduleView), sampleLoaded: z.boolean(),
  }) },
  setup: { method: "POST", path: "/api/setup", access: "public", body: z.object({ setupCode: z.string().min(1, "Enter the setup code.").max(200), name, email, password, workspaceName: name, timeZone, fiscalYearStartMonth: z.number().int().min(1).max(12) }), returns: z.object({ ok: z.literal(true) }) },
  signIn: { method: "POST", path: "/api/sign-in", access: "public", body: z.object({ email, password: z.string().min(1, "Enter your password.").max(128) }), returns: z.object({ ok: z.literal(true) }) },
  signOut: { method: "POST", path: "/api/sign-out", access: ["owner", "editor", "reader"], returns: z.object({ ok: z.literal(true) }) },
  signOutEverywhere: { method: "POST", path: "/api/sign-out-everywhere", access: ["owner", "editor", "reader"], returns: z.object({ ok: z.literal(true) }) },
  changePassword: { method: "POST", path: "/api/password", access: ["owner", "editor", "reader"], body: z.object({ current: z.string().min(1).max(128), next: password }), returns: z.object({ ok: z.literal(true) }) },
  // Links look like /invite#<token>. The part after # is never sent to a server or saved in its logs.
  lookUpLink: { method: "POST", path: "/api/links/look-up", access: "public", body: z.object({ token }), returns: z.object({ purpose: z.enum(["invite", "reset"]), email: z.string(), role, workspaceName: z.string() }) },
  acceptLink: { method: "POST", path: "/api/links/accept", access: "public", body: z.object({ token, name: name.optional(), password }), returns: z.object({ ok: z.literal(true) }) },
  people: { method: "GET", path: "/api/people", access: ["owner"], returns: z.object({ people: z.array(personView), invites: z.array(inviteView) }) },
  invite: { method: "POST", path: "/api/invites", access: ["owner"], body: z.object({ email, role }), returns: linkView },
  cancelInvite: { method: "DELETE", path: "/api/invites/:id", access: ["owner"], returns: z.object({ ok: z.literal(true) }) },
  resetLink: { method: "POST", path: "/api/people/:id/reset-link", access: ["owner"], returns: linkView },
  changeRole: { method: "PATCH", path: "/api/people/:id", access: ["owner"], body: z.object({ role }), returns: z.object({ ok: z.literal(true) }) },
  removePerson: { method: "DELETE", path: "/api/people/:id", access: ["owner"], returns: z.object({ ok: z.literal(true) }) },
  settings: { method: "PATCH", path: "/api/settings", access: ["owner"], body: z.object({ name, currency: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter code, such as USD."), timeZone, weekStartsOn: z.number().int().min(0).max(6), fiscalYearStartMonth: z.number().int().min(1).max(12), readersSeeTranscripts: z.boolean() }).partial(), returns: workspaceView },
  module: { method: "GET", path: "/api/modules/:name", access: ["owner", "editor", "reader"], returns: modulePage },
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
  healthz: { method: "GET", path: "/healthz", access: "public", returns: z.object({ ok: z.boolean(), version: z.string() }) },
} as const;
export type Api = typeof API;
export type Returns<K extends keyof Api> = Api[K]["returns"] extends z.ZodType ? z.output<Api[K]["returns"]> : Response;
