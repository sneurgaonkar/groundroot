import { expect, test } from "vitest";
import { env } from "cloudflare:workers";
import { canPickPlace, checkTeammate, postToTeammate } from "../index.ts";
import { db, json, timeOut } from "../test-helpers.ts";
import { MANIFEST_TEXT } from "./notice.ts";
import { connectApp, pretendSlack } from "./test-kit.ts";

const where = { env, db };
const code = (work: Promise<unknown>) => work.then(() => null, (error: { code: string }) => error.code);
const posts = (sent: { path: string }[]) => sent.filter(({ path }) => path === "/api/chat.postMessage").length;

test("without the app nothing can be picked, and nothing leaves", async () => {
  const { sent } = pretendSlack();
  expect(await canPickPlace(db)).toBe(false);
  expect(await code(postToTeammate(where, "owner@quillmere.example", "x"))).toBe("slack_note_off");
  expect(sent).toEqual([]);
});

test("a direct message goes to a full member, and never to a guest, a program, someone who left or someone of another company", async () => {
  const { posted, sent } = pretendSlack();
  await connectApp();
  for (const email of ["guest@tern.example", "guest-of-one@tern.example", "left@quillmere.example", "program@quillmere.example", "elsewhere@tern.example", "sister@quillmere.example", "external@tern.example", "unclear@tern.example"]) {
    expect(await code(postToTeammate(where, email, "x")), email).toBe("slack_person_outside");
    expect(await code(checkTeammate(where, email)), email).toBe("slack_person_outside");
  }
  // Nobody is guessed from a name or a similar address.
  expect(await code(postToTeammate(where, "owner@quillmere.example.org", "x"))).toBe("slack_person_unknown");
  expect(posted).toEqual([]);
  expect(sent.some(({ path }) => path === "/api/conversations.open")).toBe(false);
  await checkTeammate(where, "owner@quillmere.example");
  expect(posted).toEqual([]);
  await postToTeammate(where, "owner@quillmere.example", "A <deal> & <!channel> went quiet.");
  expect(posted).toEqual([{ to: "D0OWNER001", text: "A &lt;deal&gt; &amp; &lt;!channel&gt; went quiet." }]);
});

test("a missing right, a full line and no answer each say what they are, and no note is sent twice", async () => {
  await connectApp();
  const answer = (path: string, error: string) => pretendSlack({ fail: (sent) => (sent.path === path ? json({ ok: false, error }) : undefined) });
  for (const [path, error, said] of [
    ["/api/conversations.open", "missing_scope", "slack_note_right"], ["/api/users.lookupByEmail", "missing_scope", "slack_note_right"], ["/api/chat.postMessage", "missing_scope", "slack_note_right"],
    ["/api/conversations.open", "user_disabled", "slack_person_unknown"], ["/api/chat.postMessage", "token_revoked", "tool_signed_out"], ["/api/chat.postMessage", "rate_limited", "tool_slow_down"], ["/api/chat.postMessage", "is_archived", "slack_person_unknown"],
  ] as const) {
    const { sent } = answer(path, error);
    expect(await code(postToTeammate(where, "owner@quillmere.example", "x")), `${path} ${error}`).toBe(said);
    expect(posts(sent)).toBeLessThanOrEqual(1);
  }
  // Before the post, no answer means for sure that nothing arrived. After it, nobody can tell.
  const slow = (path: string) => pretendSlack({ fail: (sent) => (sent.path === path ? timeOut() : undefined) });
  slow("/api/users.lookupByEmail");
  expect(await code(postToTeammate(where, "owner@quillmere.example", "x"))).toBe("tool_unavailable");
  const { sent } = slow("/api/chat.postMessage");
  expect(await code(postToTeammate(where, "owner@quillmere.example", "x"))).toBe("tool_timeout");
  expect(posts(sent)).toBe(1);
});

test("the app asks for exactly the rights we describe, and for none to read a direct message", () => {
  expect(JSON.parse(MANIFEST_TEXT).oauth_config).toEqual({ scopes: { bot: ["channels:history", "groups:history", "channels:read", "groups:read", "chat:write", "im:write", "users:read", "users:read.email"] } });
});
