import { env } from "cloudflare:workers";
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { STORIES } from "../../sample/answer-key.ts";
import type { AskModel } from "../ai/index.ts";
import { makeCall } from "./test-calls.ts";
import { API } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { auditEvents, changes, companies, deals, findings, jobs, outputs, quotes, reasons, settingsSnapshots, sharedLinks, sources, user, workspace } from "../db/schema.ts";
import { job } from "../modules/weekly-review/job.ts";
import { output } from "../modules/weekly-review/output.ts";
import { problemsIn, read } from "./body.ts";
import { readPage } from "./page.ts";
import { runReview, startReview } from "./run.ts";
import { listReviews, loadReview } from "./store.ts";
import { addSample, aiOff, db, makeWeek, NOW, noted, settings, startOf, weeks } from "./test-kit.ts";
import { viewReview, type ReviewView } from "./view.ts";

const say = (text: { text: string }[]) => text.map((part) => part.text).join("");
const see = async (id: string, role: "owner" | "editor" | "reader" = "owner"): Promise<ReviewView | null> => viewReview(db, await settings(), role, (await loadReview(db, id))!, NOW);
const page = async (role: "owner" | "editor" | "reader", query = {}) => output.parse(await readPage({ db, env, now: NOW, workspace: await settings(), role, query }));

beforeEach(async () => {
  await addSample();
  await db.insert(user).values((["owner", "editor", "reader"] as const).map((role) => ({ id: `person-${role}`, name: `Maya ${role}`, email: `${role}@quillmere.example`, role })));
});

test("a pause that nobody logged is found in the campaign's own settings", async () => {
  await db.delete(changes).where(eq(changes.id, STORIES.linkedinPause.changeId));
  const drop = (await see((await makeWeek(21)).id))!;
  expect(drop.findings[0]!.reasons.at(-1)).toMatchObject({ grade: "same_time", text: 'LinkedIn campaign "LinkedIn: clinic managers" was paused (Monday, January 25). That may be related.' });
  expect(drop.findings.find((one) => one.title === "Ad spend")!.reasons.at(-1)!.grade).toBe("same_time");

  // With a file a week, only the days in between are known.
  await db.delete(settingsSnapshots).where(sql`${settingsSnapshots.day} not in ('2027-01-25', '2027-01-18')`);
  const weekly = (await see((await makeWeek(21, { replace: true })).id))!;
  expect(weekly.findings[0]!.reasons.at(-1)!.text).toBe('LinkedIn campaign "LinkedIn: clinic managers" was paused (between Monday, January 18 and Monday, January 25). That may be related.');
});

describe("the template review, with the AI off, tells each story of the sample", () => {
  test("weeks 20 to 26", async () => {
    const story = async (week: number) => (await see((await makeWeek(week)).id))!;
    const grades = (view: ReviewView, i = 0) => view.findings[i]!.reasons.map((reason) => reason.grade);

    const quiet = await story(20);
    expect(quiet.findings).toEqual([]);
    expect(say(quiet.summary)).toMatch(/^All \d+ numbers we could compare are close to their usual level\.$/);

    const drop = await story(21);
    expect(drop.findings[0]).toMatchObject({ title: "New leads", number: "21", usual: "35.5", change: "14.5 (41%) below", unknown: null });
    expect(grades(drop)).toEqual(["shown", "shown", "same_time"]);
    expect(drop.findings[0]!.reasons[0]!.text).toBe("Most of the drop came from LinkedIn.");
    expect(drop.findings[0]!.reasons[2]!.text).toBe('"LinkedIn: clinic managers" was paused because the card on file expired (Monday, January 25). That may be related.');

    const pushed = await story(22);
    const said = pushed.findings[0]!.reasons.find((reason) => reason.grade === "said")!;
    expect(said.quotes).toHaveLength(2);
    for (const quote of said.quotes) expect(quote.text).toContain(STORIES.pushedToApril.word);
    expect(pushed.findings[0]!.splits.find((split) => split.by === "deal")!.rows.map((row) => row.label)).toEqual(expect.arrayContaining((await db.select({ name: deals.name }).from(deals).where(inArray(deals.id, [...STORIES.pushedToApril.dealIds]))).map((row) => row.name)));
    // The campaign was turned back on that week. It says nothing about pushed deals.
    expect(grades(pushed)).not.toContain("same_time");

    const imported = await story(23);
    expect(imported.findings).toMatchObject([{ kind: "problem", title: "Data problem: new leads", number: "300 imported contacts", reasons: [], unknown: null }]);
    const loud = await story(24);
    expect(loud.findings).toMatchObject([{ kind: "heard", title: "Not a trend: Brindlecrew", number: "9 mentions" }]);
    const price = await story(25);
    expect(price.findings[0]).toMatchObject({ kind: "heard", title: "Heard on calls: price" });
    expect(price.findings[0]!.reasons[0]!.quotes.length).toBeGreaterThanOrEqual(4);

    const unknown = await story(26);
    expect(unknown.findings[0]).toMatchObject({ title: "New leads", number: "53", unknown: "We don't know why yet.", reasons: [] });
    expect(say(unknown.findings[0]!.next)).not.toBe("");
    // These three have one right wording each, so the AI isn't asked and there is nothing to explain.
    const ours = [quiet, imported, loud];
    for (const view of [quiet, drop, pushed, imported, loud, price, unknown]) {
      expect(view.findings.length).toBeLessThanOrEqual(5);
      expect(view.work).toMatchObject({ written: "template", writtenNote: !ours.includes(view) ? expect.stringContaining("The AI is off") : null });
      expect(JSON.stringify(view.findings.map((finding) => [finding.text, finding.where]))).not.toMatch(/caused|because/i);
    }
  });

  test("every sentence we write ourselves passes the check that a person's edit has to pass", async () => {
    for (const week of [1, 5, 20, 21, 22, 23, 24, 25, 26]) {
      const { body, findings: found } = await makeWeek(week);
      for (const text of [body.summary, ...found.flatMap((finding) => [finding.body.text, finding.body.next])]) if (text.includes("{{")) expect(problemsIn(text, body), `week ${week}: ${text}`).toEqual([]);
    }
  });

  test("late data is said first, and what is late isn't judged", async () => {
    await db.update(sources).set({ route: "direct", kind: "hubspot", label: "HubSpot", lastOkAt: new Date("2027-03-07T08:00:00Z") });
    const { body, findings: found } = await makeWeek(26);
    expect(body.notes[0]).toBe("Not final: HubSpot has sent no new data for more than a day.");
    expect(body.notes[1]).toContain("aren't judged here");
    expect(found.filter((finding) => finding.body.kind === "move")).toEqual([]);
  });

  test("changes and quotes that don't fit stay out", async () => {
    await db.insert(changes).values([
      { id: "smp_x1", happenedOn: startOf(26), kind: "campaign", title: "Webinar ads paused", channel: "Events", origin: "person" },
      { id: "smp_x2", happenedOn: startOf(26), kind: "import", title: "Old list imported", origin: "person" },
      { id: "smp_x3", happenedOn: startOf(25), kind: "website", title: "New form a week earlier", origin: "person" },
    ]);
    expect((await see((await makeWeek(26)).id))!.findings.every((finding) => finding.unknown !== null)).toBe(true);
    await db.insert(changes).values({ id: "smp_x4", happenedOn: startOf(26), kind: "website", title: "New sign-up form went live", origin: "person" });
    const made = (await see((await makeWeek(26, { replace: true })).id))!;
    expect(made.findings[0]!.unknown).toBeNull();
    expect(made.findings[0]!.reasons.map((reason) => reason.text)).toEqual(["New sign-up form went live (Monday, March 1). That may be related."]);
  });
});

describe("making one", () => {
  const good: AskModel = async (_ctx, { material, schema }) => {
    const { findings: list } = material as { findings: { id: string; facts: Record<string, unknown>; suggested_next: string }[] };
    return schema.parseAsync({ summary: `The week's largest move is {{${Object.keys(list[0]!.facts)[0]}}}.`, findings: list.map(({ id, facts }) => ({ id, text: `It came in at {{${Object.keys(facts)[0]}}} this week.`, next: "Decide what to do with this campaign." })) });
  };

  test("the AI's words go around our numbers, and a step that runs twice adds nothing", async () => {
    const returned: unknown[] = [];
    const review = await makeWeek(21, { ask: good, returned });
    expect(review.body).toMatchObject({ written: "ai", writtenCode: null, version: 1, rev: 0 });
    expect(read(review.body.summary, review.body)).toBe("The week's largest move is 21.");
    expect(await db.select().from(outputs).where(eq(outputs.module, "weekly-review"))).toHaveLength(1);
    expect(await db.select().from(findings)).toHaveLength(4);
    // Cloudflare keeps what steps return: IDs and codes, and nothing anyone wrote.
    expect(returned).toEqual([true, review.id, "ai", true]);
    expect((await db.select().from(jobs).where(eq(jobs.name, "weekly_review")))[0]).toMatchObject({ lockedUntil: null, lastErrorCode: null });
    const [line] = await db.select().from(auditEvents).where(eq(auditEvents.action, "review.make"));
    expect(line).toMatchObject({ actorId: "person-editor", result: "ok" });
  });

  test("the AI gets no customer's name or words, and no deal", async () => {
    let seen = "";
    await makeWeek(22, { ask: async (ctx, request) => { seen = JSON.stringify(request.material); return aiOff(ctx, request); } });
    expect(seen).toContain("Value of pushed deals");
    for (const word of ["Ashkowick", "Ruskvingrove", "April", "smp_"]) expect(seen).not.toContain(word);
  });

  test.each(["ai_off", "ai_limit", "ai_unavailable", "ai_unreadable"])("after %s the plain text stays, and says why", async (code) => {
    const review = await makeWeek(21, { ask: async () => { throw new AppError(code); } });
    expect(review.body).toMatchObject({ written: "template", writtenCode: code });
    expect((await see(review.id))!.work!.writtenNote).toMatch(/It is complete\.$/);
    expect((await db.select().from(jobs).where(eq(jobs.name, "weekly_review")))[0]!.lastErrorCode).toBeNull();
  });

  test("a draft someone already edited isn't written over", async () => {
    const review = await makeWeek(21, { ask: async (ctx, request) => {
      const [draft] = await listReviews(db, true);
      await makeCall("editor", API.editReview, { id: draft!.id }, { rev: 0, finding: null, text: "Our own words.", next: null });
      return good(ctx, request);
    } });
    expect(review.body).toMatchObject({ summary: "Our own words.", written: "template", rev: 1 });
    expect(review.findings[0]!.body.text).toContain("came in at");
  });

  test("another failure is recorded, and the plain draft is there to read", async () => {
    const starter = noted();
    await startReview(starter.env, db, await settings(), { week: startOf(21), replace: false }, null, NOW);
    const [{ id, params }] = starter.started as [(typeof starter.started)[number]];
    await expect(runReview(env, id, params, async (_name, work) => work(), async () => { throw new Error("secret"); }, () => NOW)).rejects.toThrow();
    const shown = await page("owner");
    expect(shown.work!.making).toEqual({ running: false, error: { what: "The last review couldn't be finished.", next: expect.any(String) } });
    expect(shown.review!.findings).not.toEqual([]);
  });

  test("two at once, a week that isn't over and a draft that would be lost are refused", async () => {
    const { env: using } = noted();
    const start = async (week: string, replace = false) => startReview(using, db, await settings(), { week, replace }, null, NOW);
    await expect(start("2027-03-08")).rejects.toMatchObject({ code: "review_week" });
    await expect(start("2027-03-02")).rejects.toMatchObject({ code: "review_week" });
    await start(startOf(26));
    await expect(start(startOf(25))).rejects.toMatchObject({ code: "review_running" });
    expect((await page("editor")).work!.making.running).toBe(true);
    await db.update(jobs).set({ lockedUntil: null, lockToken: null });
    await makeWeek(24);
    await expect(start(startOf(24))).rejects.toMatchObject({ code: "review_has_draft" });
    await start(startOf(24), true);
  });

  test("a Workflow that can't start says so and leaves no lock", async () => {
    const using = { ...env, BACKUP: { create: async () => { throw new Error("no"); } } } as unknown as Env;
    await expect(startReview(using, db, await settings(), { week: startOf(26), replace: false }, null, NOW)).rejects.toMatchObject({ code: "review_not_started" });
    expect((await page("owner")).work!.making).toMatchObject({ running: false, error: { what: expect.any(String) } });
  });

  test("the job makes last week's once, tries again on another day, and leaves what is there", async () => {
    const context = { db, now: NOW, workspace: await settings() };
    expect(job.schedule).toEqual({ at: "06:00" });
    const { env: using, started } = noted();
    await job.run!({ ...context, env: using });
    expect(started.map((run) => run.params)).toEqual([{ work: "review", week: weeks[25]!.start, by: null }]);
    // That one died and left nothing, so the next day makes the same week's.
    await db.update(jobs).set({ lockedUntil: null, lockToken: null });
    await job.run!({ ...context, env: using, now: new Date(NOW.getTime() + 24 * 60 * 60_000) });
    expect(started.map((run) => (run.params as { week: string }).week)).toEqual([weeks[25]!.start, weeks[25]!.start]);
    await db.update(jobs).set({ lockedUntil: null, lockToken: null });
    const made = await makeWeek(26);
    expect(await job.run!({ ...context, env: using })).toEqual({ status: "ok", inputIds: [made.id] });
    expect(started).toHaveLength(2);
  });
});

describe("editing and approving", () => {
  const edit = (id: string, rev: number, text: string, finding: string | null = null, next: string | null = null) => makeCall("editor", API.editReview, { id }, { rev, finding, text, next });

  test("wording can change, and numbers can't", async () => {
    const { id, findings: [first], body } = await makeWeek(21);
    const refused = async (text: string) => { const { status, body: answer } = await edit(id, 0, text); expect([status, answer.error.code], text).toEqual([400, "review_text"]); return answer.error.fields.text as string; };
    expect(await refused("Leads fell to 12.")).toContain("Numbers can't be typed");
    expect(await refused("Leads were cut in half.")).toContain("Numbers can't be typed");
    expect(await refused("Leads fell to {{f99}}.")).toContain("braces");
    expect(await refused("The pause caused the drop to {{f1}}.")).toContain("may be related");
    expect(await refused("New leads rose to {{f1}}.")).toContain("went up when it went down");
    expect(await refused('Ada said "please call me back soon".')).toContain("customer's words");
    expect(await refused("Look at www.bad.example now.")).toContain("links");
    expect((await edit(id, 0, "Our leads fell to {{f1}}. Ask Priya to look on Friday.")).status).toBe(200);
    expect((await edit(id, 0, "Too late.")).body.error.code).toBe("review_changed");
    expect((await edit(id, 1, first!.body.text, first!.id, "Turn the campaign back on.")).status).toBe(200);
    const shown = (await see(id))!;
    expect([say(shown.summary), say(shown.findings[0]!.next)]).toEqual(["Our leads fell to 21. Ask Priya to look on Friday.", "Turn the campaign back on."]);
    expect(shown.work!.summary).toMatchObject({ text: "Our leads fell to {21}. Ask Priya to look on Friday." });
    // Two facts that read the same still have a token each.
    const tokens = shown.work!.summary.tokens.map((one) => one.token);
    expect(new Set(tokens).size).toBe(tokens.length);
    expect(body.rev).toBe(0);
  });

  test("a finding can go, and the summary stops speaking of it", async () => {
    const { id, findings: found } = await makeWeek(21);
    for (const [rev, finding] of found.slice(0, 1).entries()) expect((await makeCall("editor", API.removeFinding, { id, finding: finding.id }, { rev })).status).toBe(200);
    const shown = (await see(id))!;
    expect(shown.findings.map((finding) => finding.title)).not.toContain("New leads");
    expect(say(shown.summary)).toBe("Cost per qualified lead came in at $332, $501 below the usual $833. Ad spend and key actions moved too.");
    expect(await db.select().from(reasons).where(like(reasons.findingId, `${found[0]!.id}%`))).toEqual([]);
  });

  test("a reason marked as wrong is for the team only, and the text can't lean on it", async () => {
    const { id, findings: [first] } = await makeWeek(21);
    const reason = first!.reasons.find((one) => one.grade === "same_time")!;
    expect((await makeCall("editor", API.judgeReason, { id, reason: reason.id }, { rev: 0, verdict: "wrong" })).status).toBe(200);
    expect((await see(id))!.findings[0]!).toMatchObject({ unknown: "We don't know why yet." });
    expect((await makeCall("editor", API.approveReview, { id }, { rev: 1 })).body.error.code).toBe("review_wrong_reason");
    await edit(id, 1, first!.body.text, first!.id, "Ask the ad team what they know.");
    expect((await makeCall("editor", API.approveReview, { id }, { rev: 2 })).body).toEqual({ ok: true, slack: "off" });
    expect((await see(id, "reader"))!.findings[0]!.reasons.map((one) => one.grade)).toEqual(["shown", "shown"]);
    expect((await see(id, "owner"))!.findings[0]!.reasons.map((one) => one.verdict)).toEqual([null, null, "wrong"]);
  });

  test("approved text is fixed, and a correction replaces it only once it is approved too", async () => {
    const { id, findings: [first] } = await makeWeek(26);
    expect((await makeCall("editor", API.approveReview, { id }, { rev: 0 })).status).toBe(200);
    expect((await edit(id, 0, "Later.")).body.error.code).toBe("review_fixed");
    expect((await makeCall("editor", API.removeFinding, { id, finding: first!.id }, { rev: 0 })).body.error.code).toBe("review_fixed");
    const link = await makeCall("editor", API.shareReview, { id }, { showNames: false });
    const token = (link.body.url as string).split("#")[1]!;

    const copy = (await makeCall("owner", API.correctReview, { id })).body.id as string;
    expect((await makeCall("owner", API.correctReview, { id })).body.error.code).toBe("review_has_draft");
    await edit(copy, 0, "Corrected.");
    expect((await page("reader")).review).toMatchObject({ id, version: 1 });
    expect((await page("editor")).review).toMatchObject({ id: copy, version: 2, status: "draft", work: { other: { id, status: "approved" } } });
    expect((await makeCall("owner", API.approveReview, { id: copy }, { rev: 1 })).status).toBe(200);
    expect((await page("reader"))).toMatchObject({ review: { id: copy, version: 2 }, others: [] });
    expect(say((await makeCall(null, API.sharedReview, {}, { token })).body.summary)).toBe("Corrected.");
    expect((await db.select().from(outputs).where(eq(outputs.id, id)))[0]!.status).toBe("dismissed");
    const actions = (await db.select().from(auditEvents)).map((row) => row.action);
    expect(actions).toEqual(expect.arrayContaining(["review.edit", "review.approve", "review.share", "review.correct"]));
  });

  test("someone who lost the role meanwhile changes nothing", async () => {
    const { id } = await makeWeek(26);
    await db.update(user).set({ role: "reader" }).where(eq(user.id, "person-editor"));
    expect((await makeCall("editor", API.approveReview, { id }, { rev: 0 })).body.error.code).toBe("no_access");
    expect((await loadReview(db, id))!.status).toBe("draft");
  });
});

describe("before approval, nobody but owners and editors sees anything", () => {
  test("on every route and the page", async () => {
    const { id, findings: [first] } = await makeWeek(21);
    const params = { id, finding: first!.id, reason: first!.reasons[0]!.id };
    const bodies: Record<string, unknown> = { makeReview: { week: startOf(20), replace: false }, editReview: { rev: 0, finding: null, text: "x", next: null }, removeFinding: { rev: 0 }, judgeReason: { rev: 0, verdict: "right" }, approveReview: { rev: 0 }, reviewToSlack: { on: true }, shareReview: { showNames: false } };
    const names = ["makeReview", "editReview", "removeFinding", "judgeReason", "approveReview", "correctReview", "sendReview", "reviewToSlack", "shareReview", "endReviewLink"] as const;
    for (const name of names) for (const role of ["reader", null] as const) {
      const { status, body } = await makeCall(role, API[name], params, bodies[name]);
      expect([name, role, status]).toEqual([name, role, role ? 403 : 401]);
      expect(JSON.stringify(body)).not.toContain("LinkedIn");
    }
    expect((await makeCall("editor", API.reviewToSlack, {}, { on: true })).status).toBe(403);
    expect((await makeCall("editor", API.shareReview, { id }, { showNames: false })).body.error.code).toBe("review_not_approved");
    for (const query of [{}, { review: id }, { week: startOf(21) }]) expect(await page("reader", query)).toMatchObject({ review: null, others: [], work: null });
    expect(await see(id, "reader")).toBeNull();
    expect((await page("editor", { review: id })).review!.id).toBe(id);
  });

  test("after it, a reader sees the review, and a customer's words only if they are cleared or allowed", async () => {
    const { id, findings: [first] } = await makeWeek(22);
    await makeCall("owner", API.approveReview, { id }, { rev: 0 });
    const said = async (role: "owner" | "reader") => (await see(id, role))!.findings[0]!.reasons.find((reason) => reason.grade === "said")!;
    expect(await said("reader")).toMatchObject({ quotes: [], hidden: 2 });
    expect((await see(id, "reader"))!.work).toBeNull();
    const [one] = first!.reasons.find((reason) => reason.grade === "said")!.evidence;
    await db.update(quotes).set({ approvedForUse: true }).where(eq(quotes.id, one!));
    expect(await said("reader")).toMatchObject({ quotes: [{ text: expect.any(String) }], hidden: 1 });
    await db.update(workspace).set({ readersSeeTranscripts: true });
    expect((await said("reader")).hidden).toBe(0);
    // Deleted words are gone from old reviews too.
    await db.delete(quotes).where(eq(quotes.id, one!));
    expect(await said("owner")).toMatchObject({ hidden: 1 });
    expect(JSON.stringify(await db.select().from(outputs).where(eq(outputs.module, "weekly-review")))).not.toContain("budget");
  });
});

test("removing the sample takes its reviews along", async () => {
  const { id } = await makeWeek(26);
  await makeCall("owner", API.approveReview, { id }, { rev: 0 });
  await makeCall("owner", API.shareReview, { id }, { showNames: false });
  const { removeSample } = await import("../../sample/load.ts");
  await removeSample(env);
  for (const table of [outputs, findings, reasons, sharedLinks]) expect(await db.select().from(table)).toEqual([]);
  expect(await db.select().from(companies).where(and(like(companies.id, "smp_%")))).toEqual([]);
});
