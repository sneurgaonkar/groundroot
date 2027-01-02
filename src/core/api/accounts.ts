// Accounts, calendars and meeting briefs. Part of the agreement in ../contract.ts.
import { z } from "zod";
import { newsView, newsVisit } from "./news.ts";

const address = z.email("Enter a full address, such as maya@quillmere.example.").max(254).transform((value) => value.toLowerCase());
/** More people than this rarely sell in one company, and each calendar is read on its own. */
export const MOST_CALENDARS = 20;

const instant = z.iso.datetime();
const id = z.string().min(1).max(64);
const everyone = ["owner", "editor", "reader"] as const;
/** Briefs name the guests and quote calls, so readers don't get them. */
const team = ["owner", "editor"] as const;

/** What someone does in a deal. */
export const DEAL_ROLES = ["decides", "pays", "uses", "checks"] as const;
export type DealRole = (typeof DEAL_ROLES)[number];
const dealRole = z.enum(DEAL_ROLES);
/** `from`: set by a person here, said by the CRM, or guessed from the job title. A guess is never saved. */
const dealPerson = z.object({ id, name: z.string().nullable(), title: z.string().nullable(), role: dealRole.nullable(), from: z.enum(["person", "crm", "guess"]).nullable(), crmRole: z.string().nullable(), /** null if the tools can't tell. */ talked: z.boolean().nullable() });
export const involvedView = z.object({
  /** Open deals, or the newest one if none is open. */
  deals: z.array(z.object({
    id, name: z.string(), isOpen: z.boolean(), count: z.number(),
    /** How many have each role. null is for those without one. */
    roles: z.array(z.object({ role: dealRole.nullable(), count: z.number() })),
    /** null for a role that may not see names. */
    people: z.array(dealPerson).nullable(),
    /** Roles that a persona in Brain has. "nobody": no contact on the deal has it. "silent": someone has it, and we see no talk with them. */
    missing: z.array(z.object({ role: dealRole, why: z.enum(["nobody", "silent"]), persona: z.object({ key: z.string(), statement: z.string() }) })),
  })),
  /** The company's contacts, each once. null for a role that may not see names. */
  contacts: z.array(z.object({ id, name: z.string().nullable(), title: z.string().nullable() })).nullable(),
  /** Does Brain say who you sell to, in words that name a role? */
  personas: z.boolean(),
});

/** One line, and the record it came from. `quote` is there when a customer's sentence is the source and this role may read it. */
const reasonLine = z.object({ kind: z.string(), text: z.string(), quote: z.string().nullable(), /** On the company's page. */ link: z.string().startsWith("/"), /** The call, for whoever may open it. */ callId: z.string().nullable() });
const customerRow = z.object({
  id, name: z.string(), since: z.iso.date().nullable(), bought: z.array(z.string()),
  /** "missing": nobody wrote a date down. "passed": the one there is in the past. Neither is ever guessed. */
  renewal: z.object({ state: z.enum(["coming", "passed", "missing"]), on: z.iso.date().nullable(), inDays: z.number().nullable() }),
  lastContact: z.object({ on: z.iso.date(), kind: z.enum(["email", "call", "meeting"]) }).nullable(),
  openPromises: z.number(), urgentTickets: z.number(), urgentSince: z.iso.date().nullable(), /** A payment is overdue. */ late: z.boolean(), /** null when no tool says it. */ use: z.string().nullable(),
  /** True from 90 days before the renewal on. */
  brief: z.boolean(),
});
const customerLines = customerRow.extend({ reasons: z.array(reasonLine) });
/** Why we can't tell who was quiet, if we can't. */
const contactState = z.object({ state: z.enum(["ok", "none", "off", "reading"]), late: z.boolean() });
export const customersView = z.object({
  total: z.number(), missing: z.number(), passed: z.number(),
  /** The renewals of the next 90 days with something wrong. */
  risk: z.object({ total: z.number(), coming: z.number(), customers: z.array(customerLines) }),
  /** Signs that they may need more. Nobody with whom something is wrong. */
  more: z.object({ total: z.number(), customers: z.array(customerLines) }),
  customers: z.array(customerRow), page: z.number(), hasMore: z.boolean(), contact: contactState, /** Does a tool say who uses the product? */ knowsUse: z.boolean(),
});
/** Half a page before a renewal. Code puts it together each time it is opened. */
export const renewalBriefView = z.object({
  customer: customerRow, /** "late": 30 days or fewer. */ stage: z.enum(["early", "late"]),
  wrong: z.array(reasonLine), good: z.array(reasonLine), promises: z.array(reasonLine),
  /** What to do before the day, in order. */ steps: z.array(z.string()),
  /** What they may need more of. null when something is wrong: then that comes first. */ more: z.array(reasonLine).nullable(),
  contact: contactState,
});

/** One company in the list, with what decides its place in it. */
const accountRow = z.object({
  id, name: z.string(), domain: z.string().nullable(), nextMeeting: instant.nullable(),
  /** The newest open deal. `others` is how many more are open. */
  deal: z.object({ stage: z.string(), value: z.string().nullable(), others: z.number() }).nullable(),
  lastCall: instant.nullable(),
});
const quoteView = z.object({ id, text: z.string(), topic: z.string().nullable(), saidOn: z.iso.date().nullable(), callTitle: z.string().nullable() });
export const accountView = z.object({
  id, name: z.string(), domain: z.string().nullable(), employees: z.string().nullable(), segment: z.string().nullable(),
  /** Names are null for a role that may not see them. */
  people: z.object({ count: z.number(), names: z.array(z.string()).nullable() }),
  /** Each approved fact about the ideal customer, and what the records say to it. Never a score. */
  fit: z.array(z.object({ key: z.string(), statement: z.string(), answer: z.enum(["yes", "no", "unknown"]), why: z.string() })),
  deals: z.array(z.object({ id, name: z.string(), stage: z.string(), value: z.string().nullable(), isOpen: z.boolean(), day: z.iso.date().nullable() })),
  meetings: z.array(z.object({ id, startsAt: instant, title: z.string().nullable() })),
  /** Open support tickets, without a word of what was written in them. `days` counts from the day it was opened. See src/metrics/tickets.ts. */
  tickets: z.object({
    state: z.enum(["none", "waiting", "ok", "late", "old_file"]), asOf: instant.nullable(), open: z.number(), urgent: z.number(), waiting: z.number(),
    oldest: z.object({ day: z.iso.date(), days: z.number() }).nullable(), topics: z.array(z.object({ topic: z.string().nullable(), count: z.number() })),
    listed: z.array(z.object({ id, day: z.iso.date(), days: z.number(), topic: z.string().nullable(), isUrgent: z.boolean(), isWaiting: z.boolean() })),
  }),
  quotes: z.array(quoteView), /** `done`: someone ticked it off. `callId` opens the call, for whoever may see what was said. */ promises: z.array(quoteView.extend({ done: z.boolean(), callId: z.string().nullable() })),
  /** True when this role sees only the quotes that someone marked safe to use, and there are others. */
  quotesHidden: z.boolean(),
  timeline: z.array(z.object({ id, kind: z.enum(["deal", "call", "meeting", "lead"]), day: z.iso.date(), title: z.string(), detail: z.string().nullable() })),
  /** True when older entries were left out. */
  older: z.boolean(),
  /** Competitors that came up on an open deal, once for each deal and competitor, and when last. Empty for a reader: a competitor card is for the team. */
  plans: z.array(z.object({ dealId: id, deal: z.string(), key: z.string(), name: z.string(), on: z.iso.date() })),
  /** What it published about itself, newest first. `watched`: it is on a list with the switch for news on. */
  news: z.object({ watched: z.boolean(), last: newsVisit.nullable(), items: z.array(newsView) }),
});
/** The plan for one deal. `rivals` is empty when no competitor came up, or the deal is over. */
export const planView = z.object({
  company: z.object({ id, name: z.string() }).nullable(),
  deal: z.object({ id, name: z.string(), stage: z.string(), value: z.string().nullable(), isOpen: z.boolean(), day: z.iso.date().nullable() }),
  /** True if we may read a kind of text in the CRM, such as notes. */
  crm: z.boolean(),
  rivals: z.array(z.object({
    key: z.string(), name: z.string(), times: z.number(),
    /** `text` is null when what was written may not be shown. */
    said: z.array(z.object({ id, text: z.string().nullable(), on: z.iso.date(), from: z.enum(["call", "crm_note", "crm_meeting", "crm_call", "crm_email"]), callId: z.string().nullable(), title: z.string().nullable() })),
    record: z.object({ says: z.string(), won: z.number(), lost: z.number(), past: z.array(z.object({ id, companyId: z.string().nullable(), company: z.string().nullable(), won: z.boolean(), on: z.iso.date(), reason: z.string().nullable() })) }),
    /** Word for word from the approved card. An empty list means that the card doesn't say. */
    card: z.object({ statement: z.string(), questioned: z.boolean(), win: z.array(z.string()), lose: z.array(z.string()), ask: z.array(z.string()) }),
  })),
});

/** Every line points at the record it came from: a part's `source` is the ID of one of `sources`. */
const briefLine = z.array(z.object({ kind: z.enum(["text", "value", "quote"]), text: z.string(), source: z.string().nullable() }));
export const briefView = z.object({
  meeting: z.object({ id, startsAt: instant, title: z.string(), companyId: id, company: z.string() }),
  /** "changed": the records moved on since it was written, so only the facts are shown, as they are now. */
  state: z.enum(["none", "ready", "changed"]),
  writtenAt: instant.nullable(),
  summary: z.array(briefLine), who: z.array(briefLine), standing: z.array(briefLine), said: z.array(briefLine), questions: z.array(briefLine),
  notes: z.array(z.string()),
  sources: z.array(z.object({ id: z.string(), label: z.string(), link: z.string().startsWith("/") })),
});

export const accountsApi = {
  accounts: { method: "GET", path: "/api/accounts", access: everyone, query: z.object({ search: z.string().trim().max(100, "Use 100 characters or fewer.").optional(), page: z.coerce.number().int().min(1).max(2_000).optional() }), returns: z.object({ accounts: z.array(accountRow), page: z.number(), more: z.boolean() }) },
  account: { method: "GET", path: "/api/accounts/:id", access: everyone, returns: accountView.extend({ involved: involvedView, /** null for a company that isn't a customer. */ customer: customerRow.nullable() }) },
  /** Those who bought, with their renewals. `show` leaves only the ones without a date, or with one that has passed. */
  customers: { method: "GET", path: "/api/customers", access: everyone, query: z.object({ show: z.enum(["missing", "passed"]).optional(), page: z.coerce.number().int().min(1).max(2_000).optional() }), returns: customersView },
  /** It quotes calls, so readers don't get it. */
  renewalBrief: { method: "GET", path: "/api/customers/:id/renewal", access: team, returns: renewalBriefView },
  /** What someone does in a deal, as your team knows it. null goes back to what the CRM says. Nothing changes in the CRM. */
  setDealRole: { method: "POST", path: "/api/deals/:id/people", access: team, body: z.object({ personId: id, role: dealRole.nullable() }), returns: z.object({ ok: z.literal(true) }) },
  /** What to do about the competitors that came up on one open deal. */
  plan: { method: "GET", path: "/api/deals/:id/plan", access: team, returns: planView },
  /** Ticks off something your side promised on a call, or takes the tick back. Nothing is sent, and nothing changes in the CRM. */
  markPromise: { method: "POST", path: "/api/promises/:id", access: team, body: z.object({ done: z.boolean() }), returns: z.object({ ok: z.literal(true) }) },
  /** The briefs of one local day, in order. `unmatched` counts the meetings whose company isn't known. */
  briefs: { method: "GET", path: "/api/briefs", access: team, query: z.object({ day: z.iso.date("Pick a day.") }), returns: z.object({ day: z.iso.date(), briefs: z.array(briefView), unmatched: z.number(), more: z.boolean() }) },
  /** Asking again while nothing changed gives the same brief and uses no AI. */
  makeBrief: { method: "POST", path: "/api/meetings/:id/brief", access: team, returns: briefView },
  /** The calendars in use, and whether each can be read right now. `email` is the address to share them with. */
  calendars: { method: "GET", path: "/api/connections/:id/calendars", access: ["owner"], returns: z.object({ email: z.string().nullable(), calendars: z.array(z.object({ address: z.string(), shared: z.boolean() })) }) },
  saveCalendars: { method: "POST", path: "/api/connections/:id/calendars", access: ["owner"], body: z.object({ calendars: z.array(address).min(1, "Add at least one calendar.").max(MOST_CALENDARS, `Use ${MOST_CALENDARS} calendars at most.`) }), returns: z.object({ next: z.literal("syncing"), id: z.string() }) },
  /** The body is an .ics file as it is. It is read right away and never stored. */
  uploadCalendar: { method: "POST", path: "/api/connections/:id/calendar-file", access: ["owner"], returns: z.object({ meetings: z.number(), matched: z.number() }) },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const accountsActions: Record<string, [done: string, tried: string]> = {
  "deal.role": ["Set who does what in a deal", "set who does what in a deal"],
  "promise.done": ["Ticked off a promise from a call", "tick off a promise from a call"],
  "promise.undo": ["Took back the tick on a promise", "take back the tick on a promise"],
  "brief.make": ["Made a meeting brief", "make a meeting brief"],
};
