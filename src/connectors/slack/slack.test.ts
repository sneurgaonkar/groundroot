import { eq } from "drizzle-orm";
import { afterEach, expect, test, vi } from "vitest";
import { sources } from "../../db/schema.ts";
import { openConnector, postNote } from "../index.ts";
import { context, db, json, onPlatform, source, TENANT } from "../test-helpers.ts";

afterEach(() => void vi.restoreAllMocks());
const choice = { id: "C0123ABC", label: "#go-to-market" };

test("lists every channel, over all pages", async () => {
  const sent = await onPlatform((_operation, args) => json({ data: args.cursor
    ? { ok: true, channels: [{ id: "G2", name: "archive" }, { id: "GA1", name: "alerts", is_private: true }].slice(1), response_metadata: { next_cursor: "" } }
    : { ok: true, channels: [{ id: "C0123ABC", name: "go-to-market" }, { id: "C0OLD", name: "old", is_archived: true }], response_metadata: { next_cursor: "two" } } }));
  const connector = await openConnector(context, await source("slack", "platform", { tenant: TENANT }));
  expect(await connector.read("choices", {})).toEqual([{ id: "GA1", label: "#alerts" }, choice]);
  expect(sent).toHaveLength(2);
});

test("a note goes to the picked channel as plain text that can't ping anyone", async () => {
  const sent = await onPlatform(() => json({ data: { ok: true, ts: "1.2" } }));
  await db.insert(sources).values(await source("slack", "platform", { tenant: TENANT, choice }));
  expect(await postNote(context, "Sync failed <!channel> & <@U123> <https://x.example|look>")).toBe(true);
  expect(sent).toHaveLength(1);
  expect(sent[0]!.path).toMatch(/\/slack\/call\/messages\.post$/);
  expect(sent[0]!.headers.get("x-corsair-mode")).toBeNull();
  expect(sent[0]!.body.args).toEqual({
    channel: "C0123ABC", text: "Sync failed &lt;!channel&gt; &amp; &lt;@U123&gt; &lt;https://x.example|look&gt;", mrkdwn: false, parse: "none", link_names: false, unfurl_links: false, unfurl_media: false,
  });
});

test("nothing is posted without a channel, after a disconnect, or to something that isn't a channel", async () => {
  const sent = await onPlatform(() => json({ data: { ok: true } }));
  expect(await postNote(context, "Hello")).toBe(false);
  const row = await source("slack", "platform", { tenant: TENANT });
  await db.insert(sources).values(row);
  expect(await postNote(context, "Hello")).toBe(false);
  await db.update(sources).set({ status: "disconnected", secretEncrypted: (await source("slack", "platform", { tenant: TENANT, choice }, row.id)).secretEncrypted }).where(eq(sources.id, row.id));
  expect(await postNote(context, "Hello")).toBe(false);
  await db.update(sources).set({ status: "connected", secretEncrypted: (await source("slack", "platform", { tenant: TENANT, choice: { id: "U0123", label: "A person" } }, row.id)).secretEncrypted }).where(eq(sources.id, row.id));
  await expect(postNote(context, "Hello")).rejects.toMatchObject({ code: "tool_choice_gone" });
  expect(sent).toEqual([]);
});

test("an answer that isn't a clear yes counts as a failure", async () => {
  await onPlatform(() => json({ data: { ok: false, error: "not_in_channel" } }));
  await db.insert(sources).values(await source("slack", "platform", { tenant: TENANT, choice }));
  await expect(postNote(context, "Hello")).rejects.toMatchObject({ code: "tool_bad_answer" });
});
