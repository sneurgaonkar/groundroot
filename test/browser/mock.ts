// Made-up answers for the screens. Each one is typed by src/core/contract.ts
// and checked against it, so a test can't pass on an answer the Worker can't give.
import { squeezed } from "./squeezed.ts";
import { test as base, expect, type Page, type Request } from "@playwright/test";
import type { z } from "zod";
import { API, errorBody, type Api, type Returns } from "../../src/core/contract.ts";
import { ASKS, ASSISTANT } from "./assistant-answers.ts";
import { ANSWER, ASK, given, PLAIN, turn } from "./answers.ts";
import { BOARD, LEAD_ROWS, LOST_ROWS, NO_NUMBERS } from "./board.ts";
import { TOOLS } from "../../src/connectors/tools.ts";
import type { Body as ConnectionsBody, Connection, ToolShown } from "../../src/modules/connections/output.ts";
import { fileWay, keyWay } from "../../src/modules/connections/ways.ts";
import type { Body as HomeBody } from "../../src/modules/home/output.ts";

export { expect };
type Key = keyof Api;
export class Refusal {
  constructor(readonly status: number, readonly code: string, readonly what: string, readonly next: string, readonly fields?: Record<string, string>) {}
}
export const REFUSED = new Refusal(500, "internal", "Something went wrong on our side.", "Try again.");
export const SIGNED_OUT = new Refusal(401, "signed_out", "You're signed out.", "Sign in and try again.");
const file = (name: string, text: string) => ({ file: name, text });
type File = ReturnType<typeof file>;
export const NEVER = "never" as const;
type Answer<K extends Key> = (Returns<K> extends Response ? File : Returns<K>) | Refusal | typeof NEVER;
export type Asked = { params: Record<string, string>; query: Record<string, string>; body: unknown; request: Request };
export type Answers = { [K in Key]?: Answer<K> | ((asked: Asked) => Answer<K>) };

// --- One made-up workspace ---

const at = (day: string, time = "14:05") => `${day}T${time}:00.000Z`;
export const NOW = new Date(at("2027-03-01", "15:00"));

export const homeModule = { name: "home", title: "Home", description: "What stands out, what waits for you and what changed.", menu: { group: "main" as "main" | "work" | "setup", note: null as string | null }, release: 1, roles: ["owner", "editor", "reader"] as ("owner" | "editor" | "reader")[], enabled: true, dataReady: true, needs: [] as string[], reads: [] as string[], pages: [] as Returns<"session">["modules"][number]["pages"], actions: [] as Returns<"session">["modules"][number]["actions"] };
export const reviewModule = { ...homeModule, name: "weekly-review", title: "Weekly review", description: "What moved, and why it probably moved.", release: 2, enabled: false, dataReady: false, needs: ["deals", "leads"] };

export const numbersModule = { ...homeModule, name: "numbers", title: "Numbers", description: "Leads, pipeline, visits and spend, each with the rows behind it." };

export const askModule = { ...homeModule, name: "ask", title: "Ask", description: "Ask about your numbers, customers and campaigns. Every answer shows where it comes from." };

const workspace = { name: "Harbor Lane Software", currency: "USD", timeZone: "America/New_York", weekStartsOn: 1, fiscalYearStartMonth: 1, readersSeeTranscripts: false, morningNote: false, sellsByUsage: false, chat: ["slack" as const] };
export const OWNER: Returns<"session"> = {
  setupNeeded: false, version: "0.0.1",
  person: { id: "u1", name: "Maya Ortiz", email: "maya@harborlane.example", role: "owner", twoStep: true },
  workspace, modules: [homeModule, reviewModule], sampleLoaded: true, sampleMixed: false,
};
export const READER: Returns<"session"> = { ...OWNER, person: { id: "u3", name: "Priya Nair", email: "priya@harborlane.example", role: "reader", twoStep: false }, modules: [homeModule] };
/** Everyone who can open the Numbers page, too. */
export const withNumbers = (session: Returns<"session"> = OWNER): Returns<"session"> => ({ ...session, modules: [homeModule, numbersModule] });
export const withAsk = (session: Returns<"session"> = OWNER): Returns<"session"> => ({ ...session, modules: [homeModule, askModule, numbersModule] });
export const VISITOR: Returns<"session"> = { setupNeeded: false, version: "0.0.1", person: null, workspace: null, modules: [], sampleLoaded: false, sampleMixed: false };
/** An owner who still has to set up two-step sign-in: the server sends nothing but who they are. */
export const NEW_OWNER: Returns<"session"> = { ...OWNER, person: { ...OWNER.person!, twoStep: false }, modules: [], sampleLoaded: false, sampleMixed: false };
const TEST_KEY = "TEST".repeat(8);
export const STARTED: Returns<"startTwoStep"> = { key: TEST_KEY, link: `otpauth://totp/Groundroot:maya%40harborlane.example?secret=${TEST_KEY}&issuer=Groundroot`, sealed: "made-up-sealed-key" };
export const CODES: Returns<"confirmTwoStep"> = { backupCodes: ["aaaaa-bbbbb", "ccccc-ddddd", "eeeee-fffff", "ggggg-hhhhh", "iiiii-jjjjj", "kkkkk-lllll", "mmmmm-nnnnn", "ooooo-ppppp", "qqqqq-rrrrr", "wwwww-wwwww"] };
export const NEW_INSTALL: Returns<"session"> = { ...VISITOR, setupNeeded: true };

const change = (n: number, title: string, kind: string, channel: string | null, happenedOn: string) => ({ id: `c${n}`, title, kind, channel, happenedOn });
export const HOME: HomeBody = {
  empty: false, standouts: BOARD.standouts,
  numbers: { period: BOARD.period, cards: BOARD.cards.filter((card) => ["leads", "qualified_leads", "open_pipeline", "won_revenue"].includes(card.definition.id)) },
  waiting: { draftFacts: 2, suggestions: 0, review: { id: "r1", from: "2027-02-22", to: "2027-02-28" }, meetings: null, signals: 0, campaigns: 0, connections: [{ id: "s3", label: "Search Console" }], problems: 1, questions: { total: 7, newest: "Four companies found the price page confusing. Should it show prices per clinic or per person?" } },
  firstSteps: { crm: false, definitions: false, people: true },
  changes: [
    change(1, "LinkedIn campaign paused", "campaign", "linkedin", "2027-02-23"), change(2, "Price page rewritten", "website", null, "2027-02-19"), change(3, "Spring webinar invites sent", "email", "email", "2027-02-16"),
    change(4, "Booth at the clinic managers' meeting", "event", "events", "2027-02-11"), change(5, "Google Ads budget raised", "campaign", "google_ads", "2027-02-08"), change(6, "Trade show list imported", "data", null, "2027-02-03"), change(7, "New case study", "website", null, "2027-01-28"),
  ],
  runs: [{ id: "r2", module: "weekly-review", started: at("2027-02-22", "11:00"), status: "partial", errorPlain: "Two calls couldn't be read. The rest is included." }],
};
/** What a reader gets: nothing waits for them. */
export const READER_HOME: HomeBody = { ...HOME, waiting: { draftFacts: 0, suggestions: 0, review: null, meetings: null, signals: 0, campaigns: 0, connections: [], problems: null, questions: { total: 0, newest: null } }, firstSteps: null };
export const EMPTY_HOME: HomeBody = { empty: true, standouts: NO_NUMBERS.standouts, numbers: { period: BOARD.period, cards: [] }, waiting: { draftFacts: 0, suggestions: 0, review: null, meetings: null, signals: 0, campaigns: 0, connections: [], problems: 0, questions: { total: 0, newest: null } }, firstSteps: { crm: false, definitions: false, people: false }, changes: [], runs: [] };
export const homePage = (more: Partial<Returns<"module">> = {}): Returns<"module"> => ({ module: homeModule, state: "ready", asOf: at("2027-03-01", "08:10"), sample: true, body: HOME, ...more });

export const numbersPage = (body: Returns<"numbers"> = BOARD, more: Partial<Returns<"module">> = {}): Returns<"module"> => ({ module: numbersModule, state: "ready", asOf: at("2027-03-01", "08:10"), sample: true, body: { ...body, preset: "last_week" }, ...more });

export const askPage = (body: Partial<typeof ASK> = {}, more: Partial<Returns<"module">> = {}): Returns<"module"> => ({ module: askModule, state: "ready", asOf: null, sample: true, body: { ...ASK, ...body }, ...more });
// --- Connections ---

export const connectionsModule = { ...homeModule, name: "connections", title: "Connections", menu: { group: "setup" as "main" | "work" | "setup", note: null }, description: "The tools your numbers come from, what each one shares, and how to stop it.", roles: ["owner", "editor"] as ("owner" | "editor" | "reader")[] };
export const WITH_CONNECTIONS: Returns<"session"> = { ...OWNER, sampleLoaded: false, sampleMixed: false, modules: [homeModule, connectionsModule, reviewModule] };
export const EDITOR: Returns<"session"> = { ...WITH_CONNECTIONS, person: { id: "u2", name: "Dev Kowalczyk", email: "dev@harborlane.example", role: "editor", twoStep: true }, modules: [homeModule, connectionsModule] };
type Kind = ToolShown["kind"];
const access = (kind: Kind, route: string): Connection["access"] => ({
  reads: kind === "slack" || kind === "teams" ? ["Nothing. It only posts its own notes to one channel"] : ["Names, dates and totals of the records above"],
  wider: route === "direct" ? "The key can only read, and it works until you delete it." : null,
  passesThrough: [...(route === "direct" ? [{ name: TOOLS[kind].title, sees: "That Groundroot asks for it, and when." }] : []), { name: "Cloudflare", sees: "Everything, in your own account." }],
});
export const connection = (kind: Kind, more: Partial<Connection> = {}): Connection => ({
  id: `src-${kind}`, kind, route: TOOLS[kind].routes[0] ?? "csv", label: TOOLS[kind].title, state: "connected", problem: null, choice: null, brandWords: null, email: null,
  lastOkAt: at("2027-03-01", "08:10"), late: false, access: access(kind, more.route ?? TOOLS[kind].routes[0] ?? "csv"), sync: null, missing: null, activity: null, fields: null, often: null, leftOut: [], channels: null, sheet: null,
  newestDay: TOOLS[kind].objects.includes("days") ? { day: "2027-02-27", stopped: false } : null,
  reloadDays: TOOLS[kind].objects.includes("days") && (more.route ?? TOOLS[kind].routes[0]) === "direct" && more.state !== "disconnected" ? 5 : null, ...more,
});
export const syncRun = (more: Partial<NonNullable<Connection["sync"]>> = {}): NonNullable<Connection["sync"]> =>
  ({ id: "run-1", status: "ok", started: at("2027-03-01", "08:00"), finished: at("2027-03-01", "08:10"), rowsIn: 1204, rowsSkipped: 0, missing: null, progress: [], ...more });
/** The whole page, with the given tools connected and the rest not. */
export function connectionsPage(connected: Partial<Record<Kind, Connection>> = {}, { shared = null, ...more }: Partial<Returns<"module">> & { shared?: string | null } = {}): Returns<"module"> {
  const body: ConnectionsBody = {
    tools: (Object.keys(TOOLS) as Kind[]).filter((kind) => TOOLS[kind].routes.length > 0 || connected[kind]).map((kind) => {
      const { title, description, brings, routes, choice, uploads } = TOOLS[kind];
      return {
        kind, title, description, brings, choice, connection: connected[kind] ?? null,
        routes: routes.map((route) => ({ ...(route === "direct" ? keyWay(kind, title, shared) : fileWay(kind)), access: access(kind, route) })),
        uploads: uploads.map(({ object, title, columns }) => ({ object, title, columns: columns.map(({ name, label, help, required, perFile }) => ({ name, label, help, required, ...(perFile && { perFile: [...perFile] }) })) })),
      };
    }),
  };
  return { module: connectionsModule, state: "ready", asOf: null, sample: false, body, ...more };
}

export const PEOPLE: Returns<"people"> = {
  people: [
    { id: "u1", name: "Maya Ortiz", email: "maya@harborlane.example", role: "owner", twoStep: true, lastSeenAt: at("2027-03-01") },
    { id: "u2", name: "Dev Kowalczyk", email: "dev@harborlane.example", role: "editor", twoStep: true, lastSeenAt: at("2027-02-26") },
    { id: "u3", name: "Priya Nair", email: "priya@harborlane.example", role: "reader", twoStep: false, lastSeenAt: null },
  ],
  invites: [{ id: "i1", purpose: "invite", email: "sam.whitlock@harborlane.example", role: "editor", expiresAt: at("2027-03-06") }],
};
const event = (id: string, day: string, action: string, more: Partial<Returns<"audit">["events"][number]> = {}) =>
  ({ id, happenedAt: at(day), actorName: "Maya Ortiz", action, targetKind: null, targetId: null, result: "ok" as const, ...more });
export const EVENTS: Returns<"audit"> = {
  before: "page-2",
  events: [
    event("e1", "2027-03-01", "sign_in"),
    event("e2", "2027-03-01", "sign_in", { actorName: null, result: "refused" }),
    event("e3", "2027-02-28", "module.switch", { targetKind: "module", targetId: "weekly-review" }),
    event("e4", "2027-02-28", "invite.create"),
    event("e5", "2027-02-26", "backup.download"),
    event("e6", "2027-02-26", "somebody.did_something_new", { actorName: "Dev Kowalczyk" }),
  ],
};
export const RUNS: Returns<"runs"> = {
  runs: [
    { id: "n1", kind: "morning", title: "Morning message", does: "Sends one Slack message with what waits for your team.", counts: "Sent", state: "ok", startedAt: "2027-03-01T13:00:00.000Z", finishedAt: "2027-03-01T13:00:02.000Z", problem: null },
    { id: "n2", kind: "automation", title: "When a page you watch changes, post a note to Slack.", does: "An automation from the Automations page.", counts: null, state: "waits", startedAt: "2027-03-01T12:00:00.000Z", finishedAt: null, problem: null },
    { id: "n3", kind: "sync", title: "Sync of HubSpot", does: "Copies what is new. It reads the tool and changes nothing there.", counts: "1,204 records came in, 3 records left out", state: "failed", startedAt: "2027-03-01T08:00:00.000Z", finishedAt: "2027-03-01T08:04:00.000Z", problem: "HubSpot doesn't accept the key any more." },
  ],
  before: null,
  nightly: [{ id: "tidy_up", title: "Nightly tidy-up", does: "Deletes what has run out: old sessions, links, meeting briefs and chats.", lastOkAt: "2027-03-01T05:15:00.000Z", failures: 0, problem: null }],
  late: null,
};
export const HEALTH: Returns<"health"> = {
  ok: true, version: "0.0.1", databaseBytes: 48_300_000, databaseLimitBytes: 10_000_000_000, aiSpendUsd: 3.4, place: { region: "wnam", answerMs: 4, isFarFromYou: false },
  stored: [{ kind: "companies", rows: 412 }, { kind: "leads", rows: 903 }, { kind: "deals", rows: 160 }, { kind: "calls", rows: 120 }, { kind: "meetings", rows: 20 }, { kind: "campaigns", rows: 6 }],
  jobs: [
    { name: "backup.weekly", lastOkAt: at("2027-02-28", "09:00"), lastErrorCode: null, failuresInARow: 0 },
    { name: "tries.forget", lastOkAt: at("2027-02-26", "09:00"), lastErrorCode: "internal", failuresInARow: 3 },
  ],
  sources: [
    { id: "smp_s1", label: "Quillmere Shifts (sample)", kind: "sample", status: "connected", lastOkAt: at("2027-03-01", "08:10"), newestDay: null, late: false },
    { id: "s2", label: "Customer records", kind: "crm", status: "needs_attention", lastOkAt: at("2027-02-26"), newestDay: null, late: true },
  ],
  errors: [{ code: "internal", route: "/api/modules/:name", version: "0.0.1", times: 4, lastSeen: at("2027-02-27") }],
};
export const ALERT = { id: "a1", kind: "backup_failed", subject: "", what: "The last backup didn't finish.", next: "Open Settings and start one now.", openedAt: at("2027-02-28") };
export const BACKUPS: Returns<"backups"> = { running: false, backups: [
  { key: "backups/2027-02-28.grb", createdAt: at("2027-02-28", "09:00"), bytes: 3_420_000 },
  { key: "backups/2027-02-21.grb", createdAt: at("2027-02-21", "09:00"), bytes: 3_180_000 },
] };
export const YOUR_DATA: Returns<"yourData"> = { export: { state: "none", readyAt: null, expiresAt: null, bytes: null, problem: null }, backups: { count: 2, oldest: at("2027-02-21", "09:00") }, restored: null, copy: null };
export const EXPORT_READY: Returns<"yourData"> = { ...YOUR_DATA, export: { state: "ready", readyAt: at("2027-03-01"), expiresAt: at("2027-03-02"), bytes: 47_200_000, problem: null } };
export const NO_COUNTS: Returns<"forgetPerson">["counts"] = { records: 0, leads: 0, activities: 0, meetings: 0, lines: 0, quotes: 0, mentions: 0, answers: 0, uploads: 0 };
export const FOUND: Returns<"lookUpPerson"> = {
  people: [
    { id: "p1", name: "Odalys Vantrell", company: "Larkhollow Family Clinic", source: "HubSpot", hasEmail: true, sure: true },
    { id: "p2", name: "Odalys Vantrell", company: null, source: "Trade show list", hasEmail: false, sure: false },
  ],
  names: ["Odalys Vantrell"], untraceable: 3,
  counts: { records: 1, leads: 1, activities: 4, meetings: 2, lines: 41, quotes: 3, mentions: 6, answers: 1, uploads: 0 },
};
export const CALLS_STATE: Returns<"callsState"> = { consent: { at: at("2027-02-01"), by: "Maya Ortiz" }, keepDays: 180, stored: 3, questions: 1 };
export const TOKEN = "made-up-token-made-up-token-made-up-token";

/** Nobody has set up the copy to BigQuery. */
export const NO_COPY: Returns<"copyOut"> = { state: "off", running: false, dataset: null, location: null, people: false, quotes: false, tables: 0, lastOkAt: null, late: false, problem: null };

export const COPY_ON: Returns<"copyOut"> = { ...NO_COPY, state: "on", dataset: "harborlane-data.groundroot", location: "US", quotes: true, tables: 14, lastOkAt: at("2027-03-01", "11:42") };

const DEFAULTS: Answers = {
  learn: { ai: "on", website: null, run: null },
  session: OWNER,
  automationPlaces: { chats: [], app: false, channels: [], people: [], sources: [], industries: [], problem: null },
  module: ({ params }) => (params.name === "home" ? homePage() : params.name === "numbers" ? numbersPage() : params.name === "ask" ? askPage() : homePage({ module: { ...reviewModule, enabled: true }, state: "needs_data", asOf: null, body: null })),
  subPage: ({ params }) => homePage({ page: homeModule.pages.find((page) => page.name === params.page), body: null }),
  alerts: { alerts: [] },
  copyOut: NO_COPY,
  numbers: BOARD,
  numberRows: LEAD_ROWS,
  bridgeRows: LOST_ROWS,
  ask: given(ANSWER),
  askReady: given(PLAIN),
  chats: { chats: [], before: null, keepDays: 90 },
  chat: { id: "chat-1", title: PLAIN.question, turns: [turn(PLAIN)] },
  renameChat: { ok: true },
  deleteChat: { ok: true },
  chatDays: { days: 90, older: 0 },
  keepChats: { ok: true },
  answers: { answers: [] },
  saveAnswer: { id: "o1" },
  deleteAnswer: { ok: true },
  people: PEOPLE,
  audit: ({ query }) => (query.before ? { events: [event("e9", "2027-02-20", "setup")], before: null } : EVENTS),
  sessions: { sessions: [
    { id: "s1", startedAt: at("2027-03-01", "13:20"), lastUsedAt: at("2027-03-01", "15:00"), here: true },
    { id: "s2", startedAt: at("2027-02-27", "14:10"), lastUsedAt: at("2027-03-01", "02:45"), here: false },
  ] },
  health: HEALTH,
  runs: RUNS,
  callsState: CALLS_STATE,
  pageGroups: { groups: [] },
  backups: BACKUPS,
  yourData: YOUR_DATA,
  assistant: ASSISTANT,
  lookAtProgram: ASKS,
  lookUpPerson: FOUND,
  forgetPerson: { counts: FOUND.counts },
  lookUpLink: { purpose: "invite", email: "sam.whitlock@harborlane.example", role: "editor", workspaceName: "Harbor Lane Software" },
};

// --- Answering ---

export type Api_ = {
  /** Changes answers from here on. */
  now: (answers: Answers) => void;
  /** What the screens sent, newest last. */
  sent: { key: Key; params: Record<string, string>; body: unknown; headers: Record<string, string> }[];
  last: (key: Key) => Api_["sent"][number];
  /** For `expect.poll`, right after a click: the request may still be on its way. */
  lastBody: (key: Key) => unknown;
};

const routes = (Object.keys(API) as Key[]).map((key) => {
  const names: string[] = [];
  const pattern = API[key].path.replace(/:(\w+)/g, (_, name: string) => { names.push(name); return "([^/]+)"; });
  return { key, method: API[key].method, names, pattern: new RegExp(`^${pattern}$`) };
});

async function answerWith(page: Page, answers: Answers): Promise<Api_> {
  const current: Answers = { ...DEFAULTS, ...answers };
  const sent: Api_["sent"] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const match = routes.find((item) => item.method === request.method() && item.pattern.test(url.pathname));
    if (!match) throw new Error(`The screens asked for an address that isn't in contract.ts: ${request.method()} ${url.pathname}`);
    const { key } = match;
    const values = url.pathname.match(match.pattern)!.slice(1).map(decodeURIComponent);
    const params = Object.fromEntries(match.names.map((name, i) => [name, values[i]!]));
    const definition = API[key] as { body?: z.ZodType; returns: z.ZodType | "file" };
    const body = definition.body ? definition.body.parse(request.postDataJSON()) : undefined;
    sent.push({ key, params, body, headers: request.headers() });

    const given = current[key];
    if (given === undefined) throw new Error(`No made-up answer for ${key}`);
    const answer = typeof given === "function" ? given({ params, query: Object.fromEntries(url.searchParams), body, request }) : given;
    if (answer === NEVER) return; // Leaves the page waiting.
    if (answer instanceof Refusal) {
      const { status, code, what, next, fields } = answer;
      return route.fulfill({ status, json: errorBody.parse({ error: { code, what, next, fields, ref: "3fa94c01b7de" } }) });
    }
    if (definition.returns === "file") {
      const { file: name, text } = answer as File;
      return route.fulfill({ body: text, headers: { "content-disposition": `attachment; filename="${name}"` } });
    }
    return route.fulfill({ json: definition.returns.parse(answer) });
  });
  return {
    now: (more) => Object.assign(current, more),
    sent,
    lastBody: (key) => sent.findLast((item) => item.key === key)?.body,
    last: (key) => sent.findLast((item) => item.key === key) ?? (() => { throw new Error(`${key} was never asked for`); })(),
  };
}

/** `page` fails its test on a script error or anything our content rules block. */
export const test = base.extend<{ api: (answers?: Answers) => Promise<Api_> }>({
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(`script error: ${error.message}`));
    // A page that breaks shows a message in its place, so nothing is thrown. The browser only notes it. Code that can't be fetched is another matter, with a test of its own.
    page.on("console", (note) => { if (note.type() === "error" && /^(Type|Reference|Range|Syntax)Error\b(?!: Failed to fetch)/.test(note.text())) problems.push(`a page broke: ${note.text().split("\n")[0]}`); });
    await page.exposeFunction("reportBlocked", (text: string) => problems.push(`blocked by our content rules: ${text}`));
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (event) => (window as unknown as { reportBlocked(text: string): void }).reportBlocked(`${event.violatedDirective} ${event.blockedURI}`));
    });
    await page.clock.setFixedTime(NOW);
    await use(page);
    // Wherever the test ended, which for the looks of a page is a small phone.
    if (!page.isClosed() && page.url().startsWith("http")) {
      // Each computer brings its own letters. These are about the widest.
      await page.evaluate(() => { const sheet = document.styleSheets[0]; sheet?.insertRule('* { font-family: "DejaVu Sans", Verdana, sans-serif !important }', sheet.cssRules.length); });
      problems.push(...(await squeezed(page)).map((text) => `squeezed: ${text}`));
    }
    expect(problems).toEqual([]);
  },
  api: async ({ page }, use) => { await use((answers = {}) => answerWith(page, answers)); },
});
export { file };
