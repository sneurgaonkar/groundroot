import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { json, timeOut } from "../test-helpers.ts";
import type { TicketRecord } from "../types.ts";
import { intercomConnector } from "./index.ts";
import { readIntercomKey, tidyIntercomKey } from "./key.ts";
import { env } from "cloudflare:workers";
import { companies, sources } from "../../db/schema.ts";
import { db } from "../../ops/test-helpers.ts";
import { addSource, count, runOf, sync } from "../../sync/test-kit.ts";
import { addWorkspace } from "../test-helpers.ts";
import { openConnector } from "../index.ts";
import { at, conversation, onIntercom, settings, ticket, type World } from "./test-fake.ts";

// A sentence with a name in it, in every field of the fake that holds words.
const SAID = "Odalys Vantrell says the zebrafinch is broken, mail odalys@leakprobe.example";
const TOKEN = "made-up-access-token-000";
beforeEach(() => void vi.useFakeTimers({ now: new Date("2027-03-01T08:00:00Z"), toFake: ["Date"] }));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const code = (work: () => unknown) => Promise.resolve().then(work).then(() => null, (error: { code: string }) => error.code);
const world = (more: Partial<World> = {}): World => ({ conversations: [], tickets: [], companies: {}, said: SAID, ...more });
const HARBOR = { name: "Harbor Lane", website: "https://www.harborlane.example/about" };

async function readAll() {
  const { read } = intercomConnector(settings), records: TicketRecord[] = [], skipped: unknown[] = [];
  let position: string | null = null;
  do {
    const page: Awaited<ReturnType<typeof read<"tickets.page">>> = await read("tickets.page", { position });
    records.push(...page.records);
    skipped.push(...page.skipped);
    position = page.next;
  } while (position);
  return { records, skipped };
}

test("the token goes only where its workspace is", () => {
  const regionOf = (address: string) => readIntercomKey(tidyIntercomKey(` ${TOKEN}\n`, address)).region;
  expect(["https://app.intercom.com", "https://app.eu.intercom.com/a/inbox/x", " https://app.au.intercom.com/a "].map(regionOf)).toEqual(["us", "eu", "au"]);
  for (const other of ["", "app.intercom.com", "http://app.intercom.com", "https://app.intercom.com.evil.example", "https://me@app.intercom.com", "https://app.intercom.com:8443", "https://app.us.intercom.com", "https://evil.example/app.intercom.com"]) expect(() => tidyIntercomKey(TOKEN, other), other).toThrow("intercom_address");
  for (const other of ["", "short", "two words in one token", "https://api.intercom.io/a-token-000"]) expect(() => tidyIntercomKey(other, "https://app.intercom.com"), other).toThrow("intercom_key_form");
  for (const other of [undefined, "", "{}", TOKEN]) expect(() => readIntercomKey(other)).toThrow("tool_signed_out");
});

test("connecting tries each right once, and a refusal says what to do", async () => {
  const sent = onIntercom(world()), { connect, status } = intercomConnector(settings);
  await connect();
  expect(sent.map(({ method, path }) => `${method} ${path}`)).toEqual(["POST /conversations/search", "POST /tickets/search", "GET /companies"]);
  expect(sent.every(({ url, headers }) => url.host === "api.intercom.io" && headers.get("authorization") === `Bearer ${TOKEN}` && headers.get("intercom-version") === "2.19")).toBe(true);
  for (const [status_, expected] of [[401, "intercom_key_wrong"], [403, "intercom_rights"], [400, "tool_refused"], [429, "tool_slow_down"], [500, "tool_unavailable"]] as const) {
    onIntercom(world(), { instead: ({ path }) => (path === "/tickets/search" ? json({ errors: [{ message: SAID }] }, status_) : null) });
    expect(await code(connect)).toBe(expected);
  }
  expect(await code(() => { onIntercom(world(), { instead: timeOut }); return connect(); })).toBe("tool_timeout");
  onIntercom(world(), { instead: () => json({}, 401) });
  expect(await status()).toEqual({ state: "broken", code: "intercom_key_wrong" });
});

test("conversations and tickets of a year come in, each once, with nothing that anyone wrote", async () => {
  const said = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
  const closed = { open: false, state: "closed", waiting_since: null };
  const sent = onIntercom(world({
    companies: { a1: HARBOR },
    conversations: [
      conversation("1", SAID, { company: HARBOR, priority: "urgent", topics: { topics: [{ name: SAID }, { name: "Shift swaps" }] } }),
      // The last word was yours, and a tag counts only if we know it.
      conversation("2", SAID, { priority: "high", waiting_since: null, tags: { tags: [{ name: "Odalys" }, { name: "Billing" }] } }),
      conversation("3", SAID, { state: "snoozed", tags: { tags: [{ name: "Odalys" }] } }),
      conversation("4", SAID, { ...closed, statistics: { last_close_at: at("2027-02-04") } }),
      conversation("5", SAID, { ...closed, updated_at: at("2026-02-01") }),
      // A message to many, and one that is among the tickets too.
      conversation("6", SAID, { source: { delivered_as: "admin_initiated", body: SAID } }),
      conversation("7", SAID, { ticket: { id: "8", title: SAID } }),
    ],
    tickets: [
      ticket("8", SAID, { company_id: "a1" }), ticket("9", SAID, { company_id: "a1", ticket_state: { category: "waiting_on_customer" }, ticket_type: { name: SAID } }),
      ticket("10", SAID, { company_id: "gone", open: false, ticket_state: { category: "resolved" } }), ticket("11", SAID, { category: "Back-office" }),
    ],
  }));
  const { records, skipped } = await readAll();
  expect(skipped).toEqual([]);
  const none = { domain: null, companyName: null }, harbor = { domain: "harborlane.example", companyName: "Harbor Lane" }, one = { openedAt: "2027-02-01T15:00:00.000Z", closedAt: null, state: "open", isUrgent: false, topic: null, ...none }, two = { ...one, openedAt: "2027-02-03T15:00:00.000Z", topic: "Billing" };
  expect(records).toEqual([
    { ...one, externalId: "1", isUrgent: true, topic: "Shift swaps", ...harbor }, { ...one, externalId: "2", state: "waiting", topic: "Billing" }, { ...one, externalId: "3", state: "waiting" },
    { ...one, externalId: "4", state: "closed", closedAt: "2027-02-04T15:00:00.000Z" },
    { ...two, externalId: "8", ...harbor }, { ...two, externalId: "9", state: "waiting", topic: null, ...harbor }, { ...two, externalId: "10", state: "closed" },
  ]);
  expect(JSON.stringify(records)).not.toMatch(/odalys|vantrell|zebrafinch|leakprobe/i);
  for (const spy of said) expect(spy).not.toHaveBeenCalled();
  // A company is asked for once.
  expect(sent.filter(({ path }) => path.startsWith("/companies/")).map(({ path }) => path)).toEqual(["/companies/a1", "/companies/gone"]);
});

test("one that can't be read is named by its place and never by its words, and the others come in", async () => {
  onIntercom(world({ conversations: [conversation("1", SAID, { created_at: SAID }), conversation("it is broken", SAID), conversation("3", SAID)] }));
  const { records, skipped } = await readAll();
  expect(records.map(({ externalId }) => externalId)).toEqual(["3"]);
  expect(skipped).toHaveLength(2);
  expect(JSON.stringify(skipped)).not.toMatch(/odalys|zebrafinch|broken/i);
});

test("an answer in another form stops the sync, and so does a place that never moves on", async () => {
  onIntercom(world(), { instead: () => json({ data: [SAID] }) });
  expect(await code(readAll)).toBe("tool_bad_answer");
  onIntercom(world(), { instead: () => json({ conversations: [], pages: { next: { starting_after: "same" } } }) });
  expect(await code(readAll)).toBe("tool_bad_answer");
});

test("a sync finds the company, takes out what is gone, and keeps no word of it anywhere", async () => {
  await addWorkspace();
  await db.insert(sources).values({ id: "crm", kind: "hubspot", route: "direct", label: "CRM", status: "connected", allowedActions: [] });
  await db.insert(companies).values({ id: "c1", sourceId: "crm", externalId: "1", name: "Harbor Lane", domain: "harborlane.example" });
  await addSource("desk", { kind: "intercom", label: "Intercom" }, settings);
  const data = world({ conversations: [conversation("1", SAID, { company: HARBOR }), conversation("2", SAID)], tickets: [ticket("3", SAID)] });
  const run = (now: string) => sync({ open: openConnector, reads: [] }, { id: "desk", now: new Date(now) });
  onIntercom(data);
  const { runId } = await run("2027-03-01T08:00:00Z");
  expect(await runOf(runId)).toMatchObject({ status: "ok", rowsIn: 3 });
  const rows = async () => (await env.DB.prepare("SELECT external_id AS id, company_id AS company FROM tickets ORDER BY external_id").all()).results;
  expect(await rows()).toEqual([{ id: "1", company: "c1" }, { id: "2", company: null }, { id: "3", company: null }]);
  onIntercom({ ...data, conversations: data.conversations.slice(0, 1) });
  await run("2027-03-02T08:00:00Z");
  expect((await rows()).map(({ id }) => id)).toEqual(["1", "3"]);
  for (const table of ["tickets", "sync_runs", "sync_cursors", "sources", "app_errors", "audit_events"]) expect(JSON.stringify((await env.DB.prepare(`SELECT * FROM ${table}`).all()).results), table).not.toMatch(/odalys|vantrell|zebrafinch|leakprobe/i);
  expect(await count("tickets")).toBe(2);
});
