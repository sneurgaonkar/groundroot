import { eq } from "drizzle-orm";
import { afterEach, expect, test, vi } from "vitest";
import { sources } from "../../db/schema.ts";
import { openConnector, postNote, tidyKey } from "../index.ts";
import { answerWith, context, db, json, oldSource, SLACK_ADDRESS, source } from "../test-helpers.ts";

afterEach(() => void vi.restoreAllMocks());
const says = (text: string, status = 200) => () => new Response(text, { status, headers: { "content-type": "text/html" } });
const connected = async () => { const row = await source("slack", "direct", { key: SLACK_ADDRESS }); await db.insert(sources).values(row); return row; };
const status = async () => (await db.select().from(sources))[0]!.status;

test("a note goes to the saved address as plain text that can't ping anyone", async () => {
  const sent = answerWith(says("ok"));
  await connected();
  expect(await postNote(context, "Sync failed <!channel> & <@U123> <https://x.example|look>")).toBe(true);
  expect(sent).toHaveLength(1);
  expect([sent[0]!.method, sent[0]!.url.href, sent[0]!.headers.get("authorization"), sent[0]!.init.redirect]).toEqual(["POST", SLACK_ADDRESS, null, "manual"]);
  expect(sent[0]!.body).toEqual({ text: "Sync failed &lt;!channel&gt; &amp; &lt;@U123&gt; &lt;https://x.example|look&gt;", mrkdwn: false, link_names: false, unfurl_links: false, unfurl_media: false });
});

test("connecting posts one first note, because Slack has no other way to check an address", async () => {
  const sent = answerWith(says("ok"));
  const connector = await openConnector(context, await source("slack", "direct", { key: SLACK_ADDRESS }));
  await connector.connect();
  expect(sent.map((one) => one.body.text)).toEqual([expect.stringContaining("Groundroot is connected.")]);
  // Asking for the state must not post again.
  expect(await connector.status()).toEqual({ state: "connected" });
  await connector.disconnect();
  expect(sent).toHaveLength(1);
  expect(await (await openConnector(context, await source("slack", "direct", {}))).status()).toEqual({ state: "waiting" });
  await expect(connector.read("choices", {})).rejects.toMatchObject({ code: "tool_action_refused" });
});

test("only a webhook address of Slack is accepted, and a wrong one is never quoted", async () => {
  expect(tidyKey("slack", `  ${SLACK_ADDRESS}\n`)).toBe(SLACK_ADDRESS);
  const { pathname } = new URL(SLACK_ADDRESS);
  const wrong = [
    "", "hello", "javascript:alert(1)", SLACK_ADDRESS.replace("https", "http"), `https://hooks.slack.com.evil.example${pathname}`, `https://hooks.slack.com@evil.example${pathname}`, `https://evil.example/https://hooks.slack.com${pathname}`,
    `https://evil.example${pathname}`, `https://hooks.slack-gov.com${pathname}`, `https://hooks.slack.com:444${pathname}`, SLACK_ADDRESS.replace("services", "triggers"), `${SLACK_ADDRESS}?next=https://evil.example`, `${SLACK_ADDRESS}#x`, `${SLACK_ADDRESS}/../../../api`, `${SLACK_ADDRESS}\nhttps://evil.example`,
    SLACK_ADDRESS.replace("services/", "services/%2e%2e/"), "https://hooks.slack.com/services/", "https://slack.com/api/chat.postMessage", "https://127.0.0.1/services/T0A/B0A/xxxxxxxxxxxx",
  ];
  for (const address of wrong) {
    let error: unknown;
    try { tidyKey("slack", address); } catch (thrown) { error = thrown; }
    expect(error, address).toMatchObject({ code: "slack_address_form" });
    if (address.includes("evil")) expect(JSON.stringify(error)).not.toContain("evil");
  }
});

test("a redirect isn't followed", async () => {
  const sent = answerWith(() => new Response(null, { status: 302, headers: { location: "https://evil.example" } }));
  await connected();
  await expect(postNote(context, "Hello")).rejects.toMatchObject({ code: "tool_refused" });
  expect(sent).toHaveLength(1);
});

test("nothing is posted without an address, after a disconnect, or for a connection from an early version", async () => {
  const sent = answerWith(says("ok"));
  expect(await postNote(context, "Hello")).toBe(false);
  const { id } = await connected();
  for (const stopped of ["disconnected", "needs_attention"] as const) {
    await db.update(sources).set({ status: stopped }).where(eq(sources.id, id));
    expect(await postNote(context, "Hello")).toBe(false);
  }
  await db.delete(sources);
  await db.insert(sources).values(await oldSource("slack", { tenant: "t", choice: { id: "C1", label: "#growth" } }));
  expect(await postNote(context, "Hello")).toBe(false);
  expect(sent).toEqual([]);
});

test.each<[string, () => Response, string, string]>([
  ["an address that was removed", says("no_service", 404), "slack_address_gone", "needs_attention"],
  ["an address that was turned off", says("no_active_hooks", 404), "slack_address_gone", "needs_attention"],
  ["an address that Slack took back", says("invalid_token", 403), "slack_address_gone", "needs_attention"],
  ["an archived channel", says("channel_is_archived", 410), "slack_channel_gone", "needs_attention"],
  ["an admin's rule", says("action_prohibited", 403), "slack_not_allowed", "needs_attention"],
  ["an answer that isn't a clear yes", says("maybe"), "tool_bad_answer", "connected"],
  ["an answer in another form", () => json({ ok: true }), "tool_bad_answer", "connected"],
  ["a note it can't use", says("invalid_payload", 400), "tool_refused", "connected"],
  ["too many notes", () => new Response("", { status: 429, headers: { "retry-after": "30" } }), "tool_slow_down", "connected"],
  ["a bad moment", says("rollup_error", 500), "tool_unavailable", "connected"],
])("%s has its own code, and the page learns when notes have stopped", async (_name, answer, code, after) => {
  answerWith(answer);
  await connected();
  await expect(postNote(context, "Hello")).rejects.toMatchObject({ code });
  expect(await status()).toBe(after);
});
