import { expect, test, vi } from "vitest";
import { env } from "cloudflare:workers";
import { API } from "../contract.ts";
import { ROLES } from "../../db/schema.ts";
import { BEFORE_TWO_STEP } from "../http.ts";
import { authRoutes } from "./index.ts";
import { audit, Browser, db, interrupt, join, OWNER_EMAIL, PASSWORD, setUp, tokenIn } from "./test-client.ts";
import { eq } from "drizzle-orm";
import { user } from "../../db/schema.ts";

const NAMES = ["session", "setup", "signIn", "signOut", "signOutEverywhere", "sessions", "endSession", "endPersonSessions", "changePassword", "lookUpLink", "acceptLink", "signInCode", "startTwoStep", "confirmTwoStep", "newBackupCodes", "turnOffTwoStep", "resetTwoStep", "people", "invite", "cancelInvite", "resetLink", "changeRole", "removePerson", "settings"] as const;

test("this area answers exactly the addresses it owns, each with the contract's rule", () => {
  const listed = authRoutes.map(({ method, path, access }) => ({ method, path, access }));
  const agreed = NAMES.map((name) => ({ method: API[name].method, path: API[name].path, access: API[name].access }));
  const byAddress = (a: { method: string; path: string }, b: { method: string; path: string }) => `${a.method}${a.path}`.localeCompare(`${b.method}${b.path}`);
  expect(listed.sort(byAddress)).toEqual(agreed.sort(byAddress));
});

test("every address lets in the roles it names and nobody else", async () => {
  const owner = await setUp();
  const emails = { owner: OWNER_EMAIL, editor: (await join(owner, "editor")).email, reader: (await join(owner, "reader")).email };
  let checked = 0;
  for (const name of NAMES) {
    const access = API[name].access as "public" | readonly string[];
    for (const role of [...ROLES, null]) {
      // A new sign-in each time, because some of these addresses end the session.
      const caller = new Browser();
      if (role) expect((await caller.signIn(emails[role])).status).toBe(200);
      const { code } = await caller.call(name, {}, { id: "nobody" });
      const label = `${name} as ${role ?? "a stranger"}: ${code}`;
      if (access === "public" || (role && access.includes(role))) expect(code, label).not.toMatch(/^(signed_out|no_access|no_rule|internal)$/);
      else expect(code, label).toBe(role ? "no_access" : "signed_out");
      checked++;
    }
  }
  expect(checked).toBe(authRoutes.length * 4);

  // The same addresses for an owner who hasn't set up two-step sign-in: only the public ones and the short list answer.
  await owner.signIn();
  const { id, email } = await join(owner, "reader", "new-owner@quillmere.example");
  await owner.call("changeRole", { role: "owner" }, { id });
  for (const name of NAMES) {
    const caller = new Browser();
    expect((await caller.signIn(email)).status).toBe(200);
    const { code } = await caller.call(name, {}, { id: "nobody" });
    if (API[name].access === "public" || BEFORE_TWO_STEP.has(`${API[name].method} ${API[name].path}`)) expect(code, name).not.toMatch(/^(signed_out|no_access|no_rule|internal|two_step_needed)$/);
    else expect(code, name).toBe("two_step_needed");
  }
}, 60_000);

test("a stranger learns only whether setup is needed and the version", async () => {
  const stranger = new Browser();
  const empty = { version: expect.any(String), person: null, workspace: null, modules: [], sampleLoaded: false, sampleMixed: false };
  expect((await stranger.call("session")).body).toEqual({ setupNeeded: true, ...empty });
  const owner = await setUp();
  expect((await stranger.call("session")).body).toEqual({ setupNeeded: false, ...empty });

  await env.DB.prepare("INSERT INTO sources (id, kind, route, label, status, allowed_actions) VALUES ('smp_source', 'sample', 'sample', 'Sample', 'connected', '[]')").run();
  const mine = API.session.returns.parse((await owner.call("session")).body);
  expect(mine).toMatchObject({ setupNeeded: false, sampleLoaded: true, sampleMixed: false, person: { email: OWNER_EMAIL, role: "owner" }, workspace: { name: "Quillmere Shifts", timeZone: "America/Chicago", fiscalYearStartMonth: 2 } });
  expect((await stranger.call("session")).body.sampleLoaded).toBe(false);

  // A connected tool changes the note at the top only once it has brought something to count.
  await env.DB.prepare("INSERT INTO sources (id, kind, route, label, status, allowed_actions) VALUES ('hub', 'hubspot', 'direct', 'HubSpot', 'connected', '[]')").run();
  const mixed = async () => (await owner.call("session")).body.sampleMixed;
  expect(await mixed()).toBe(false);
  await env.DB.prepare("INSERT INTO leads (id, source_id, external_id, created_on) VALUES ('l', 'hub', '1', 1)").run();
  expect(await mixed()).toBe(true);
  expect((await stranger.call("session")).body.sampleMixed).toBe(false);
  await env.DB.prepare("DELETE FROM sources WHERE id = 'smp_source'").run();
  expect(await mixed()).toBe(false);
});

test("a role taken away while a request is on its way no longer counts", async () => {
  const owner = await setUp();
  const second = await join(owner, "owner");
  const late = new Browser(undefined, undefined, interrupt(/json\(iif/, () => db.update(user).set({ role: "reader" }).where(eq(user.id, second.id))));
  late.cookie = second.browser.cookie;
  expect((await late.call("invite", { email: "kim@quillmere.example", role: "owner" })).code).toBe("no_access");
  expect((await owner.call("people")).body.invites).toEqual([]);
});

test("the audit log has every action, and no log holds an email, a name or a password", async () => {
  const lines: string[] = [];
  const spies = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation((...args) => void lines.push(args.map(String).join(" "))));
  const owner = await setUp();
  const me = (await owner.who())!.id;
  const { id, email, browser } = await join(owner, "reader");
  await browser.call("signOut");
  await new Browser().signIn(email);
  await new Browser().signIn(email, "not-the-password");
  await new Browser().signIn("stranger@quillmere.example", "not-the-password");
  await owner.call("changePassword", { current: "not-the-password", next: PASSWORD });
  await owner.call("changePassword", { current: PASSWORD, next: PASSWORD });
  const open = await owner.call("invite", { email: "kim@quillmere.example", role: "editor" });
  expect(open.status).toBe(200);
  await owner.call("cancelInvite", {}, { id: (await owner.call("people")).body.invites[0].id });
  const reset = await owner.call("resetLink", {}, { id });
  await new Browser().call("acceptLink", { token: tokenIn(reset.body.url), password: PASSWORD });
  await owner.call("changeRole", { role: "editor" }, { id });
  await owner.call("removePerson", {}, { id });
  await owner.call("settings", { name: "Quillmere Two" });
  await owner.call("signOutEverywhere");
  spies.forEach((spy) => spy.mockRestore());

  const rows = await audit();
  expect(rows.map(({ action, result }) => `${action} ${result}`).sort()).toEqual([
    "invite.accept ok", "invite.cancel ok", "invite.create ok", "invite.create ok", "password.change ok", "password.change refused", "password.reset ok", "person.remove ok",
    "reset_link.create ok", "role.change ok", "settings.change ok", "setup ok", "sign_in ok", "sign_in refused", "sign_in refused", "sign_out ok", "sign_out_everywhere ok", "two_step.on ok",
  ]);
  expect(rows.filter((row) => row.result === "refused" && row.action === "sign_in").map((row) => row.actorId).sort()).toEqual([id, null].sort());
  expect(rows.find((row) => row.action === "person.remove")).toMatchObject({ actorId: me, targetId: id });
  const { results } = await env.DB.prepare("SELECT * FROM audit_events").all();
  const { results: tries } = await env.DB.prepare("SELECT * FROM attempts").all();
  expect(tries.length).toBeGreaterThan(0);
  expect(lines.length).toBeGreaterThan(10);
  expect(JSON.stringify([results, tries, lines])).not.toMatch(/quillmere|@|maya|\bjo\b|password-1|not-the-password|192\.0\.2/i);
});
