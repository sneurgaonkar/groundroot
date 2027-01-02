// Who was invited to an event, who came, and who still needs an answer. Part
// of the agreement in ../contract.ts.
import { z } from "zod";

const EDIT = ["owner", "editor"] as const;
const ok = z.object({ ok: z.literal(true) });
/** What a list says about everyone on it. */
export const EVENT_LISTS = ["invited", "signed_up", "came", "talked"] as const;
/** Whom to write to afterwards. Each person is in one of them, the most important first. */
export const EVENT_GROUPS = ["talked", "came", "missed"] as const;
export const LEAST_KEEP = 1, MOST_KEEP = 365;

const person = z.object({ id: z.string(), name: z.string().nullable(), email: z.string(), company: z.string().nullable(), say: z.string() });
const people = z.object({ total: z.number(), rows: z.array(person) });
const eventView = z.object({
  counts: z.object({ invited: z.number(), signedUp: z.number(), came: z.number(), talked: z.number() }).nullable(),
  /** People on the list who are in the CRM, or whose company is. */
  known: z.number(), people: z.number(),
  /** The event's last day, from the plan. */
  day: z.iso.date().nullable(), isOver: z.boolean(),
  keep: z.object({ days: z.number(), until: z.iso.datetime().nullable() }),
  greet: people,
  /** null until a list says who came. Before that, nobody can be called missing. */
  after: z.array(people.extend({ id: z.enum(EVENT_GROUPS), title: z.string() })).nullable(),
  ai: z.enum(["on", "off", "limit"]),
});

export const eventsApi = {
  eventPeople: { method: "GET", path: "/api/campaigns/:id/event", access: EDIT, returns: eventView },
  /** The body is the file itself. Someone who is on two lists stays one person. */
  loadEventList: { method: "POST", path: "/api/campaigns/:id/event/lists/:list", access: EDIT, returns: z.object({ rows: z.number(), people: z.number(), added: z.number(), skipped: z.number(), own: z.number() }) },
  clearEvent: { method: "DELETE", path: "/api/campaigns/:id/event", access: EDIT, returns: ok },
  /** Makes a draft under Write. `id` is new, and the same one again makes no second draft. */
  draftForGroup: { method: "POST", path: "/api/campaigns/:id/event/draft", access: EDIT, body: z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{10,64}$/), group: z.enum(EVENT_GROUPS), how: z.enum(["ai", "hand"]), about: z.string().trim().max(1_000, "Use 1,000 characters or fewer."), next: z.string().trim().max(300, "Use 300 characters or fewer.") }), returns: z.object({ id: z.string() }) },
  /** For all events, also those that are here already. */
  keepEventLists: { method: "PATCH", path: "/api/event-lists", access: ["owner"], body: z.object({ days: z.number("Enter a number of days.").int("Enter whole days.").min(LEAST_KEEP, "Keep them for one day at least.").max(MOST_KEEP, "Use 365 days or fewer.") }), returns: ok },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const eventsActions: Record<string, [done: string, tried: string]> = {
  "event.load": ["Loaded a list of an event", "load a list of an event"],
  "event.clear": ["Deleted the people of an event", "delete the people of an event"],
  "event.keep": ["Changed how long lists of events are kept", "change how long lists of events are kept"],
};
