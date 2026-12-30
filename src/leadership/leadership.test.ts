import { introspectWorkflow } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, test } from "vitest";
import type { AskModel } from "../ai/index.ts";
import { idsIn } from "../ai/verify.ts";
import type { Role } from "../core/http.ts";
import { auditEvents, dailyMetrics, deals, leads, outputs, sharedLinks, user } from "../db/schema.ts";
import { buildReport, formatValue } from "../metrics/index.ts";
import { job } from "../modules/leadership-summary/job.ts";
import { output } from "../modules/leadership-summary/output.ts";
import { request, ROLES_AND_NOBODY } from "../ops/test-helpers.ts";
import { problemsIn } from "../review/body.ts";
import { approveReview } from "../review/store.ts";
import { addSample, db, makeWeek, NOW, settings } from "../review/test-kit.ts";
import { packetOf, SECTIONS } from "./body.ts";
import { leadershipRoutes } from "./routes.ts";
import { runSummary, startSummary } from "./run.ts";
import { listSummaries, loadSummary, type Loaded } from "./store.ts";
import { needsWriting, writeSummary } from "./write.ts";

const OWNER = { id: "person-owner", ipHash: "ip" };
const aiOff: AskModel = async () => { throw new (await import("../core/errors.ts")).AppError("ai_off"); };
beforeEach(async () => {
  await addSample();
  await db.insert(user).values((["owner", "editor", "reader"] as const).map((role) => ({ id: `person-${role}`, name: `Maya ${role}`, email: `${role}@quillmere.example`, role })));
});
async function send(method: string, path: string, body?: object, role: Role | null = "owner") {
  const response = await request(method, path, role, { ...(body && { body: JSON.stringify(body) }), headers: { "content-type": "application/json" } }, env, leadershipRoutes);
  return { status: response.status, body: (await response.json()) as any };
}
/** From the button to the draft, with every step run twice, as Cloudflare may do. */
async function make(ask = aiOff, replace = false, by: typeof OWNER | null = OWNER): Promise<Loaded> {
  const started: { id: string; params: { work: "summary"; month: string; by: string | null } }[] = [];
  const noted = { ...env, BACKUP: { create: async (run: (typeof started)[number]) => { started.push(run); return { id: run.id }; } } } as unknown as Env;
  await startSummary(noted, db, await settings(), replace, by, NOW);
  await runSummary(env, started[0]!.id, started[0]!.params, async (_name, work) => { await work(); return work(); }, ask, () => NOW);
  return (await loadSummary(db, (await listSummaries(db))[0]!.id))!;
}
const say = (summary: Loaded, part: "stands" | "moved" | "working" | "next") => summary.body.sections[part].replace(/\{\{(f\d+)\}\}/g, (_, id: string) => summary.body.packet.facts[id]!.shown);
const write = async (id: string, section: string, text: string) => send("PATCH", `/api/leadership/${id}`, { rev: (await loadSummary(db, id))!.body.rev, section, text });
async function finish(): Promise<string> {
  const { id } = await make();
  await write(id, "next", "Finish the new price page.");
  await write(id, "needed", "A yes or no on the trade show.");
  expect((await send("POST", `/api/leadership/${id}/approve`, { rev: 2 })).body).toEqual({ ok: true });
  return id;
}
const page = async (query = {}) => output.parse(await job.read({ db, env, now: NOW, workspace: await settings(), role: "owner", query }));

test("the draft is made of the reports' own numbers, each leads back to its report, and what's needed is left to a person", async () => {
  const review = await makeWeek(26);
  await approveReview(db, OWNER, review.id, 0, NOW);
  const summary = await make(), { body } = summary;
  expect(body).toMatchObject({ month: "2027-03", version: 1, sample: true, written: "template", writtenCode: "ai_off", frozenAt: NOW.toISOString() });
  expect(summary.id).toMatch(/^smp_/); // So it leaves with the sample.
  for (const [id, title] of [["funnel", "Funnel"], ["pipeline", "Pipeline"], ["paid", "Paid media"]] as const) {
    const report = await buildReport({ db, now: NOW, workspace: await settings() }, id);
    expect(body.period).toEqual(report.period);
    const rows = body.numbers.filter((one) => one.report === title);
    expect(rows.map((one) => [one.title, body.packet.facts[one.value]!.shown, one.before && body.packet.facts[one.before]!.shown])).toEqual(report.numbers.filter((one) => one.value !== null).map((one) => [one.title, formatValue(one.value!, one.unit, one.currency), one.before === null ? null : formatValue(one.before, one.unit, one.currency)]));
    expect(rows.length).toBeGreaterThan(2);
    for (const { value } of rows) expect(body.packet.facts[value]!.to).toBe(`/m/reports/${id}`);
  }
  expect(say(summary, "stands")).toMatch(/^Companies that became a lead: \d+, against \d+ before\.\n/);
  expect(say(summary, "moved")).toMatch(/, Mar 1 to Mar 7, 2027: \S+, .+ (?:above|below) the usual level\./);
  expect(say(summary, "working")).toMatch(/The most new deal value: .+, with \$[\d,]+\./);
  expect(say(summary, "next").split("\n").length).toBeGreaterThan(0);
  expect(body.sections.needed).toBe("");
  // Our own lines pass what a person's are held to, so they can be edited and saved.
  for (const [part] of SECTIONS) if (body.sections[part]) expect(problemsIn(body.sections[part], { packet: { ...body.packet, changes: {} } }), part).toEqual([]);

  const { summary: seen } = await page();
  for (const line of seen!.sections.flatMap((section) => section.lines)) for (const piece of line) {
    if (piece.kind === "number") expect(piece.to).toMatch(/^\/m\/(?:reports\/(?:funnel|pipeline|paid)|weekly-review\?review=)/);
    else expect(piece.text).not.toMatch(/\d/); // No number stands there without a way back.
  }
  expect(seen!.numbers.every((one) => one.to !== null)).toBe(true);
});

test("an old summary keeps its old numbers, whatever happens to the data", async () => {
  const id = await finish();
  const before = (await page()).summary!;
  await db.update(deals).set({ amount: 1, isWon: false }); await db.delete(leads); await db.delete(dailyMetrics);
  expect((await page()).summary).toEqual(before);
  expect(before).toMatchObject({ id, status: "approved", month: "March 2027", frozenAt: NOW.toISOString(), approvedBy: "Maya owner" });
});

describe("an owner's work", () => {
  test("it can't be approved with an empty part, a number can't be typed, and two people can't overwrite each other", async () => {
    const { id } = await make();
    expect((await send("POST", `/api/leadership/${id}/approve`, { rev: 0 })).body.error.code).toBe("summary_unfinished");
    expect((await write(id, "needed", "We need $20,000 for ads.")).body.error).toMatchObject({ code: "summary_text", fields: { text: expect.stringContaining("Numbers can't be typed") } });
    expect((await write(id, "stands", "{{f1}} new companies.")).status).toBe(200);
    expect((await send("PATCH", `/api/leadership/${id}`, { rev: 0, section: "needed", text: "Late" })).body.error.code).toBe("summary_changed");
    expect((await loadSummary(db, id))!.body).toMatchObject({ rev: 1, sections: { stands: "{{f1}} new companies.", needed: "" } });
  });

  test("an approved one is fixed, and a correction replaces it with the same numbers", async () => {
    const id = await finish();
    expect((await write(id, "next", "Something else.")).body.error.code).toBe("summary_fixed");
    const copy = (await send("POST", `/api/leadership/${id}/correct`)).body.id as string;
    expect((await send("POST", `/api/leadership/${id}/correct`)).body.error.code).toBe("summary_has_draft");
    expect((await page({ summary: id })).summary).toMatchObject({ id, other: { id: copy, status: "draft" } });
    expect((await loadSummary(db, copy))!.body).toEqual({ ...(await loadSummary(db, id))!.body, version: 2, rev: 0 });
    const { token } = await share(id);
    await write(copy, "next", "Something better.");
    expect((await send("POST", `/api/leadership/${copy}/approve`, { rev: 1 })).status).toBe(200);
    expect((await loadSummary(db, id))!.status).toBe("dismissed");
    // Whoever has the link sees the corrected one.
    expect(JSON.stringify((await send("POST", "/api/shared-summary", { token }, null)).body)).toContain("Something better.");
    expect((await db.select().from(auditEvents)).map((one) => one.action).filter((one) => one.startsWith("summary."))).toEqual(["summary.make", "summary.edit", "summary.edit", "summary.approve", "summary.correct", "summary.share", "summary.edit", "summary.approve"]);
  });
});

const share = async (id: string, showNames = false) => {
  const { status, body } = await send("POST", `/api/leadership/${id}/links`, { showNames });
  return { status, body, token: String(body.url ?? "").split("#")[1] ?? "" };
};
describe("only leaders see it, until an owner shares it", () => {
  test("no route but the private link's opens for anyone else", async () => {
    const id = await finish();
    const calls: [string, string, object?][] = [["POST", "/api/leadership/make", { replace: true }], ["PATCH", `/api/leadership/${id}`, { rev: 2, section: "next", text: "x" }], ["POST", `/api/leadership/${id}/approve`, { rev: 2 }], ["POST", `/api/leadership/${id}/correct`], ["POST", `/api/leadership/${id}/links`, { showNames: false }], ["DELETE", "/api/leadership/links/x"]];
    for (const role of ROLES_AND_NOBODY) if (role !== "owner") for (const [method, path, body] of calls) expect((await send(method, path, body, role)).status, `${role} ${method} ${path}`).toBe(role ? 403 : 401);
  });

  test("a link opens one approved summary, with names hidden and no way into the app, and can be ended", async () => {
    const { id } = await make();
    expect((await share(id)).body.error.code).toBe("summary_not_approved");
    await write(id, "next", "Visit Ashkowick Family Clinic again.");
    await write(id, "needed", "Nothing.");
    await send("POST", `/api/leadership/${id}/approve`, { rev: 2 });
    const { body, token } = await share(id);
    expect(body.url).toMatch(/\/shared-summary#.{20,}$/);
    const seen = await send("POST", "/api/shared-summary", { token }, null);
    expect(seen).toMatchObject({ status: 200, body: { workspaceName: "Harbor Lane Software", month: "March 2027", namesHidden: true, sample: true, frozenOn: "2027-03-10" } });
    expect(JSON.stringify(seen.body)).not.toMatch(/Ashkowick|\/m\/|person-|smp_|"rev"/);
    expect(JSON.stringify((await send("POST", "/api/shared-summary", { token: (await share(id, true)).token }, null)).body)).toContain("Ashkowick Family Clinic");
    const links = await db.select().from(sharedLinks);
    expect(JSON.stringify(links)).not.toContain(token);
    for (const link of links) expect((await send("DELETE", `/api/leadership/links/${link.id}`)).status).toBe(200);
    expect((await send("POST", "/api/shared-summary", { token }, null)).body.error.code).toBe("summary_link_dead");
    expect((await send("DELETE", `/api/leadership/links/${links[0]!.id}`)).status).toBe(404);
  });
});

test("every month gets one draft by itself, and what an owner made stays", async () => {
  await using workflow = await introspectWorkflow(env.BACKUP);
  const run = async () => job.run!({ db, env, now: new Date(), workspace: await settings() });
  await run();
  await (await workflow.get())[0]!.waitForStatus("complete");
  const [made] = await listSummaries(db);
  expect(made).toMatchObject({ status: "draft", version: 1 });
  expect((await run()).inputIds).toEqual([made!.id]);
  expect(await listSummaries(db)).toHaveLength(1);
  expect((await send("POST", "/api/leadership/make", { replace: false })).body.error.code).toBe("summary_has_draft");
  await db.delete(outputs); await db.delete(leads);
  expect((await run()).inputIds).toEqual([]); // Nothing to say yet.
});

describe("the AI's wording", () => {
  const answer = (change: (lines: string[]) => string[]): AskModel => async (_ctx, { schema, material }) => {
    const { parts } = material as { parts: { id: string; lines: string[] }[] };
    const read = await schema.safeParseAsync({ parts: parts.map(({ id, lines }, i) => ({ id, sentences: i === 0 ? change(lines.slice(0, 4)) : lines.slice(0, 4) })) });
    if (!read.success) throw Object.assign(new Error(read.error.issues.map((issue) => issue.message).join(" ")), {});
    return read.data;
  };
  test("goes in when it holds to the facts, and what comes next stays with people", async () => {
    let asked = "";
    const summary = await make(async (ctx, request) => { asked = JSON.stringify(request.material); return answer((lines) => [`Won revenue came in at ${/\{\{f\d+\}\}/.exec(lines.find((line) => line.startsWith("Won revenue"))!)![0]}.`])(ctx, request); });
    expect(summary.body).toMatchObject({ written: "ai", writtenCode: null, sections: { needed: "" } });
    expect(summary.body.sections.stands).toMatch(/^Won revenue came in at \{\{f\d+\}\}\.$/);
    expect(JSON.parse(asked).parts.map((one: { id: string }) => one.id)).not.toContain("next");
    expect(asked).not.toMatch(/Ashkowick|smp_|\/m\//);
  });

  test.each([
    ["a number", () => ["New leads came in at 40."], /placeholder/],
    ["a forecast", (lines: string[]) => [`Won revenue will reach {{${idsIn(lines[0]!)[0]}}}.`], /nothing about what will be/],
    ["a cause", (lines: string[]) => [`Sales grew because of {{${idsIn(lines[0]!)[0]}}}.`], /why something happened/],
    ["a sentence without a source", () => ["We are doing fine."], /at least one placeholder/],
    ["a customer", (lines: string[]) => [`Ashkowick brought {{${idsIn(lines[0]!)[0]}}}.`], /name|Name/],
  ] as [string, (lines: string[]) => string[], RegExp][])("is refused with %s", async (_what, change, why) => {
    const { body } = await make();
    expect(needsWriting(body)).toBe(true);
    expect(Object.keys(packetOf(body).facts).length).toBeGreaterThan(10);
    await expect(writeSummary({ env, db, now: NOW }, answer(change), body)).rejects.toThrow(why);
  });
});
