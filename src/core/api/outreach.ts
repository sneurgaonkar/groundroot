// A cold email campaign: the emails, the last check, and what came back.
// Groundroot sends nothing. Part of the agreement in ../contract.ts.
import { z } from "zod";

const EDIT = ["owner", "editor"] as const;
/** The places an email may have. They are also headings in the file with the people, which fills each one for everybody. */
export const PLACES_IN_EMAIL = ["firstName", "companyName", "senderName", "postalAddress", "optOut"] as const;
export const EMAIL_EVENTS = ["delivered", "bounced", "replied", "opted_out"] as const;
export const LEAST_EMAILS = 2, MOST_EMAILS = 4;

const short = (most: number) => z.string().trim().max(most, `Use ${most} characters or fewer.`);
const mail = { subject: short(150), text: short(4_000) };
const email = z.object({ ...mail, /** Days after the email before it. 0 for the first. */ wait: z.number("Enter a number of days.").int("Enter whole days.").min(0, "Enter zero or more.").max(60, "Use 60 days or fewer.") });
/** Half done is fine. What is missing stops the files, not the saving. */
export const emailSeries = z.object({
  who: short(300), whyNow: short(500), nextStep: short(300), sender: short(100), address: short(300),
  emails: z.array(email).min(LEAST_EMAILS, "A series has at least two emails.").max(MOST_EMAILS, "A series has four emails at most."),
  /** A second version of the first email, for an A/B test. */
  other: z.object(mail).nullable(),
}).superRefine(({ emails }, check) => {
  for (const [i, { wait }] of emails.entries()) if (i > 0 && wait < 1) check.addIssue({ code: "custom", path: ["emails", i, "wait"], message: "Leave at least one day between two emails." });
});
export type EmailSeries = z.output<typeof emailSeries>;

const mark = z.string().min(1).max(200);
const outreachView = z.object({
  series: emailSeries, saved: z.object({ mark, at: z.iso.datetime(), by: z.string().nullable() }).nullable(),
  ai: z.enum(["on", "off", "limit"]),
  list: z.object({ usable: z.number(), checkedAt: z.iso.datetime() }).nullable(),
  /** Everything that has to hold before there is a file. It is looked at again at each download. */
  checks: z.array(z.object({ id: z.enum(["list", "words", "claims", "topics"]), title: z.string(), ok: z.boolean(), say: z.string(), items: z.array(z.object({ where: z.string(), text: z.string(), why: z.string() })) })),
  signedOff: z.object({ by: z.string().nullable(), at: z.iso.datetime() }).nullable(),
  results: z.object({
    emails: z.array(z.object({ step: z.number(), delivered: z.number(), bounced: z.number(), replied: z.number(), optedOut: z.number() })),
    people: z.object({ delivered: z.number(), replied: z.number(), optedOut: z.number(), known: z.number(), met: z.number(), deals: z.number(), amount: z.number() }),
    currency: z.string(), notes: z.array(z.string()),
    test: z.object({ title: z.string(), why: z.string(), versions: z.array(z.object({ name: z.enum(["A", "B"]), delivered: z.number(), replied: z.number() })) }).nullable(),
  }).nullable(),
});

export const outreachApi = {
  outreach: { method: "GET", path: "/api/campaigns/:id/outreach", access: EDIT, returns: outreachView },
  /** `seen` is the mark of the version that was open, or null for none. */
  saveSeries: { method: "PATCH", path: "/api/campaigns/:id/outreach", access: EDIT, body: z.object({ seen: mark.nullable(), series: emailSeries }), returns: outreachView },
  /** Gives the words back and saves nothing. */
  writeEmail: { method: "POST", path: "/api/campaigns/:id/outreach/write", access: EDIT, body: z.object({ series: emailSeries, step: z.number().int().min(1).max(MOST_EMAILS), version: z.enum(["A", "B"]) }), returns: z.object({ subject: z.string(), text: z.string() }) },
  signOffSeries: { method: "POST", path: "/api/campaigns/:id/outreach/sign-off", access: EDIT, body: z.object({ mark }), returns: outreachView },
  outreachPeople: { method: "GET", path: "/api/campaigns/:id/outreach/people", access: EDIT, returns: "file" },
  outreachEmails: { method: "GET", path: "/api/campaigns/:id/outreach/emails", access: EDIT, returns: "file" },
  /** The body is the sending tool's file. What is known already counts no second time. */
  loadResults: { method: "POST", path: "/api/campaigns/:id/outreach/results", access: EDIT, returns: z.object({ rows: z.number(), added: z.number(), known: z.number(), skipped: z.number(), optedOut: z.number() }) },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const outreachActions: Record<string, [done: string, tried: string]> = {
  "outreach.save": ["Saved the emails of a campaign", "save the emails of a campaign"],
  "outreach.sign_off": ["Signed off the emails of a campaign", "sign off the emails of a campaign"],
  "outreach.download": ["Downloaded a file for a sending tool", "download a file for a sending tool"],
  "outreach.results": ["Loaded the results of a cold email", "load the results of a cold email"],
};
