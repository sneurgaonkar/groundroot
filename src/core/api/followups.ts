// Follow-ups: each person's own list, and who is who in the CRM. Part of the
// agreement in ../contract.ts.
import { z } from "zod";

const everyone = ["owner", "editor", "reader"] as const;
const id = z.string().min(1).max(64);
const ok = z.object({ ok: z.literal(true) });
/** "deal:" and the ID of the record it is about. */
const item = z.string().regex(/^(email|lead|meeting|deal):[\w-]{1,64}$/, "This isn't something from the list.");
/** Longer than this isn't putting something off, it is forgetting it. */
export const LONGEST_SNOOZE_DAYS = 90;
export const MOST_FOLLOWUPS = 100;
/** Of these at most so many are new leads, so that a good week doesn't push everyone else off the page. */
export const MOST_LEADS = 40;

const rules = z.object({ replyDays: z.number(), meetingDays: z.number(), quietDays: z.number(), leadHours: z.number() });
const rulesFrom = z.enum(["standard", "fact", "unreadable"]);
const state = z.enum(["ok", "none", "off", "reading"]);
const missing = z.array(z.enum(["email", "call", "meeting"]));
export const followupsView = z.object({
  /** Without "ok" there is no list, because we can't know: no CRM that tells, kinds that aren't copied, or a first copy under way. */
  state, missing, through: z.iso.datetime().nullable(), late: z.boolean(), sample: z.boolean(),
  rules, rulesFrom,
  /** Can we know who didn't come to a meeting? Only the CRM's own meetings say so, and not in every CRM: `silent` names those that don't. */
  noShows: z.boolean(), silent: z.array(z.string()),
  /** The names of the CRMs that this list comes from. */
  crms: z.array(z.string()),
  /** Does the CRM know this person? */
  linked: z.boolean(),
  /** Whose list this is: "mine", "all", or an owner in the CRM. */
  who: z.string(),
  /** Whose lists an owner can pick. null for everyone else. In the order of the alphabet, and without counts. */
  people: z.array(z.object({ id, name: z.string() })).nullable(),
  canMark: z.boolean(), total: z.number(), today: z.iso.date(),
  items: z.array(z.object({
    item: z.string(), kind: z.enum(["answer", "lead", "no_show", "meeting", "deal"]),
    company: z.object({ id, name: z.string() }).nullable(), deal: z.object({ id, name: z.string(), stage: z.string() }).nullable(),
    /** Both are null for a reader. */
    person: z.string().nullable(), title: z.string().nullable(),
    since: z.iso.date().nullable(),
    /** Only for a new lead: what the CRM says brought them, and the working hours without an answer. */
    lead: z.object({ channel: z.string().nullable(), hours: z.number() }).nullable(),
    /** Only on the list of everyone. */
    owners: z.array(z.string()).nullable(),
  })),
});
export const setupView = z.object({
  rules, rulesFrom,
  /** The newest version of the fact that holds the rules, for a change to build on. */
  ruleFact: id.nullable(),
  /** `how`: found by the same email, or chosen by an owner of the workspace. */
  owners: z.array(z.object({ id, name: z.string(), isActive: z.boolean(), personId: id.nullable(), how: z.enum(["email", "chosen"]).nullable() })),
  people: z.array(z.object({ id, name: z.string() })),
});

export const MOST_AT_RISK = 100;
export const atRiskView = z.object({
  sample: z.boolean(), linked: z.boolean(), who: z.string(), people: z.array(z.object({ id, name: z.string() })).nullable(),
  /** All open deals on this list, and how many of them have a reason. */
  open: z.number(), total: z.number(),
  /** Can we know whether a meeting is booked, and does Brain name any competitor? Without it, that reason is never given. */
  meetings: z.boolean(), competitors: z.boolean(),
  late: z.boolean(), through: z.iso.datetime().nullable(),
  /** The biggest first. Each has at least one reason, the most pressing first. */
  deals: z.array(z.object({
    id, name: z.string(), stage: z.string(), company: z.object({ id, name: z.string() }).nullable(), value: z.string().nullable(), closeDate: z.iso.date().nullable(),
    /** Only on the list of everyone, and null if nobody owns it. */
    owner: z.string().nullable(),
    reasons: z.array(z.object({
      kind: z.enum(["late", "competitor", "no_meeting", "one_contact", "moved", "slow", "stale"]),
      day: z.iso.date().nullable(), times: z.number().nullable(), stay: z.object({ days: z.number(), longerThan: z.number(), won: z.number() }).nullable(), /** The competitor. */ name: z.string().nullable(),
      /** The record that says so: a call, or a place on the company's page. null for a deal without a company. */
      row: z.object({ in: z.enum(["account", "call"]), id: z.string() }).nullable(),
    })).min(1),
  })),
});

const counts = { email: z.number().nullable(), call: z.number().nullable(), meeting: z.number().nullable() };
const seen = { sample: z.boolean(), late: z.boolean(), through: z.iso.datetime().nullable(), kinds: z.array(z.object({ kind: z.enum(["email", "call", "meeting"]), state })) };
/** One's own weeks, whoever asks. A value is null when that kind can't be known. */
export const ownActivity = z.object({
  /** "chosen": an owner of the workspace whom somebody linked by hand. Then the email has to match first, or an owner could look at a colleague's weeks. */
  linked: z.enum(["yes", "no", "chosen"]),
  ...seen, weeks: z.array(z.object({ weekStart: z.iso.date(), complete: z.boolean(), won: z.number(), ...counts })),
});
/** Finished weeks of everyone together. A value is null when too few people did it. No names, and no sums of these. */
export const teamActivity = z.object({ least: z.number(), ...seen, weeks: z.array(z.object({ weekStart: z.iso.date(), ...counts })) });

export const followupsApi = {
  followups: { method: "GET", path: "/api/followups", access: everyone, query: z.object({ who: z.string().max(64).optional() }), returns: followupsView },
  dealsAtRisk: { method: "GET", path: "/api/followups/at-risk", access: everyone, query: z.object({ who: z.string().max(64).optional() }), returns: atRiskView },
  /** For Home and the briefs. `all` is null unless an owner asks who has no list of their own. */
  followupCount: { method: "GET", path: "/api/followups/count", access: everyone, returns: z.object({ mine: z.number().nullable(), all: z.number().nullable() }) },
  /** `until` is a day, not a number of days, so that asking twice puts nothing off twice. */
  markFollowup: { method: "POST", path: "/api/followups/mark", access: ["owner", "editor"], body: z.object({ item, action: z.enum(["done", "snooze"]), until: z.iso.date("Pick a day.").nullable() }).refine((body) => body.action === "done" || body.until !== null, { path: ["until"], error: "Pick a day." }), returns: ok },
  unmarkFollowup: { method: "POST", path: "/api/followups/unmark", access: ["owner", "editor"], body: z.object({ item }), returns: ok },
  /** There is no way to ask for someone else's: the address takes nothing. */
  ownActivity: { method: "GET", path: "/api/followups/activity", access: everyone, returns: ownActivity },
  teamActivity: { method: "GET", path: "/api/followups/activity/team", access: ["owner"], returns: teamActivity },
  followupSetup: { method: "GET", path: "/api/followups/setup", access: ["owner"], returns: setupView },
  /** null goes back to the email. */
  linkOwner: { method: "POST", path: "/api/followups/people/:id", access: ["owner"], body: z.object({ personId: id.nullable() }), returns: ok },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const followupsActions: Record<string, [done: string, tried: string]> = {
  "followup.done": ["Marked a follow-up as done", "mark a follow-up as done"],
  "followup.snooze": ["Put off a follow-up", "put off a follow-up"],
  "followup.undo": ["Put a follow-up back on the list", "put a follow-up back on the list"],
  "followup.link": ["Changed who someone is in the CRM", "change who someone is in the CRM"],
};
