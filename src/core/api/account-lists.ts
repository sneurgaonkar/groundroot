// Lists of companies to win, and companies like the ones you won. Part of the agreement in ../contract.ts.
import { z } from "zod";
import { newsWatch } from "./news.ts";

export const MOST_ACCOUNT_LISTS = 50;
export const MOST_ON_LIST = 500;

const id = z.string().min(1).max(64);
const everyone = ["owner", "editor", "reader"] as const;
const team = ["owner", "editor"] as const;
const ok = z.object({ ok: z.literal(true) });
const ids = z.array(id).min(1, "Pick at least one company.").max(MOST_ON_LIST, `Pick ${MOST_ON_LIST} companies at most.`);

const words = z.array(z.string().trim().min(1).max(200)).max(20, "Use 20 at most.");
const staff = z.number().int("Enter a whole number.").min(0, "Enter 0 or more.").max(99_999_999, "Enter a smaller number.").nullable();
/** What the companies of a new list have in common. Empty and null mean any. */
export const listFilter = z.object({ segments: words, regions: words, minEmployees: staff, maxEmployees: staff, /** An owner in the CRM. */ ownerId: id.nullable(), /** Only companies that never had a deal. */ withoutDeal: z.boolean() })
  .refine((one) => one.segments.length + one.regions.length > 0 || one.minEmployees !== null || one.maxEmployees !== null || one.ownerId !== null || one.withoutDeal, { path: ["segments"], message: "Fill in at least one of these, or make the list by hand." })
  .refine((one) => one.minEmployees === null || one.maxEmployees === null || one.minEmployees <= one.maxEmployees, { path: ["maxEmployees"], message: "This is less than the number above it." });
export type ListFilter = z.output<typeof listFilter>;

const person = z.object({ id, name: z.string() });
export const accountListsView = z.object({
  lists: z.array(z.object({ id, name: z.string(), owner: person.nullable(), companies: z.number() })),
  canEdit: z.boolean(),
  /** Who can own a list: everyone here. */
  people: z.array(person),
  /** What the CRM knows, to pick from. */
  owners: z.array(person), segments: z.array(z.string()), regions: z.array(z.string()),
});

const fit = z.enum(["yes", "no", "unknown"]);
export const accountListView = z.object({
  id, name: z.string(), owner: person.nullable(), canEdit: z.boolean(), createdOn: z.iso.date(),
  /** What it was made from. null: by hand or from a file. */
  filter: z.object({ segments: z.array(z.string()), regions: z.array(z.string()), minEmployees: z.number().nullable(), maxEmployees: z.number().nullable(), owner: z.string().nullable(), withoutDeal: z.boolean() }).nullable(),
  rows: z.array(z.object({
    id, name: z.string(), domain: z.string().nullable(), industry: z.string().nullable(), employees: z.string().nullable(),
    /** What your approved facts about the ideal customer say, and why. null without such facts. */
    fit: z.object({ answer: fit, why: z.string() }).nullable(),
    people: z.number(), lastContact: z.iso.date().nullable(), /** In the weeks that are shown. */ meetings: z.number(),
    deal: z.object({ count: z.number(), value: z.string().nullable() }).nullable(),
    isCustomer: z.boolean(),
  })),
  /** Each is the sum of its column. */
  totals: z.object({ companies: z.string(), people: z.string(), inTouch: z.string(), meetings: z.string(), openDeals: z.string(), openValue: z.string() }),
  /** Whole weeks, newest first. The newest one isn't over yet. */
  weeks: z.array(z.object({ from: z.iso.date(), to: z.iso.date(), inTouch: z.string(), meetings: z.string(), newDeals: z.string(), running: z.boolean() })),
  /** What is missing and where to set it, in plain sentences. */
  notes: z.array(z.string()),
  /** Whether Groundroot looks for news about these companies, and how that goes. */
  news: newsWatch,
});

const trait = z.enum(["industry", "size", "source"]);
export const similarView = z.object({
  /** "few": fewer won customers with known details than we need to see a pattern. */
  state: z.enum(["ok", "few"]),
  won: z.number(), least: z.number(), total: z.number(),
  companies: z.array(z.object({ id, name: z.string(), domain: z.string().nullable(), shares: z.array(z.object({ what: trait, value: z.string() })), /** How many won customers have all of this. */ customers: z.number() })),
  notes: z.array(z.string()),
});

export const accountListsApi = {
  accountLists: { method: "GET", path: "/api/account-lists", access: everyone, returns: accountListsView },
  accountList: { method: "GET", path: "/api/account-lists/:id", access: everyone, returns: accountListView },
  /** The page makes the ID, so saving twice makes one list. A filter is used once, when the list is made. */
  saveAccountList: { method: "POST", path: "/api/account-lists/:id", access: team, body: z.object({ name: z.string().trim().min(1, "Give the list a name.").max(80, "Use 80 characters or fewer."), ownerId: id.nullable(), filter: listFilter.nullable() }), returns: z.object({ id, companies: z.number() }) },
  removeAccountList: { method: "DELETE", path: "/api/account-lists/:id", access: team, returns: ok },
  addToAccountList: { method: "POST", path: "/api/account-lists/:id/companies", access: team, body: z.object({ companyIds: ids }), returns: ok },
  takeOffAccountList: { method: "POST", path: "/api/account-lists/:id/take-off", access: team, body: z.object({ companyIds: ids }), returns: ok },
  /** The body is a CSV file as it is. It is read right away and never stored. */
  addFileToAccountList: { method: "POST", path: "/api/account-lists/:id/file", access: team, returns: z.object({ added: z.number(), already: z.number(), /** Names we don't know, and names that more than one company has. The first ones of each. */ unknown: z.object({ count: z.number(), names: z.array(z.string()) }), unclear: z.object({ count: z.number(), names: z.array(z.string()) }) }) },
  /** Companies already in the CRM that never had a deal and share something with the ones you won. */
  similarCompanies: { method: "GET", path: "/api/account-lists/:id/similar", access: everyone, returns: similarView },
} as const;

/** Each action in the activity log: as it reads when it worked, and after "Tried to". */
export const accountListsActions: Record<string, [done: string, tried: string]> = {
  "account_list.save": ["Saved a list of target companies", "save a list of target companies"],
  "account_list.remove": ["Deleted a list of target companies", "delete a list of target companies"],
  "account_list.add": ["Put companies on a list", "put companies on a list"],
  "account_list.take_off": ["Took companies off a list", "take companies off a list"],
};
