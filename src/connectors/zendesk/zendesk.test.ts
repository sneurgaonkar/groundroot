import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { companies, sources } from "../../db/schema.ts";
import { db } from "../../ops/test-helpers.ts";
import { addSource, runOf, sync } from "../../sync/test-kit.ts";
import { openConnector } from "../index.ts";
import { addWorkspace, json, timeOut } from "../test-helpers.ts";
import type { TicketRecord } from "../types.ts";
import { zendeskConnector } from "./index.ts";
import { hostOf, readZendeskKey, tidyZendeskKey } from "./key.ts";
import { dropDown, onZendesk, organization, SECRET, settings, ticket, type Options, type World } from "./test-fake.ts";

// A sentence with a name in it, in every field of the fake that holds words.
const SAID = "Odalys Vantrell says the zebrafinch is broken, mail odalys@leakprobe.example", LEAK = /odalys|vantrell|zebrafinch|leakprobe/i;
beforeEach(() => void vi.useFakeTimers({ now: new Date("2027-03-01T08:00:00Z"), toFake: ["Date"] }));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const code = (work: () => unknown) => Promise.resolve().then(work).then(() => null, (error: { code: string }) => error.code);
const world = (more: Partial<World> = {}): World => ({ tickets: [], organizations: [], fields: [], ...more });
const HARBOR = organization(5, "Harbor Lane", ["harborlane.example", "other.example"], SAID);
const only = (sent: ReturnType<typeof onZendesk>, path: string) => sent.filter((one) => one.path === path);

async function readAll() {
  const { read } = zendeskConnector(settings), records: TicketRecord[] = [], skipped: unknown[] = [];
  let position: string | null = null;
  do {
    const page: Awaited<ReturnType<typeof read<"tickets.page">>> = await read("tickets.page", { position });
    records.push(...page.records);
    skipped.push(...page.skipped);
    position = page.next;
  } while (position);
  return { records, skipped };
}

test("the secret goes only to the company's own address", () => {
  for (const address of ["harborlane", "HarborLane.zendesk.com", " https://harborlane.zendesk.com/agent/tickets/1?x#y ", "https://harborlane.zendesk.com"]) expect(hostOf(address)).toBe("harborlane.zendesk.com");
  for (const other of ["", "www", "support.zendesk.com", "zendesk.com", "http://harborlane.zendesk.com", "harborlane.zendesk.com.evil.example", "https://harborlane.zendesk.com@evil.example", "https://me@harborlane.zendesk.com", "https://harborlane.zendesk.com:8443", "https://a.b.zendesk.com", "https://evil.example/harborlane.zendesk.com", "help.harborlane.example"]) expect(() => hostOf(other), other).toThrow("zendesk_address");
  for (const [secret, id] of [["", "groundroot"], [SECRET, ""], [SECRET, "two words"], ["short", "groundroot"], [SECRET, SECRET], ["https://harborlane.zendesk.com", "groundroot"]] as const) expect(() => tidyZendeskKey(secret, "harborlane", id), `${secret} ${id}`).toThrow("zendesk_key_form");
  for (const other of [undefined, "", "{}", SECRET]) expect(() => readZendeskKey(other)).toThrow("tool_signed_out");
});

test("connecting asks for a token that can only read, tries each right once, and a refusal says what to do", async () => {
  const sent = onZendesk(world()), { connect, status } = zendeskConnector(settings);
  await connect();
  expect(sent.map(({ method, url }) => `${method} ${url.host}${url.pathname}`)).toEqual(["POST harborlane.zendesk.com/oauth/tokens", "GET harborlane.zendesk.com/api/v2/tickets", "GET harborlane.zendesk.com/api/v2/organizations/show_many"]);
  expect(sent[0]!.body).toEqual({ grant_type: "client_credentials", client_id: "groundroot", client_secret: SECRET, scope: "tickets:read organizations:read account_settings:read" });
  expect(sent[1]!.headers.get("authorization")).toBe("Bearer made-up-token");
  const attempt = (options: Options) => { onZendesk(world(), options); return code(zendeskConnector(settings).connect); };
  expect(await attempt({ scopes: "tickets:read organizations:read" })).toBeNull();
  expect(await attempt({ scopes: "tickets:read" })).toBe("zendesk_rights");
  for (const [where, all] of [
    ["/oauth/tokens", [[400, "zendesk_key_wrong"], [401, "zendesk_key_wrong"], [404, "zendesk_address_wrong"], [301, "zendesk_address_wrong"], [429, "tool_slow_down"], [503, "tool_unavailable"]]],
    ["/api/v2/tickets", [[401, "zendesk_key_wrong"], [403, "zendesk_rights"], [422, "tool_refused"], [429, "tool_slow_down"]]], ["/api/v2/organizations/show_many", [[403, "zendesk_rights"]]],
  ] as const) for (const [status_, expected] of all) expect(await attempt({ instead: ({ path }) => (path === where ? json({ error: SAID, description: SAID }, status_) : null) }), `${where} ${status_}`).toBe(expected);
  expect(await attempt({ instead: timeOut })).toBe("tool_timeout");
  onZendesk(world(), { instead: () => json({ error: "invalid_client" }, 401) });
  expect(await zendeskConnector(settings).status()).toEqual({ state: "broken", code: "zendesk_key_wrong" });
  onZendesk(world());
  expect(await status()).toEqual({ state: "connected" });
});

test("a token that ran out is replaced once", async () => {
  let refused = 0;
  const sent = onZendesk(world({ tickets: [ticket(1, SAID)] }), { instead: ({ path }) => (path === "/api/v2/tickets" && refused++ === 0 ? json({ error: "invalid_token" }, 401) : null) });
  expect((await readAll()).records).toHaveLength(1);
  expect(only(sent, "/oauth/tokens")).toHaveLength(2);
});

test("tickets come in with their dates, state, topic and company, and with nothing that anyone wrote", async () => {
  const said = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
  const sent = onZendesk(world({
    organizations: [HARBOR, organization(6, "Fernhill", [], SAID)], solved: { 4: "2027-02-05T09:00:00Z" },
    // The surest name wins, and a list that is off doesn't count.
    fields: [dropDown(SAID, { id: 1 }), dropDown("Reason", { id: 2 }), dropDown("Topic", { id: 3, active: false }), dropDown("Topic", { id: 4, type: "text" }), dropDown(" Category ")],
    tickets: [
      ticket(1, SAID, { priority: "urgent", organization_id: 5, topic: "shift_swaps" }), ticket(2, SAID, { status: "pending", priority: "high", organization_id: 6, topic: "billing_refund" }), ticket(3, SAID, { status: "hold", organization_id: 9, topic: "long", type: "question" }),
      ticket(4, SAID, { status: "solved", organization_id: 5, topic: SAID, type: "incident" }), ticket(5, SAID, { status: "closed", updated_at: "2026-10-01T09:00:00Z" }), ticket(6, SAID, { status: "deleted" }), ticket(7, SAID, { status: "new", updated_at: "2025-10-01T09:00:00Z" }),
    ],
  }));
  const { records, skipped } = await readAll();
  expect(skipped).toEqual([]);
  const one = { openedAt: "2027-02-01T15:00:00.000Z", closedAt: null, state: "open", isUrgent: false, topic: null, domain: null, companyName: null }, harbor = { domain: "harborlane.example", companyName: "Harbor Lane" };
  expect(records).toEqual([
    { ...one, externalId: "1", isUrgent: true, topic: "Shift swaps", ...harbor }, { ...one, externalId: "2", state: "waiting", topic: "Billing: Refunds", companyName: "Fernhill" }, { ...one, externalId: "3" },
    { ...one, externalId: "4", state: "closed", closedAt: "2027-02-05T09:00:00.000Z", topic: "Incident", ...harbor }, { ...one, externalId: "7" },
  ]);
  expect(JSON.stringify(records)).not.toMatch(LEAK);
  for (const spy of said) expect(spy).not.toHaveBeenCalled();
  // One token, the drop-downs once, and each organization once.
  expect([only(sent, "/oauth/tokens").length, only(sent, "/api/v2/ticket_fields").length]).toEqual([1, 3]);
  expect(only(sent, "/api/v2/organizations/show_many").map(({ url }) => url.searchParams.get("ids"))).toEqual(["5,6", "9"]);
});

test("without the right for drop-downs, or without one for the topic, Zendesk's own type is there", async () => {
  const data = world({ tickets: [ticket(1, SAID, { type: "question", topic: "billing" }), ticket(2, SAID, { type: SAID, topic: "billing" })], fields: [dropDown("Color")] });
  const topics = async (options: Options = {}) => { onZendesk(data, options); return (await readAll()).records.map(({ topic }) => topic); };
  expect(await topics()).toEqual(["Question", null]);
  data.fields = [dropDown("Topic")];
  expect(await topics()).toEqual(["Billing", "Billing"]);
  expect(await topics({ scopes: "tickets:read organizations:read", instead: ({ path }) => (path === "/api/v2/ticket_fields" ? json({ error: "Forbidden" }, 403) : null) })).toEqual(["Question", null]);
});

test("one that can't be read is named by its number and never by its words, and the others come in", async () => {
  onZendesk(world({ tickets: [ticket(1, SAID, { created_at: SAID }), ticket(2, SAID, { status: SAID }), ticket(3, SAID, { id: SAID }), ticket(4, SAID)] }), { size: 9 });
  const { records, skipped } = await readAll();
  expect(records.map(({ externalId }) => externalId)).toEqual(["4"]);
  expect(skipped).toEqual([{ ref: "1", why: "Its opened date is missing or can't be read." }, { ref: "2", why: "Its status is missing or can't be read." }, { ref: "row 3", why: "It isn't in a form we can read." }]);
});

test("an answer in another form stops the sync, and so does a place that never moves on", async () => {
  const instead = (body: object): Options => ({ instead: ({ path }) => (path === "/api/v2/tickets" ? json(body) : null) });
  onZendesk(world(), instead({ results: [SAID] }));
  expect(await code(readAll)).toBe("tool_bad_answer");
  onZendesk(world(), instead({ tickets: [], meta: { has_more: true, after_cursor: "same" } }));
  expect(await code(readAll)).toBe("tool_bad_answer");
});

test("a sync finds the company, takes out what is gone, and keeps no word of it anywhere", async () => {
  await addWorkspace();
  await db.insert(sources).values({ id: "crm", kind: "hubspot", route: "direct", label: "CRM", status: "connected", allowedActions: [] });
  await db.insert(companies).values({ id: "c1", sourceId: "crm", externalId: "1", name: "Harbor Lane", domain: "harborlane.example" });
  await addSource("desk", { kind: "zendesk", label: "Zendesk" }, settings);
  const data = world({ organizations: [HARBOR], tickets: [ticket(1, SAID, { organization_id: 5 }), ticket(2, SAID), ticket(3, SAID)] });
  const run = (now: string) => sync({ open: openConnector, reads: [] }, { id: "desk", now: new Date(now) });
  const rows = async () => (await env.DB.prepare("SELECT external_id AS id, company_id AS company FROM tickets ORDER BY external_id").all()).results;
  onZendesk(data);
  const { runId } = await run("2027-03-01T08:00:00Z");
  expect(await runOf(runId)).toMatchObject({ status: "ok", rowsIn: 3 });
  expect(await rows()).toEqual([{ id: "1", company: "c1" }, { id: "2", company: null }, { id: "3", company: null }]);
  onZendesk({ ...data, tickets: data.tickets.slice(0, 2) });
  await run("2027-03-02T08:00:00Z");
  expect((await rows()).map(({ id }) => id)).toEqual(["1", "2"]);
  for (const table of ["tickets", "sync_runs", "sync_cursors", "sources", "app_errors", "audit_events"]) expect(JSON.stringify((await env.DB.prepare(`SELECT * FROM ${table}`).all()).results), table).not.toMatch(LEAK);
});
