import { afterEach, describe, expect, test, vi } from "vitest";
import { auditInsert } from "../../core/audit.ts";
import { platformView as viewShape } from "../../core/contract.ts";
import { AppError } from "../../core/errors.ts";
import { auditEvents, sources } from "../../db/schema.ts";
import { isLate } from "../../ops/alerts.ts";
import { disconnectPlatform, openConnector, platformView, savePlatformKey } from "../index.ts";
import { answerWith, context, db, json, missing, onPlatform, PLATFORM_KEY, PLATFORM_URL, source, TENANT, timeOut, type Sent } from "../test-helpers.ts";
import type { ToolKind } from "../types.ts";
import { checkAllowed, type PluginId } from "./allowed.ts";
import { callTool } from "./call.ts";
import { readKey } from "./key.ts";

afterEach(() => void vi.restoreAllMocks());

const refusal = (code: string, status: number, headers = {}) => json({ error: { type: "x", code, message: "x", retryable: false } }, status, headers);
const line = (plugin: PluginId) => ({ key: PLATFORM_KEY, url: PLATFORM_URL, plugin, tenant: TENANT });
const failure = (action: Promise<unknown>) => action.then(() => null, (error: unknown) => error);

// Everything the platform offers in these four tools that changes something.
const WRITES: Record<PluginId, string> = {
  hubspot: "contacts.create contacts.update contacts.delete companies.create companies.update companies.delete deals.create deals.update deals.delete tickets.create tickets.update tickets.delete engagements.create engagements.delete contactLists.addContact contactLists.removeContact",
  googleanalytics: "accounts.provisionAccountTicket properties.update properties.createRollup customDimensions.create customDimensions.archive customMetrics.create audienceLists.create audienceExports.create recurringAudienceLists.create dataStreams.listMeasurementProtocolSecrets expandedDataSets.create reportTasks.create measurementProtocol.sendEvents",
  googlesearchconsole: "sites.add sites.delete sitemaps.submit sitemaps.delete",
  slack: `admin.conversationsSetTeams bookmarks.add bookmarks.edit bookmarks.remove calls.add calls.end calls.participantsAdd calls.participantsRemove calls.update canvases.accessDelete canvases.accessSet canvases.create canvases.delete canvases.edit
    channels.acceptSharedInvite channels.approveSharedInvite channels.archive channels.close channels.create channels.createCanvas channels.declineSharedInvite channels.externalInvitePermissionsSet channels.invite channels.inviteShared channels.join channels.kick channels.leave channels.markRead channels.open channels.rename channels.requestSharedInviteApprove channels.requestSharedInviteDeny channels.setPurpose channels.setTopic channels.unarchive
    dnd.endDnd dnd.endSnooze dnd.setSnooze files.commentsDelete files.delete files.remoteAdd files.remoteRemove files.remoteShare files.remoteUpdate files.revokePublicURL files.sharedPublicURL files.upload lists.accessDelete lists.accessSet lists.create lists.itemsCreate lists.itemsDelete lists.itemsDeleteMultiple lists.itemsUpdate lists.update
    messages.post messages.delete messages.deleteScheduled messages.postEphemeral messages.postMeMessage messages.schedule messages.update pins.add pins.remove reactions.add reactions.remove reminders.add stars.add stars.remove team.externalTeamsDisconnect userGroups.create userGroups.disable userGroups.enable userGroups.setUsers userGroups.update users.deletePhoto users.setPresence users.updateProfile
    workflows.featuredAdd workflows.featuredRemove workflows.featuredSet workflows.triggersPermissionsAdd workflows.triggersPermissionsRemove workflows.triggersPermissionsSet`,
};

describe("what may leave", () => {
  test.each(Object.entries(WRITES) as [PluginId, string][])("every write in %s is refused, and nothing is sent", async (plugin, list) => {
    const sent = answerWith(() => json({ data: {} }));
    for (const operation of list.split(/\s+/)) {
      expect(await failure(callTool(line(plugin), operation, { channel: "C0123" })), operation).toMatchObject({ code: "tool_action_refused" });
      // A note may only be a message to the picked channel, so no other write gets through that way.
      if (operation !== "messages.post") expect(() => checkAllowed(plugin, operation, { channel: "C0123" }, { noteTo: "C0123" }), operation).toThrow(AppError);
    }
    expect(sent).toEqual([]);
  });

  test("a note goes only to the channel it was meant for", () => {
    expect(() => checkAllowed("slack", "messages.post", { channel: "C0123" }, { noteTo: "C0123" })).not.toThrow();
    expect(() => checkAllowed("slack", "messages.post", { channel: "C0999" }, { noteTo: "C0123" })).toThrow(AppError);
    expect(() => checkAllowed("hubspot", "messages.post", { channel: "C0123" }, { noteTo: "C0123" })).toThrow(AppError);
  });

  test("a read asks the platform to refuse writes too", async () => {
    const sent = answerWith(() => json({ data: { fine: true } }));
    expect(await callTool(line("hubspot"), "contacts.getMany", { limit: 1 })).toEqual({ fine: true });
    expect(sent[0]).toMatchObject({ method: "POST", body: { args: { limit: 1 } }, path: `/envtest/api/corsair/${TENANT}/hubspot/call/contacts.getMany` });
    expect([sent[0]!.headers.get("x-corsair-mode"), sent[0]!.headers.get("authorization")]).toEqual(["readonly", `Bearer ${PLATFORM_KEY}`]);
  });
});

describe("a refused call", () => {
  const provider = (providerStatus: number, body: unknown = {}) => () => json({ error: "provider_error", message: "x", providerStatus, body }, 502);
  test.each<[string, () => Response, string, string]>([
    ["an ended sign-in", () => json({ error: "not_connected", message: "x" }, 401), "AppError", "tool_signed_out"],
    ["a tool that isn't set up", () => json({ error: "unknown_plugin", message: "x" }, 404), "AppError", "tool_not_set_up"],
    ["an unreadable answer", () => new Response("<html>"), "AppError", "tool_bad_answer"],
    ["the tool's own 401", provider(401), "AppError", "tool_signed_out"],
    ["the tool's own 403", provider(403), "AppError", "tool_no_permission"],
    ["the tool's own 404", provider(404), "AppError", "tool_choice_gone"],
    ["the tool's own 400", provider(400), "AppError", "tool_refused"],
    ["the tool's own 429", provider(429), "TryAgain", "tool_slow_down"],
    ["the tool's own 503", provider(503), "TryAgain", "tool_unavailable"],
    ["a day's limit", provider(429, { error: { message: "Exhausted property tokens per day." } }), "AppError", "tool_daily_limit"],
    ["a quota that calls itself 403", provider(403, { error: { errors: [{ reason: "quotaExceeded" }] } }), "TryAgain", "tool_slow_down"],
    ["a network that is down", () => { throw new TypeError("network"); }, "TryAgain", "tool_unavailable"],
  ])("%s", async (_name, answer, name, code) => {
    answerWith(answer);
    expect(await failure(callTool(line("googleanalytics"), "reports.run", {}))).toMatchObject({ name, code });
  });

  test("when the platform hides the reason, an ended sign-in is told apart from a short failure", async () => {
    const hidden = () => json({ error: "internal_error", message: "Internal error" }, 500);
    await onPlatform(hidden, "expired");
    expect(await failure(callTool(line("hubspot"), "contacts.getMany", {}))).toMatchObject({ name: "AppError", code: "tool_signed_out" });
    vi.restoreAllMocks();
    await onPlatform(hidden, "connected");
    expect(await failure(callTool(line("hubspot"), "contacts.getMany", {}))).toMatchObject({ name: "TryAgain", code: "tool_unavailable" });
  });
});

describe("the platform's key", () => {
  test("is used once, then saved encrypted, with the activity line in the same step", async () => {
    answerWith((sent) => (sent.path.endsWith("/project") ? json({ object: "project" }) : missing()));
    expect(viewShape.parse(await platformView(context))).toMatchObject({ saved: false });
    const audit = auditInsert(db, { actorId: null, action: "platform.save", result: "ok" });
    await savePlatformKey(context, `  ${PLATFORM_KEY}\n`, [audit]);
    await savePlatformKey(context, PLATFORM_KEY);
    const rows = await db.select().from(sources);
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain("made-up-secret");
    expect(await readKey(context)).toEqual({ key: PLATFORM_KEY, url: null });
    expect(await db.select().from(auditEvents)).toHaveLength(1);
    expect(await platformView(context)).toMatchObject({ saved: true });
    expect(isLate(rows[0]!, new Date(Date.now() + 1000 * 60 * 60_000))).toBe(false);
  });

  test("a wrong one is never saved", async () => {
    answerWith(() => refusal("unauthorized", 401));
    for (const [key, code] of [["pat-na1-something", "platform_key_form"], ["ck_cloud_nodot", "platform_key_form"], [PLATFORM_KEY, "platform_key_wrong"]] as const) {
      expect(await failure(savePlatformKey(context, key))).toMatchObject({ code });
    }
    answerWith(missing);
    expect(await failure(savePlatformKey(context, PLATFORM_KEY))).toMatchObject({ code: "platform_key_wrong" });
    expect(await db.select().from(sources)).toEqual([]);
  });

  test("a new key for the same project keeps existing connections working", async () => {
    await onPlatform(() => json({ data: {} }));
    expect((await readKey(context))?.url).toBe(PLATFORM_URL);
  });

  test("never goes to an address outside the platform", async () => {
    for (const url of ["https://corsair.cloud.example/x", "http://api.corsair.cloud/x", "https://evilcorsair.cloud/x"]) {
      answerWith(() => json({ writable: true, url }));
      expect(await failure(savePlatformKey(context, PLATFORM_KEY)), url).toMatchObject({ code: "tool_bad_answer" });
    }
  });

  test("removing it ends every sign-in first, and a dead key can still be removed", async () => {
    const sent = await onPlatform(() => json({ data: {} }));
    await db.insert(sources).values([await source("hubspot", "platform", { tenant: TENANT }), await source("slack", "platform", { tenant: "other" }), await source("search_console", "platform", {}), await source("google_analytics", "csv", {})]);
    await disconnectPlatform(context);
    expect(sent.map((request) => `${request.method} ${request.path}`).sort()).toEqual([`DELETE /v1/projects/testproject/connections/groundroot:hubspot:${TENANT}`, "DELETE /v1/projects/testproject/connections/groundroot:slack:other"]);
    expect(await platformView(context)).toMatchObject({ saved: false });
    await disconnectPlatform(context);

    await onPlatform(() => json({ data: {} }));
    answerWith(timeOut);
    expect(await failure(disconnectPlatform(context))).toMatchObject({ code: "tool_timeout" });
    expect(await platformView(context)).toMatchObject({ saved: true });
    answerWith(() => refusal("unauthorized", 401));
    await disconnectPlatform(context);
    expect(await platformView(context)).toMatchObject({ saved: false });
  });
});

describe("connecting a tool", () => {
  /** The platform before anything is set up on it. */
  const fresh = (writable = false, synced = true) => (sent: Sent): Response => {
    const path = `${sent.method} ${sent.path.replace("/v1/projects/testproject", "")}`;
    if (path === "GET /project") return json({ object: "project" });
    if (path === "POST /instances") return json({ instance_key: "groundroot", writable, url: null }, 201);
    if (path.endsWith("/apply")) return json({ object: "instance_apply", url: PLATFORM_URL, first_apply: true }, 201);
    if (path.startsWith("PUT /access/")) return json({ object: "access", synced }, 201);
    if (path === "POST /connect/sessions") return json({ url: "https://auth.corsair.dev/connect/made-up", expires_at: "2026-12-30T10:00:00Z" }, 201);
    return path.startsWith("PUT /integrations/") || path.startsWith("PATCH ") ? json({ ok: true }) : missing();
  };
  const connect = async (kind: ToolKind) => (await openConnector({ ...context, returnTo: "https://groundroot.example/m/connections" }, await source(kind, "platform", { tenant: TENANT }))).connect();
  const steps = (sent: Sent[]) => sent.map((request) => `${request.method} ${request.path.replace("/v1/projects/testproject", "")}`);

  test("sets it up read-only and gives the sign-in page", async () => {
    const sent = answerWith(fresh());
    await savePlatformKey(context, PLATFORM_KEY);
    sent.length = 0;
    expect(await connect("hubspot")).toEqual({ next: "sign_in", url: "https://auth.corsair.dev/connect/made-up" });
    expect(steps(sent)).toEqual(["POST /instances", "PUT /integrations/groundroot:hubspot", "POST /instances/groundroot/apply", `PUT /access/groundroot:${TENANT}`, "POST /connect/sessions"]);
    expect(sent[3]!.body).toEqual({ permission: "readonly" });
    expect(sent[4]!.body).toEqual({ instance: "groundroot", tenant: TENANT, integrations: ["hubspot"], delivery_url: "https://groundroot.example/m/connections" });
    expect((await readKey(context))?.url).toBe(PLATFORM_URL);
  });

  test("only Slack may write, and a late platform is told again", async () => {
    const sent = answerWith(fresh(false, false));
    await savePlatformKey(context, PLATFORM_KEY);
    sent.length = 0;
    await connect("slack");
    expect(steps(sent).slice(2)).toEqual(["POST /instances/groundroot/apply", "PATCH /instances/groundroot", `PUT /access/groundroot:${TENANT}`, "POST /instances/groundroot/apply", "POST /connect/sessions"]);
    expect([sent[3]!.body, sent[4]!.body]).toEqual([{ writable: true }, { permission: "readwrite" }]);
  });

  test("says so when the plan is full or no key is saved", async () => {
    expect(await failure(connect("hubspot"))).toMatchObject({ code: "platform_key_missing" });
    const normal = fresh();
    answerWith((sent) => (sent.path.includes("/integrations/") ? refusal("invalid_request", 400) : normal(sent)));
    await savePlatformKey(context, PLATFORM_KEY);
    expect(await failure(connect("hubspot"))).toMatchObject({ code: "platform_refused" });
  });

  test("status follows the platform, and disconnect works without a key", async () => {
    const connector = await openConnector(context, await source("search_console", "platform", { tenant: TENANT }));
    expect(await connector.status()).toEqual({ state: "broken", code: "platform_key_missing" });
    await connector.disconnect();
    for (const [state, expected] of [["connected", { state: "connected" }], ["expired", { state: "broken", code: "tool_signed_out" }], ["none", { state: "waiting" }]] as const) {
      await onPlatform(() => json({ data: {} }), state);
      expect(await connector.status()).toEqual(expected);
    }
    expect(await (await openConnector(context, await source("hubspot", "platform", {}))).status()).toEqual({ state: "waiting" });
    answerWith(timeOut);
    expect(await failure(connector.status())).toMatchObject({ name: "TryAgain" });
  });
});
