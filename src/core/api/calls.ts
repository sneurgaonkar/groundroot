// Call transcripts: consent, uploads, which deal, expiry and deleting. Part of
// the agreement in ../contract.ts. What the AI finds in them is in voices.ts.
import { z } from "zod";
import { LEFT_OUT } from "../../voices/topics.ts";

const id = z.string().min(1).max(100);
const instant = z.iso.datetime();
const ok = z.object({ ok: z.literal(true) });
const named = z.object({ id: z.string(), name: z.string() });

/** The shortest and longest time an owner may keep transcripts, in days. */
export const KEEP_DAYS = { min: 7, max: 730 } as const;
export const MAX_CALL_FILE = 5_000_000;
/** The file as base64 text, which takes a third more room. */
const MAX_CONTENT = Math.ceil(MAX_CALL_FILE / 3) * 4;
const REQUEST_BYTES = MAX_CONTENT + 60_000;

/** The file's name goes in the body, never in an address: it often holds a customer's name, and addresses end up in logs. */
const callFile = z.object({ name: z.string().trim().min(1).max(300), content: z.string().min(1, "This file is empty.").max(MAX_CONTENT, "Choose a file of 5 MB or less.") });
const speakerName = z.string().min(1).max(200);

export const callItem = z.object({
  id: z.string(), title: z.string(), startedAt: instant, minutes: z.number().nullable(), source: z.string(),
  company: named.nullable(), deal: named.nullable(),
  /** `refused`: nobody confirmed consent, so no transcript is kept. `gone`: deleted after its time. `none`: it never had one. */
  transcript: z.enum(["waiting", "read", "failed", "refused", "gone", "none"]),
  /** More than one deal or company fits, so a person has to say which. */
  asks: z.enum(["deal", "company"]).nullable(),
  /** No speaker is marked as a customer, so nothing can be learned from it yet. */
  noCustomer: z.boolean(),
  /** Why no quotes come from it. Always null for a reader. */
  leftOut: z.enum(LEFT_OUT).nullable(),
});
const deal = z.object({ id: z.string(), name: z.string(), stage: z.string(), /** It was open when the call took place. */ fits: z.boolean() });

/** A piece of the transcript, whole sentences, and who said it. */
const said = z.object({ text: z.string(), speaker: z.string(), isCustomer: z.boolean(), startSecond: z.number().nullable() });
const point = z.object({ text: z.string(), said });
/** Made when someone asks for it. Nothing in here was sent or changed anywhere: the changes are for a person to make in the CRM. */
export const writeUpView = z.object({
  /** "changed": the transcript or the deal is another one since, so what was written then isn't shown. */
  state: z.enum(["none", "ready", "changed"]), writtenAt: instant.nullable(),
  ai: z.enum(["on", "off", "limit"]),
  /** Why the AI wrote nothing just now. The rest is right without it. */
  trouble: z.enum(["off", "limit", "failed"]).nullable(),
  summary: z.array(point), agreed: z.array(point),
  /** `when` is as they said it, and `day` is there only if that is one certain day. `promise`: the same line is on the company's page. */
  steps: z.array(point.extend({ who: z.enum(["us", "customer"]), when: z.string().nullable(), day: z.iso.date().nullable(), promise: id.nullable() })),
  /** What the CRM says, next to what the call says. `before` is null for what we don't copy, or what is empty there. */
  changes: z.array(z.object({ field: z.enum(["next_step", "close_date", "stage"]), before: z.string().nullable(), after: z.string(), said })),
  /** Picked out when the call was read at night, by either side. */
  promises: z.array(z.object({ id, text: z.string(), done: z.boolean() })), quotes: z.array(z.object({ id, text: z.string() })),
  company: named.nullable(), deal: named.extend({ /** The record in the CRM. null for a reader, or where we don't know its address. */ link: z.url().nullable() }).nullable(),
  /** What is missing and why, in plain words. */
  notes: z.array(z.string()),
});

export const callsApi = {
  callsState: { method: "GET", path: "/api/calls/state", access: ["owner", "editor", "reader"], returns: z.object({
    /** null until an owner confirms it. Without it, no transcript comes in. */
    consent: z.object({ at: instant, by: z.string().nullable() }).nullable(),
    keepDays: z.number(), stored: z.number(), questions: z.number(),
  }) },
  confirmConsent: { method: "POST", path: "/api/calls/consent", access: ["owner"], body: z.object({ everyoneAgrees: z.literal(true, "Tick this to go on."), noPatients: z.literal(true, "Tick this to go on.") }), returns: ok },
  /** Nothing new comes in from then on. What is stored stays until it expires or someone deletes it. */
  withdrawConsent: { method: "DELETE", path: "/api/calls/consent", access: ["owner"], returns: ok },
  /** How many transcripts a limit of this many days would delete tonight. */
  olderCalls: { method: "GET", path: "/api/calls/older", access: ["owner"], query: z.object({ days: z.string().regex(/^\d{1,3}$/) }), returns: z.object({ calls: z.number() }) },
  keepCalls: { method: "PATCH", path: "/api/calls/keep", access: ["owner"], body: z.object({ days: z.number({ error: "Enter a number of days." }).int("Enter whole days.").min(KEEP_DAYS.min, `Enter ${KEEP_DAYS.min} days or more.`).max(KEEP_DAYS.max, `Enter ${KEEP_DAYS.max} days or fewer.`) }), returns: ok },

  /** Reads a file and saves nothing. */
  previewCall: { method: "POST", path: "/api/calls/preview", access: ["owner", "editor"], maxBytes: REQUEST_BYTES, body: callFile, returns: z.object({
    title: z.string(), day: z.iso.date().nullable(), minutes: z.number().nullable(), lines: z.number(),
    speakers: z.array(z.object({ name: z.string(), lines: z.number(), example: z.string(), /** null when we can't tell. */ customer: z.boolean().nullable() })),
    companies: z.array(named.extend({ why: z.string() })),
    /** The same file was uploaded before. */
    already: z.boolean(),
  }) },
  saveCall: { method: "POST", path: "/api/calls", access: ["owner", "editor"], maxBytes: REQUEST_BYTES, body: callFile.extend({
    title: z.string().trim().min(1, "Enter a title.").max(200, "Use 200 characters or fewer."), day: z.iso.date("Pick the day of the call."),
    companyId: id.nullable(), customers: z.array(speakerName).min(1, "Pick at least one customer.").max(100),
  }), returns: z.object({ id: z.string(), /** false when this file was here already. */ added: z.boolean(), /** More than one deal fits. */ asks: z.boolean() }) },
  findCompanies: { method: "POST", path: "/api/calls/companies", access: ["owner", "editor"], body: z.object({ search: z.string().trim().min(2, "Type at least two letters.").max(100) }), returns: z.object({ companies: z.array(named) }) },

  calls: { method: "GET", path: "/api/calls", access: ["owner", "editor", "reader"], query: z.object({ before: z.string().max(200).optional(), only: z.enum(["questions"]).optional() }), returns: z.object({ calls: z.array(callItem), before: z.string().nullable() }) },
  callDetail: { method: "GET", path: "/api/calls/:id", access: ["owner", "editor", "reader"], query: z.object({ after: z.string().regex(/^\d{1,9}$/).optional() }), returns: z.object({
    call: callItem,
    /** null for a reader, unless the owner lets readers open transcripts. */
    transcript: z.object({
      speakers: z.array(z.object({ ref: z.string(), name: z.string(), isCustomer: z.boolean(), lines: z.number() })),
      lines: z.array(z.object({ position: z.number(), speaker: z.string(), isCustomer: z.boolean(), startSecond: z.number().nullable(), text: z.string() })),
      after: z.number().nullable(),
    }).nullable(),
  }) },
  /** The companies or deals to pick from, best first. */
  callChoices: { method: "GET", path: "/api/calls/:id/choices", access: ["owner", "editor"], query: z.object({ company: id.optional() }), returns: z.object({ companies: z.array(named), deals: z.array(deal) }) },
  matchCall: { method: "POST", path: "/api/calls/:id/match", access: ["owner", "editor"], body: z.object({ companyId: id.nullable(), dealId: id.nullable() }), returns: ok },
  /** Says again who the customers are. The AI then reads the call once more, and quotes nobody approved go. */
  setCustomers: { method: "POST", path: "/api/calls/:id/customers", access: ["owner", "editor"], body: z.object({ customers: z.array(speakerName).max(100) }), returns: ok },
  /** null for a reader, unless the owner lets readers open transcripts. */
  callWriteUp: { method: "GET", path: "/api/calls/:id/write-up", access: ["owner", "editor", "reader"], returns: z.object({ writeUp: writeUpView.nullable() }) },
  /** Asking again while nothing changed gives the same one and uses no AI. */
  writeUpCall: { method: "POST", path: "/api/calls/:id/write-up", access: ["owner", "editor"], returns: z.object({ writeUp: writeUpView }) },
  /** Deletes the call and everything taken from it, everywhere. */
  deleteCall: { method: "DELETE", path: "/api/calls/:id", access: ["owner", "editor"], returns: ok },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const callsActions: Record<string, [done: string, tried: string]> = {
  "calls.consent": ["Confirmed that everyone on calls agrees", "confirm consent for calls"],
  "calls.consent_withdraw": ["Withdrew the consent for calls", "withdraw the consent for calls"],
  "calls.keep": ["Changed how long transcripts are kept", "change how long transcripts are kept"],
  "call.upload": ["Uploaded a call transcript", "upload a call transcript"],
  "call.match": ["Said which company or deal a call was about", "say which deal a call was about"],
  "call.customers": ["Said who the customers on a call are", "say who the customers on a call are"],
  "call.write_up": ["Had a call written up", "have a call written up"],
  "call.delete": ["Deleted a call and everything taken from it", "delete a call"],
};
