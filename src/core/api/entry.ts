// What the browser needs before anyone is signed in. The rest of the agreement,
// src/core/contract.ts, is much larger and grows with each feature, so the
// screens fetch it only after that. Keep this file small.
import { z } from "zod";
import { chatTool } from "../chat.ts";
import { MENU_GROUPS } from "../module.ts";

export const role = z.enum(["owner", "editor", "reader"]);
/** They can change things and read customer calls, so a password alone isn't enough. Readers may choose. */
export const TWO_STEP_ROLES: readonly z.infer<typeof role>[] = ["owner", "editor"];
export const instant = z.iso.datetime(); // UTC, such as 2027-03-01T11:00:00.000Z
export const id = z.string().min(1).max(64);
export const name = z.string().trim().min(1, "Enter a name.").max(100, "Use 100 characters or fewer.");
export const email = z.email("Enter a full email address, such as maya@quillmere.example.").max(254).transform((v) => v.toLowerCase());
export const typedPassword = z.string().min(1, "Enter your password.").max(128);
/** Six digits from the app, or a backup code. People type both with spaces, dashes and capitals. */
export const stepCode = z.string().trim().min(1, "Enter a code.").max(40, "That is too long for a code.");
/** `codeNeeded` means that the password was right and nobody is signed in yet. */
export const signedIn = z.object({ ok: z.literal(true), codeNeeded: z.boolean() });
/** The kind of answer that comes in parts, one JSON object per line. */
export const IN_PARTS = "application/x-ndjson";

export const errorBody = z.object({ error: z.object({ code: z.string(), what: z.string(), next: z.string(), ref: z.string(), fields: z.record(z.string(), z.string()).optional() }) });

export const workspaceView = z.object({ name: z.string(), currency: z.string(), timeZone: z.string(), weekStartsOn: z.number(), fiscalYearStartMonth: z.number(), readersSeeTranscripts: z.boolean(), morningNote: z.boolean(), sellsByUsage: z.boolean(), /** Where notes go now, so that every sentence can name it. */ chat: z.array(chatTool) });
const dataKinds = z.array(z.string());
export const pageView = z.object({ name: z.string(), title: z.string(), section: z.string(), description: z.string(), needs: dataKinds, reads: dataKinds, dataReady: z.boolean() });
/** `pages` has only those that the person may open. */
export const moduleView = z.object({ name: z.string(), title: z.string(), description: z.string(), menu: z.object({ group: z.enum(MENU_GROUPS), note: z.string().nullable() }), release: z.number(), roles: z.array(role), enabled: z.boolean(), dataReady: z.boolean(), needs: dataKinds, reads: dataKinds, pages: z.array(pageView), actions: z.array(z.object({ title: z.string(), button: z.string().nullable().optional(), page: z.string().optional(), section: z.string().optional(), words: z.string().optional() })) });

export const entryApi = {
  session: { method: "GET", path: "/api/session", access: "public", returns: z.object({
    setupNeeded: z.boolean(), version: z.string(),
    person: z.object({ id, name: z.string(), email: z.string(), role, twoStep: z.boolean() }).nullable(),
    // Only for someone signed in. An owner without two-step sign-in gets no modules until it is on.
    workspace: workspaceView.nullable(), modules: z.array(moduleView), sampleLoaded: z.boolean(),
    /** The sample is loaded and a real tool brings numbers too. */
    sampleMixed: z.boolean(),
  }) },
  signIn: { method: "POST", path: "/api/sign-in", access: "public", body: z.object({ email, password: typedPassword }), returns: signedIn },
  /** The second step. `backupCodesLeft` is null when the code came from the app. */
  signInCode: { method: "POST", path: "/api/sign-in/code", access: "public", body: z.object({ code: stepCode }), returns: z.object({ ok: z.literal(true), backupCodesLeft: z.number().nullable() }) },
} as const;
