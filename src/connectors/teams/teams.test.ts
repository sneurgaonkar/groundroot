import { eq } from "drizzle-orm";
import { afterEach, describe, expect, test, vi } from "vitest";
import { forgetOldTries } from "../../core/limits.ts";
import { attempts, sources } from "../../db/schema.ts";
import { connectedChat, openConnector, postNote, tidyKey, wasTaken } from "../index.ts";
import { answerWith, context, db, json, SLACK_ADDRESS, source, TEAMS_ADDRESS, timeOut } from "../test-helpers.ts";
import { cardOf } from "./index.ts";

afterEach(() => void vi.restoreAllMocks());
const taken = () => new Response(null, { status: 202 });
const refuses = (status: number, code: string) => () => json({ error: { code, message: "Something about harborlane." } }, status);
const connect = async (...kinds: ("slack" | "teams")[]) => { for (const kind of kinds) await db.insert(sources).values({ ...(await source(kind, "direct", { key: kind === "slack" ? SLACK_ADDRESS : TEAMS_ADDRESS }, kind)) }); };
const statusOf = async (id: string) => (await db.select().from(sources).where(eq(sources.id, id)))[0]!.status;
const linesOf = (body: any): string[] => body.attachments[0].content.body.map((block: any) => block.inlines.map((run: any) => run.text).join(""));

test("a note goes to the saved address as plain text, and without a key in a header", async () => {
  const sent = answerWith(taken);
  await connect("teams");
  expect(await postNote(context, "Sync failed **now** <at>Maya</at> [look](https://x.example)\n\nProblems\n• One. https://hub.example/health")).toBe(true);
  expect(sent).toHaveLength(1);
  expect([sent[0]!.method, sent[0]!.url.href, sent[0]!.headers.get("authorization"), sent[0]!.init.redirect]).toEqual(["POST", new URL(TEAMS_ADDRESS).href, null, "manual"]);
  expect(linesOf(sent[0]!.body)).toEqual(["Sync failed **now** <at>Maya</at> [look](https://x.example)", "Problems", "• One. https://hub.example/health"]);
  const { body } = (sent[0]!.body as any).attachments[0].content;
  // A TextRun shows all of that as it is. Only an address at the end of a line is a link.
  expect(body.map((block: any) => [block.type, block.spacing, block.inlines.map((run: any) => run.selectAction?.url ?? null)])).toEqual([["RichTextBlock", "Medium", [null]], ["RichTextBlock", "Medium", [null]], ["RichTextBlock", "None", [null, "https://hub.example/health"]]]);
});

test("a long note stays below what Teams takes in one message", () => {
  for (const text of ["é".repeat(9_000), "x\n".repeat(5_000), "漢字 https://hub.example/health\n".repeat(900)]) expect(new TextEncoder().encode(JSON.stringify(cardOf(text))).byteLength).toBeLessThan(28_000);
});

test("connecting posts one first note, because Teams has no other way to check an address", async () => {
  const sent = answerWith(taken);
  const connector = await openConnector(context, await source("teams", "direct", { key: TEAMS_ADDRESS }));
  await connector.connect();
  expect(sent.map((one) => linesOf(one.body)[0])).toEqual([expect.stringContaining("Groundroot is connected.")]);
  expect(await connector.status()).toEqual({ state: "connected" });
  await connector.disconnect();
  expect(sent).toHaveLength(1);
  await expect(connector.read("choices", {})).rejects.toMatchObject({ code: "tool_action_refused" });
});

test("only the address of a Teams workflow is accepted, and a wrong one is never quoted", () => {
  expect(tidyKey("teams", `  ${TEAMS_ADDRESS}\n`)).toBe(TEAMS_ADDRESS);
  for (const right of [TEAMS_ADDRESS.replace(":443", ""), TEAMS_ADDRESS.replace("/cu/07", ""), TEAMS_ADDRESS.replace("default", "")]) expect(tidyKey("teams", right)).toBe(right);
  const host = "environment.api.powerplatform.com";
  const wrong = [
    "", "hello", "javascript:alert(1)", TEAMS_ADDRESS.replace("https", "http"), TEAMS_ADDRESS.replace(host, `${host}.evil.example`), TEAMS_ADDRESS.replace(host, `${host}@evil.example`), TEAMS_ADDRESS.replace(host, `${host}.`), TEAMS_ADDRESS.replace(host, "environment.api.evilpowerplatform.com"), TEAMS_ADDRESS.replace(host, "environment.api.powerplatform%2ecom"),
    TEAMS_ADDRESS.replace(host, "environment.api.powerplatform.com%2eevil.example"), TEAMS_ADDRESS.replace(host, "environment.api.powerplatform。com"), TEAMS_ADDRESS.replace("https://", "https://evil:pass@"), TEAMS_ADDRESS.replace(":443", ":444"), TEAMS_ADDRESS.replace(":443", ":4430"), `https://evil.example/${TEAMS_ADDRESS}`, TEAMS_ADDRESS.replace("?", "/?"),
    TEAMS_ADDRESS.replace("/workflows/", "/workflows/%2e%2e/"), TEAMS_ADDRESS.replace("/workflows/", "/workflows/../"), TEAMS_ADDRESS.replace("/triggers", "\\triggers"), `${TEAMS_ADDRESS}#evil`, `${TEAMS_ADDRESS}&next=evil`, `${TEAMS_ADDRESS}?next=evil`, `${TEAMS_ADDRESS}\nhttps://evil.example`, TEAMS_ADDRESS.replace(/&sig=.*/, ""), TEAMS_ADDRESS.replace("sig=", "sig=%0a"),
    "https://127.0.0.1/powerautomate", SLACK_ADDRESS,
  ];
  const codeOf = (address: string) => { try { tidyKey("teams", address); return null; } catch (error) { if (address.includes("evil")) expect(JSON.stringify(error)).not.toContain("evil"); return (error as { code: string }).code; } };
  for (const address of wrong) expect(codeOf(address), address).toBe("teams_address_form");
  // People still have these. They get told that Microsoft switched them off.
  for (const old of ["https://harborlane.webhook.office.com/webhookb2/1/IncomingWebhook/2/3", "https://outlook.office.com/webhook/1/IncomingWebhook/2/3", "https://prod-01.westus.logic.azure.com:443/workflows/1/triggers/manual/paths/invoke?sig=x"]) expect(codeOf(old), old).toBe("teams_address_old");
});

test("a redirect isn't followed, and the address is in no error", async () => {
  const sent = answerWith(() => new Response(null, { status: 307, headers: { location: "https://evil.example" } }));
  await connect("teams");
  const error = await postNote(context, "Hello").catch((thrown: unknown) => thrown);
  expect(error).toMatchObject({ code: "tool_refused" });
  expect(JSON.stringify(error) + String(error)).not.toMatch(/powerplatform|sig=|evil/);
  expect(sent).toHaveLength(1);
});

test.each<[string, () => Response, string, string]>([
  ["a workflow that was deleted", refuses(404, "WorkflowNotFound"), "teams_address_gone", "needs_attention"],
  ["a signature that no longer counts", refuses(401, "AuthorizationFailed"), "teams_address_gone", "needs_attention"],
  ["a workflow only for people who are signed in", refuses(401, "DirectApiAuthorizationRequired"), "teams_needs_anyone", "needs_attention"],
  ["a workflow that is turned off", refuses(400, "WorkflowTriggerIsNotEnabled"), "teams_workflow_off", "needs_attention"],
  ["a note it can't use", refuses(400, "TriggerInputSchemaMismatch"), "tool_refused", "connected"],
  ["an answer that isn't a clear yes", () => new Response("<html>", { status: 302 }), "tool_refused", "connected"],
  ["too many notes", () => new Response("", { status: 429, headers: { "retry-after": "30" } }), "tool_slow_down", "connected"],
  ["a bad moment", refuses(502, "NoResponse"), "tool_unavailable", "connected"],
])("%s has its own code, and the page learns when notes have stopped", async (_name, answer, code, after) => {
  answerWith(answer);
  await connect("teams");
  await expect(postNote(context, "Hello")).rejects.toMatchObject({ code });
  expect(await statusOf("teams")).toBe(after);
});

describe("with both connected", () => {
  let slack: () => Response | Promise<Response>, teams: typeof slack;
  const begin = async () => {
    slack = () => new Response("ok"); teams = taken;
    await connect("slack", "teams");
    const sent = answerWith((one) => (one.url.host === "hooks.slack.com" ? slack() : teams()) as Response);
    return () => sent.splice(0).map(({ url }) => (url.host === "hooks.slack.com" ? "slack" : "teams")).sort();
  };

  test("each gets a note once, and a test note goes only to the one that was asked", async () => {
    const posted = await begin();
    expect(await connectedChat(db)).toEqual(["slack", "teams"]);
    expect(await postNote(context, "Hello", { note: "alert:1:open" })).toBe(true);
    expect(posted()).toEqual(["slack", "teams"]);
    // The same note again, such as when writing it down failed. And another one.
    expect(await postNote(context, "Hello", { note: "alert:1:open" })).toBe(true);
    expect(posted()).toEqual([]);
    expect(await postNote(context, "Over", { note: "alert:1:over" })).toBe(true);
    expect(posted()).toEqual(["slack", "teams"]);
    for (const only of ["slack", "teams"]) { expect(await postNote(context, "Test", { only })).toBe(true); expect(posted()).toEqual([only]); }
  });

  test.each(["slack", "teams"] as const)("if %s doesn't take it, the other still does, and trying again reaches only the one that is missing", async (broken) => {
    const posted = await begin();
    const fails = () => new Response("", { status: 503 });
    if (broken === "slack") slack = fails; else teams = fails;
    await expect(postNote(context, "Hello", { note: "n" })).rejects.toMatchObject({ code: "tool_unavailable" });
    expect(posted()).toEqual(["slack", "teams"]);
    expect(await wasTaken(db, "n")).toBe(true);
    await expect(postNote(context, "Hello", { note: "n" })).rejects.toMatchObject({ code: "tool_unavailable" });
    expect(posted()).toEqual([broken]);
    slack = () => new Response("ok"); teams = taken;
    expect(await postNote(context, "Hello", { note: "n" })).toBe(true);
    expect(posted()).toEqual([broken]);
    expect(await postNote(context, "Hello", { note: "n" })).toBe(true);
    expect(posted()).toEqual([]);
  });

  test("one that gave no answer in time isn't asked again because the other one failed", async () => {
    const posted = await begin();
    teams = timeOut;
    await expect(postNote(context, "Hello", { note: "n" })).rejects.toMatchObject({ code: "tool_timeout" });
    expect(posted()).toEqual(["slack", "teams"]);
    // Alone, whoever sends it decides: an alert is sent once more.
    slack = () => new Response("", { status: 500 });
    await expect(postNote(context, "Hi", { note: "m" })).rejects.toMatchObject({ code: "tool_unavailable" });
    expect(posted()).toEqual(["slack", "teams"]);
    slack = () => new Response("ok");
    expect(await postNote(context, "Hi", { note: "m" })).toBe(true);
    expect(posted()).toEqual(["slack"]);
  });

  test("a tool that stops doesn't take the other one along", async () => {
    const posted = await begin();
    teams = refuses(404, "WorkflowNotFound");
    await expect(postNote(context, "Hello", { note: "n" })).rejects.toMatchObject({ code: "teams_address_gone" });
    expect([await statusOf("slack"), await statusOf("teams"), await connectedChat(db)]).toEqual(["connected", "needs_attention", ["slack"]]);
    posted();
    expect(await postNote(context, "Hello", { note: "n" })).toBe(true);
    expect(posted()).toEqual([]);
  });

  test("what was taken is known for a month, and holds no text and no address", async () => {
    await begin();
    await postNote(context, "Hello", { note: "review:1" });
    expect((await db.select().from(attempts)).map(({ key }) => key).sort()).toEqual(["note:review:1:slack", "note:review:1:teams"]);
    await db.insert(attempts).values({ key: "sign-in:1", windowStart: new Date(), times: 1 });
    await forgetOldTries(db, new Date(Date.now() + 29 * 24 * 60 * 60_000));
    expect(await db.select().from(attempts)).toHaveLength(2);
    await forgetOldTries(db, new Date(Date.now() + 31 * 24 * 60 * 60_000));
    expect(await db.select().from(attempts)).toEqual([]);
  });
});
