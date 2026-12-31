import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { and, eq, isNotNull, like } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { loadSample } from "../../sample/index.ts";
import { buildApp, type Actor, type Role } from "../core/http.ts";
import type { Workspace } from "../core/module.ts";
import { openDb } from "../db/index.ts";
import { auditEvents, facts, outputs, reviewComments, topics, user, voiceProfiles, workspace } from "../db/schema.ts";
import { job } from "../modules/write/job.ts";
import { output, type Topics } from "../modules/write/output.ts";
import { codeComments, findQuote } from "./passes.ts";
import { PLANTED_DRAFT, PLANTED_PROBLEMS } from "./planted.ts";
import { writeRoutes } from "./routes.ts";
import { findSensitive } from "./sensitive.ts";
import { repeatOf } from "./topics.ts";
import { storyBehind, tellsStory } from "./voice.ts";

const ZONE = "America/New_York";
const NOW = new Date("2027-03-10T15:00:00Z");
const db = openDb(env);
const actor = (role: Role): Actor => ({ id: `u-${role}`, name: "x", email: "x@quillmere.example", role, sessionId: "s", twoStep: true });
let space: Workspace;

beforeEach(async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts", timeZone: ZONE });
  for (const role of ["owner", "editor", "reader"] as const) await db.insert(user).values({ id: `u-${role}`, name: `Test ${role}`, email: `${role}@quillmere.example`, role });
  await loadSample(env, { timeZone: ZONE }, NOW);
  [space] = (await db.select().from(workspace)) as [Workspace];
});

async function raw(role: Role | null, method: string, path: string, body?: object, more: object = {}): Promise<Response> {
  const app = buildApp(writeRoutes, { getActor: async () => role && actor(role) });
  const ctx = createExecutionContext();
  const response = await app.fetch(new Request(`https://hub.example${path}`, { method, headers: { origin: "https://hub.example", "content-type": "application/json" }, body: body && JSON.stringify(body) }), { ...env, ...more } as Env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}
const send = async (role: Role | null, method: string, path: string, body?: object, more: object = {}) => {
  const response = await raw(role, method, path, body, more);
  return { status: response.status, body: (await response.json()) as any };
};
let made = 0;
const newId = () => `studio-${String(++made).padStart(6, "0")}`;
const start = async (more: object = {}, AI: object = {}) => send("editor", "POST", "/api/write/drafts", { id: newId(), recipe: "linkedin-post", how: "hand", answers: [], campaign: null, company: null, answer: null, ...more }, AI);
const at = (draft: { id: string }, path = "") => `/api/write/drafts/${draft.id}${path}`;
/** A saved draft with exactly this text. */
async function withText(text: string, more: object = {}) {
  const { body } = await start(more);
  const saved = await send("editor", "POST", at(body), { title: "A test", text, mark: body.mark });
  expect(saved.status).toBe(200);
  return saved.body;
}
const ready = (draft: any, role: Role = "editor") => send(role, "POST", at(draft, "/ready"), { ready: true, mark: draft.mark });
const signOff = (draft: any, role: Role = "editor") => send(role, "POST", at(draft, "/sign-off"), { mark: draft.mark });
const actions = async (prefix: string) => (await db.select({ action: auditEvents.action }).from(auditEvents).where(like(auditEvents.action, `${prefix}.%`))).map((row) => row.action).sort();

type Call = { messages: { role: string; content: string }[] };
const material = (call: Call) => JSON.parse(call.messages[1]!.content.split("\n")[1]!);
/** A stand-in for the AI: one list of answers for the copy editor, and one for the buyer. */
function reader(language: object[], buyer: object[]) {
  const sent: Call[] = [];
  const turn = { language: 0, buyer: 0 };
  const AI = { run: async (_model: string, body: Call) => {
    sent.push(structuredClone(body));
    const who = body.messages[0]!.content.includes("copy editor") ? "language" : "buyer";
    const list = who === "language" ? language : buyer;
    const answer = list[Math.min(turn[who]++, list.length - 1)]!;
    if (answer instanceof Error) throw answer;
    return { choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 10 } };
  } };
  return { AI, sent };
}
const review = (draft: any, AI: object = {}) => send("editor", "POST", at(draft, "/review"), { mark: draft.mark }, AI);
const by = (who: "code" | "ai") => PLANTED_PROBLEMS.filter((one) => one.by === who);
const answers = () => {
  const [filler, vague, moving] = by("ai");
  return reader(
    [{ comments: [{ pass: "filler", grade: "should", quote: filler!.words, note: "The sentence before says this. Keep one of the two." }], topics: [] }],
    [{ comments: [{ grade: "must", quote: vague!.words, note: "Easier how? Say what I stop doing on a Monday." }, { grade: "should", quote: moving!.words, note: "Who does the moving, you or me? Say it." }] }],
  );
};
const hits = (body: any, problems = PLANTED_PROBLEMS) => problems.filter((one) => body.review.comments.some((comment: any) => comment.pass === one.pass && comment.quote.includes(one.words)));

const CLEAN = "Staff get their shifts by text message.";
const LEGAL = "Ask your lawyer before you change a contract.";

describe("the quality check", () => {
  test("a draft with ten planted problems gets all ten comments, and code finds seven of them alone", async () => {
    const draft = await withText(PLANTED_DRAFT);
    const alone = await review(draft, { AI_MONTHLY_LIMIT_USD: "0" });
    expect(alone.status).toBe(200);
    expect(alone.body.review.ai).toEqual({ language: "off", buyer: "off" });
    expect(hits(alone.body)).toEqual(by("code"));
    expect(by("code")).toHaveLength(7);

    const { AI, sent } = answers();
    const both = await review(alone.body, { AI });
    expect(sent).toHaveLength(2);
    expect(both.body.review).toMatchObject({ current: true, ai: { language: "ran", buyer: "ran" }, by: "Test editor" });
    expect(hits(both.body)).toHaveLength(10);
    // And hardly anything else: a check that marks every line helps nobody.
    expect(both.body.review.comments.length).toBeLessThanOrEqual(11);
    expect(both.body.review.comments.every((comment: any) => both.body.text.includes(comment.quote))).toBe(true);
    // The check isn't a change of the draft, so whoever is writing can still save.
    expect(both.body.mark).toBe(draft.mark);
  });

  test("a comment whose words aren't in the draft goes back once, and then it is thrown away", async () => {
    const draft = await withText(PLANTED_DRAFT);
    const [filler] = by("ai");
    const bad = { comments: [{ pass: "filler", grade: "should", quote: "Our customers love the new dashboard.", note: "Nobody asked." }, { pass: "filler", grade: "small", quote: filler!.words, note: "Said before." }], topics: [] };
    const { AI, sent } = reader([bad], [{ comments: [{ grade: "must", quote: "It makes everything easier for everyone.", note: "By 40% or by nothing?" }] }]);
    const { body } = await review(draft, { AI });
    expect(sent.filter((call) => call.messages[0]!.content.includes("copy editor"))).toHaveLength(2);
    expect(sent.some((call) => call.messages.at(-1)!.content.includes("isn't in the draft in these words"))).toBe(true);
    expect(JSON.stringify(body.review.comments)).not.toMatch(/dashboard|40%/);
    expect(body.review.comments.some((comment: any) => comment.quote === filler!.words)).toBe(true);
    // Everything the buyer said was made up, so that part counts as not done.
    expect(body.review.ai).toEqual({ language: "ran", buyer: "failed" });
  });

  test("one sentence gets one comment, the graver one, and none beside a stop", async () => {
    const draft = await withText(PLANTED_DRAFT);
    const vague = "It makes everything easier for everyone.", law = "Under state overtime laws, you must pay each extra hour.";
    const { AI } = reader([{ comments: [{ pass: "machine", grade: "should", quote: vague, note: "Nobody can see or count this." }, { pass: "filler", grade: "must", quote: law, note: "Say it once." }], topics: [] }], [{ comments: [{ grade: "must", quote: vague, note: "How?" }, { grade: "must", quote: law, note: "Is that so?" }] }]);
    const { body } = await review(draft, { AI });
    const about = (words: string) => body.review.comments.filter((comment: any) => words.includes(comment.quote) || comment.quote.includes(words)).map((comment: any) => [comment.pass, comment.grade]);
    expect(about(vague)).toEqual([["buyer", "must"]]);
    expect(about(law)).toEqual([["stop", "must"]]);
  });

  test("when one part of the AI fails, the other and the code still count", async () => {
    const draft = await withText(PLANTED_DRAFT);
    const { AI } = reader([new Error("down")], [{ comments: [] }]);
    const { status, body } = await review(draft, { AI });
    expect(status).toBe(200);
    expect(body.review.ai).toEqual({ language: "failed", buyer: "ran" });
    expect(hits(body, by("code"))).toHaveLength(7);
  });

  test("the buyer is made of public persona facts only, and without any there is no buyer", async () => {
    await db.insert(facts).values({ id: "f-secret", key: "persona.secret", type: "persona", statement: "Our weakest buyers are owners who are close to selling.", status: "approved", audience: "internal", source: "manual" } as typeof facts.$inferInsert);
    const draft = await withText(`${PLANTED_DRAFT}\n\nOur weakest buyers are owners who are close to selling. Write to pat@quillmere.example or call 212-555-0147.`);
    const { AI, sent } = answers();
    const { body } = await review(draft, { AI });
    const packets = JSON.stringify(sent);
    expect(packets).not.toMatch(/weakest buyers|pat@quillmere|555-0147/);
    expect(material(sent.find((call) => call.messages[0]!.content.includes("You are the buyer"))!).about_you.length).toBeGreaterThan(0);
    expect(body.review.leftOut).toBe(true);
    // It is in the text all the same, so it stops the draft.
    expect(body.claims.find((claim: any) => claim.text.startsWith("Our weakest")).why).toMatch(/internal/);

    await db.update(facts).set({ status: "retired" }).where(like(facts.type, "%person%"));
    await db.update(facts).set({ status: "retired" }).where(eq(facts.type, "ideal_customer"));
    expect((await review(draft, { AI: answers().AI })).body.review.ai.buyer).toBe("no_buyer");
  });

  test("comments belong to one version of the text, and what someone set aside stays aside", async () => {
    const draft = await withText(PLANTED_DRAFT);
    const first = (await review(draft, { AI_MONTHLY_LIMIT_USD: "0" })).body;
    const aside = first.review.comments.find((comment: any) => comment.pass === "machine");
    const stop = first.review.comments.find((comment: any) => comment.pass === "stop");
    const decide = (comment: any, status: string, role: Role = "editor") => send(role, "POST", at(draft, `/comments/${comment.id}`), { status });
    expect((await decide(stop, "dismissed")).body.error.code).toBe("comment_is_stop");
    await decide(aside, "dismissed");
    const again = await decide(aside, "dismissed");
    expect(again.body.review.comments.find((comment: any) => comment.id === aside.id).status).toBe("dismissed");
    expect(await actions("draft")).toEqual(["draft.comment", "draft.create", "draft.review", "draft.save"]);

    const edited = (await send("editor", "POST", at(draft), { title: "A test", text: PLANTED_DRAFT.replace("In order to plan", "To plan"), mark: draft.mark })).body;
    expect(edited.review.current).toBe(false);
    const next = (await review(edited, { AI_MONTHLY_LIMIT_USD: "0" })).body;
    expect(next.review.current).toBe(true);
    expect(next.review.comments.some((comment: any) => comment.quote.includes("In order to"))).toBe(false);
    expect(next.review.comments.find((comment: any) => comment.id === aside.id).status).toBe("dismissed");
    expect(new Set((await db.select().from(reviewComments)).map((row) => row.textHash)).size).toBe(1);
  });

  test("a check of a text that someone changed meanwhile saves nothing", async () => {
    const draft = await withText(PLANTED_DRAFT);
    const { AI } = answers();
    const slow = { run: async (...args: Parameters<typeof AI.run>) => { await db.update(outputs).set({ status: "approved" }).where(eq(outputs.id, draft.id)); return AI.run(...args); } };
    expect((await review(draft, { AI: slow })).body.error.code).toBe("draft_changed");
    expect(await db.select().from(reviewComments)).toEqual([]);
  });

  test("code leaves customers' words and headings alone, and knows a quote with other quotation marks", () => {
    const words = "We were basically drowning in order to survive!";
    expect(codeComments(`“${words}” (Marlow Clinics)`, { theirs: [words] })).toEqual([]);
    expect(codeComments("## Next step\n\nReply with a time that suits you.")).toEqual([]);
    expect(codeComments("We offer synergy.", { avoid: ["synergy"] })).toMatchObject([{ pass: "machine", grade: "should" }]);
    expect(codeComments("Ends Friday. [Your name]")).toMatchObject([{ pass: "buyer", grade: "must", quote: "[Your name]" }]);
    const long = `${"word ".repeat(120)}and in order to stop ${"word ".repeat(120)}end.`;
    for (const one of codeComments(long)) expect(long).toContain(one.quote);
    expect(codeComments(long).some((one) => one.quote.includes("in order to") && one.quote.length < 260)).toBe(true);
    expect(findQuote("It’s **not** a toy, she said.", "It's not a toy")).toBe("It’s **not** a toy");
    expect(findQuote("It is a tool.", "It is a toy.")).toBeNull();
  });
});

describe("what stops a draft", () => {
  test("a claim without a source can't be marked ready by any route, and a sign-off doesn't open it", async () => {
    const draft = await withText(`Clinics cut overtime by 31% with us. ${LEGAL}`);
    expect(draft.stops).toEqual([{ area: "legal", text: LEGAL }]);
    expect((await ready(draft)).body.error.code).toBe("draft_open_claims");
    // An old page still sends how many it saw. That opens nothing any more.
    expect((await send("owner", "POST", at(draft, "/ready"), { ready: true, mark: draft.mark, open: 99 })).status).toBeGreaterThanOrEqual(400);
    const signed = (await signOff(draft)).body;
    expect(signed.signedOff.by).toBe("Test editor");
    expect((await ready(signed)).body.error.code).toBe("draft_open_claims");
    expect((await ready(signed, "owner")).body.error.code).toBe("draft_open_claims");
    for (const as of ["md", "txt"]) expect(((await (await raw("owner", "GET", at(signed, `/export/${as}`))).json()) as any).error.code).toBe("draft_open_claims");
    // Neither can any other changing route of a draft bring it there.
    await send("editor", "POST", at(signed), { title: "Other", text: signed.text, mark: signed.mark, status: "approved" });
    await review(signed, { AI_MONTHLY_LIMIT_USD: "0" });
    expect((await db.select({ status: outputs.status }).from(outputs).where(eq(outputs.id, draft.id)))[0]!.status).toBe("draft");
    expect(await actions("draft")).not.toContain("draft.ready");
  });

  test("a legal, tax, medical or money topic waits for a sign-off, which an edit ends", async () => {
    const draft = await withText(`${CLEAN} ${LEGAL}`);
    expect((await ready(draft)).body.error.code).toBe("draft_needs_sign_off");
    expect((await signOff(draft, "reader")).status).toBe(403);
    const signed = (await signOff(draft, "owner")).body;
    expect(signed.signedOff).toMatchObject({ by: "Test owner" });
    // The same request again changes nothing.
    expect((await signOff(draft, "owner")).body.mark).toBe(signed.mark);
    const open = (await ready(signed)).body;
    expect(open.status).toBe("approved");

    const edited = (await send("editor", "POST", at(draft), { title: "A test", text: `${CLEAN} ${CLEAN} ${LEGAL}`, mark: open.mark })).body;
    expect(edited).toMatchObject({ status: "draft", signedOff: null });
    expect((await ready(edited)).body.error.code).toBe("draft_needs_sign_off");
    // Back to the words that were signed: still a new version, and a new yes.
    const back = (await send("editor", "POST", at(draft), { title: "A test", text: draft.text, mark: edited.mark })).body;
    expect((await ready(back)).body.error.code).toBe("draft_needs_sign_off");
    expect(await actions("draft")).toEqual(["draft.create", "draft.ready", "draft.save", "draft.save", "draft.save", "draft.sign_off"]);
    expect((await signOff(await withText(CLEAN))).body.error.code).toBe("draft_nothing_to_sign");
  });

  test("a sign-off for a text that someone just changed is refused", async () => {
    const draft = await withText(`${CLEAN} ${LEGAL}`);
    await send("owner", "POST", at(draft), { title: "A test", text: `${LEGAL} Really.`, mark: draft.mark });
    expect((await signOff(draft)).body.error.code).toBe("draft_changed");
  });

  test("a topic only the AI saw stops the draft too, until its sentence is gone", async () => {
    const quiet = "You can count that evening as unpaid.";
    const draft = await withText(`${CLEAN} ${quiet}`);
    expect(draft.stops).toEqual([]);
    const { AI } = reader([{ comments: [], topics: [{ area: "legal", quote: quiet }] }], [{ comments: [] }]);
    const checked = (await review(draft, { AI })).body;
    expect(checked.stops).toEqual([{ area: "legal", text: quiet }]);
    expect((await ready(checked)).body.error.code).toBe("draft_needs_sign_off");
    // An edit somewhere else, or a check without AI, doesn't lift it.
    const edited = (await send("editor", "POST", at(draft), { title: "A test", text: `${CLEAN} ${CLEAN} ${quiet}`, mark: checked.mark })).body;
    expect(edited.stops).toHaveLength(1);
    const again = (await review(edited, { AI_MONTHLY_LIMIT_USD: "0" })).body;
    expect(again.stops).toHaveLength(1);
    expect((await send("editor", "POST", at(draft), { title: "A test", text: CLEAN, mark: again.mark })).body.stops).toEqual([]);
  });

  test("each area is found by its words, and a schedule isn't one", () => {
    for (const [area, text] of [["legal", "The law requires it by law."], ["tax", "You can write it off as a business deduction."], ["medical", "It lowers the dose of your medication."], ["money", "Put your savings into index funds."]] as const) expect(findSensitive(text)).toEqual([{ area, text }]);
    for (const text of ["Staff get their shifts by text message.", "The Standard plan is $9 per person per month.", "Clinics fill a sick day in minutes.", "Invest an hour now."]) expect(findSensitive(text)).toEqual([]);
  });
});

describe("the export", () => {
  test("a clean draft goes out as Markdown and as plain text, without anything of ours", async () => {
    const draft = await withText(`## Post\n\n**Texts**\u200B are all that staff need.\n\n- ${CLEAN}`);
    await review(draft, { AI_MONTHLY_LIMIT_USD: "0" });
    const md = await raw("editor", "GET", at(draft, "/export/md")), txt = await raw("editor", "GET", at(draft, "/export/txt"));
    expect(md.headers.get("content-disposition")).toBe('attachment; filename="a-test.md"');
    expect(await md.text()).toBe(`## Post\n\n**Texts** are all that staff need.\n\n- ${CLEAN}\n`);
    expect(await txt.text()).toBe(`Post\n\nTexts are all that staff need.\n\n- ${CLEAN}\n`);
    expect((await raw("reader", "GET", at(draft, "/export/md"))).status).toBe(403);
    expect((await raw("editor", "GET", at(draft, "/export/html"))).status).toBe(404);
    expect(await actions("draft")).toEqual(["draft.create", "draft.export", "draft.export", "draft.review", "draft.save"]);
  });

  test("it is refused while a stop is open or a blank is left", async () => {
    const code = async (text: string) => ((await (await raw("editor", "GET", at(await withText(text), "/export/md"))).json()) as any).error.code;
    expect(await code(`${CLEAN} [Your name]`)).toBe("draft_blanks");
    expect(await code(`${CLEAN} ${LEGAL}`)).toBe("draft_needs_sign_off");
  });
});

const STORY = { title: "The night the phone rang", text: "In 2019 I sat in the parking lot of our first clinic and called eleven people to fill one shift. Nobody picked up." };
const voice = (role: Role, more: object = {}, mark: string | null = null) => send(role, "POST", "/api/write/voice", { about: "Runs the sales team.", how: "Short sentences. Starts in the middle.", avoid: ["synergy"], stories: [STORY], approve: true, mark, ...more });

describe("a voice", () => {
  test("a person saves and approves only their own, and an edit takes the approval back", async () => {
    expect((await voice("reader")).status).toBe(200);
    expect((await voice("editor", { userId: "u-owner", person: "u-owner" })).status).toBeLessThan(500);
    const rows = await db.select().from(voiceProfiles);
    expect(rows.map((row) => row.userId)).not.toContain("u-owner");
    const mine = rows.find((row) => row.userId === "u-reader")!;
    expect(mine.approvedAt).not.toBeNull();
    expect((await voice("reader", { how: "Other", approve: false })).body.error.code).toBe("voice_changed");
    await voice("reader", { how: "Other", approve: false }, String(mine.updatedAt.getTime()));
    expect((await db.select().from(voiceProfiles).where(eq(voiceProfiles.userId, "u-reader")))[0]!.approvedAt).toBeNull();
    expect((await voice("owner", { about: "", how: "", stories: [] })).body.error.code).toBe("voice_empty");
    expect(await actions("voice")).toContain("voice.save");
    await send("reader", "DELETE", "/api/write/voice");
    await send("reader", "DELETE", "/api/write/voice");
    expect((await actions("voice")).filter((action) => action === "voice.delete")).toHaveLength(1);
    await db.delete(user).where(eq(user.id, "u-reader"));
    expect(await db.select().from(voiceProfiles).where(eq(voiceProfiles.userId, "u-reader"))).toEqual([]);
  });

  test("nobody else reads what is in it", async () => {
    await voice("owner");
    const page = (role: Role, name: string) => job.read({ db, env: env as Env, now: NOW, workspace: space, role, page: name, query: {}, personId: `u-${role}` } as Parameters<typeof job.read>[0]);
    const seen = output.parse(await page("editor", "voice"));
    expect(JSON.stringify(seen)).toContain("Test owner");
    expect(JSON.stringify(seen)).not.toMatch(/parking lot|sales team/);
    expect(JSON.stringify(await page("reader", "voice"))).not.toContain("Test owner");
    expect(JSON.stringify(await page("owner", "voice"))).toContain("parking lot");
  });

  test("a draft in a voice gets the stories but not the name, and a made-up story stops it", async () => {
    expect((await start({ voice: "u-owner" })).body.error.code).toBe("voice_closed");
    await voice("owner");
    const sent: Call[] = [];
    const told = "I sat in the parking lot of our first clinic and called eleven people to fill one shift.";
    const invented = "Last spring I met a manager who cried when she saw the new schedule.";
    const AI = { run: async (_model: string, body: Call) => {
      sent.push(structuredClone(body));
      return { choices: [{ message: { content: JSON.stringify({ title: "A story", sections: [{ heading: "Post", text: `${told} ${invented} ${"The phone starts to ring before the coffee is ready. ".repeat(12)}` }, { heading: "Other first lines", text: "The phone rings." }] }) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } };
    } };
    const { status, body } = await start({ how: "ai", voice: "u-owner" }, { AI });
    expect(status).toBe(200);
    const packet = material(sent[0]!);
    expect(packet.voice).toMatchObject({ never_use: ["synergy"], stories: [STORY] });
    expect(JSON.stringify(sent)).not.toContain("Test owner");
    expect(sent[1]!.messages.at(-1)!.content).toContain("Last spring");
    const claim = (text: string) => body.claims.find((one: any) => one.text === text);
    expect(claim(told)).toMatchObject({ why: null, sources: [{ label: `Approved story: ${STORY.title}` }] });
    expect(claim(invented)).toMatchObject({ kind: "story" });
    expect(claim(invented).why).toMatch(/didn't approve/);
    expect((await ready(body)).body.error.code).toBe("draft_open_claims");

    const fine = (await send("editor", "POST", at(body), { title: "A story", text: told, mark: body.mark })).body;
    expect(fine.voice).toEqual({ name: "Test owner", open: true });
    expect((await ready(fine)).status).toBe(200);
    // Once the person takes their yes back, their story backs nothing.
    await send("owner", "DELETE", "/api/write/voice");
    const later = (await send("editor", "GET", at(body))).body;
    expect(later.voice.open).toBe(false);
    expect(later.claims.find((one: any) => one.text === told).why).not.toBeNull();
  });

  test("what counts as a story, and what backs one", () => {
    for (const text of ["I met a manager in Ohio.", "When I was a nurse, nights were long.", "She told me the phone never stops.", "We've lost whole weekends to this."]) expect(tellsStory(text)).toBe(true);
    for (const text of ["You build the schedule on Friday.", "I think plans should be simple.", "We text each person.", "Staff called in sick."]) expect(tellsStory(text)).toBe(false);
    expect(storyBehind("I called eleven people to fill one shift.", [STORY])).toEqual(STORY);
    expect(storyBehind("I called forty people to fill one shift.", [STORY])).toBeNull();
    expect(storyBehind("I met a manager who cried.", [STORY])).toBeNull();
  });
});

const topicsPage = async (role: Role = "editor"): Promise<Topics> => output.parse(await job.read({ db, env: env as Env, now: NOW, workspace: space, role, page: "topics", query: {}, personId: `u-${role}` } as Parameters<typeof job.read>[0])) as Topics;
const topic = (more: object = {}) => ({ title: "How to plan nights fairly", brief: "For office managers.", status: "idea", ownerId: null, dueOn: null, mark: null, ...more });
const saveTopic = (id: string, more: object = {}, role: Role = "editor") => send(role, "POST", `/api/write/topics/${id}`, topic(more));

describe("topics", () => {
  test("ideas come from search and from approved buyers' questions, and a dropped one never comes back", async () => {
    const page = await topicsPage();
    expect(page.search!.ideas.length).toBeGreaterThan(0);
    expect(page.questions.ideas.length).toBeGreaterThan(0);
    // A question whose answer is only a note for the team isn't here.
    const inside = await db.select().from(facts).where(eq(facts.type, "buyer_question"));
    for (const fact of inside.filter((one) => !one.sayLine || one.audience === "internal")) expect(JSON.stringify(page)).not.toContain(fact.key);

    const idea = page.search!.ideas[0]!, id = newId();
    const drop = () => send("editor", "POST", `/api/write/topics/${id}/idea`, { origin: idea.origin, ref: idea.ref, to: "dropped" });
    expect([(await drop()).status, (await drop()).status]).toEqual([200, 200]);
    expect(await actions("topic")).toEqual(["topic.drop"]);
    const later = await topicsPage();
    expect(later.search!.ideas.map((one) => one.ref)).not.toContain(idea.ref);
    expect(later.topics).toMatchObject([{ status: "dropped", title: idea.title }]);
    // Nor as someone's own idea with the words in another order.
    expect((await saveTopic(newId(), { title: idea.title.split(" ").reverse().join(" ") })).body.error.code).toBe("topic_known");
    expect((await send("editor", "POST", `/api/write/topics/${newId()}/idea`, { origin: "search", ref: "made up by the page", to: "idea" })).status).toBe(404);
  });

  test("two people can't overwrite each other, and saving twice is one line in the log", async () => {
    const id = newId();
    await saveTopic(id);
    await saveTopic(id);
    const [row] = (await topicsPage()).topics;
    expect(await actions("topic")).toEqual(["topic.add"]);
    expect((await saveTopic(id, { title: "A better title", dueOn: "2027-03-01", status: "planned", ownerId: "u-owner", mark: row!.mark })).status).toBe(200);
    expect((await saveTopic(id, { title: "Mine", mark: row!.mark }, "owner")).body.error.code).toBe("topic_changed");
    expect((await topicsPage()).topics[0]).toMatchObject({ title: "A better title", late: true, owner: { name: "Test owner" } });
    expect((await saveTopic(newId(), { title: "Other words", ownerId: "u-reader" })).body.error.code).toBe("topic_owner");
    expect((await saveTopic(newId(), { title: "Not for me" }, "reader")).status).toBe(403);
    await send("editor", "DELETE", `/api/write/topics/${id}`);
    expect((await topicsPage()).topics).toEqual([]);
  });

  test("a page that seems to say it already is named, by its words alone", () => {
    const pages = [{ title: "How to plan night shifts", url: "https://quillmere.example/blog/plan-night-shifts", stems: new Set(["plan", "night", "shift"]) }];
    expect(repeatOf("Plan your night shifts", pages)?.url).toContain("plan-night");
    expect(repeatOf("Handling a sick day", pages)).toBeNull();
  });

  test("one topic starts one draft, the two are linked, and a note for the team stays out of the prompt", async () => {
    const [secret] = await db.select().from(facts).where(and(eq(facts.audience, "internal"), eq(facts.status, "approved"))).limit(1);
    const id = newId();
    await saveTopic(id, { brief: `For office managers. ${secret!.statement}` });
    const sent: Call[] = [];
    const AI = { run: async (_model: string, body: Call) => { sent.push(structuredClone(body)); return { choices: [{ message: { content: JSON.stringify({ title: "Nights", sections: [{ heading: "Post", text: "The phone starts to ring before the coffee is ready. ".repeat(12) }, { heading: "Other first lines", text: "The phone rings." }] }) }, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } }; } };
    const { body } = await start({ how: "ai", topic: id }, { AI });
    expect(body.topic).toEqual({ id, title: "How to plan nights fairly" });
    expect(JSON.stringify(sent)).toContain("How to plan nights fairly");
    expect(JSON.stringify(sent)).not.toContain(secret!.statement);
    expect(body.notes.join(" ")).toMatch(/internal/);
    expect((await topicsPage()).topics[0]).toMatchObject({ status: "writing", draft: { id: body.id } });
    expect((await start({ topic: id })).body.error.code).toBe("topic_taken");
    // The draft can go without the topic.
    await send("editor", "DELETE", at(body));
    expect((await topicsPage()).topics[0]!.draft).toBeNull();
  });

  test("a buyer's question whose answer isn't public any more starts no draft", async () => {
    const idea = (await topicsPage()).questions.ideas[0]!, id = newId();
    await send("editor", "POST", `/api/write/topics/${id}/idea`, { origin: "question", ref: idea.ref, to: "idea" });
    await db.update(facts).set({ audience: "internal" }).where(eq(facts.key, idea.ref));
    expect((await start({ topic: id })).body.error.code).toBe("topic_question_gone");
    const [row] = (await topicsPage()).topics;
    await saveTopic(id, { title: "Getting going without an IT team", mark: row!.mark });
    expect((await start({ topic: id })).status).toBe(200);
  });

  test("readers have no such page, and nobody gets in without signing in", async () => {
    await saveTopic(newId());
    for (const [method, path, body] of [["DELETE", "/api/write/topics/x-0000001", undefined], ["POST", "/api/write/topics/x-0000001/idea", { origin: "search", ref: "x", to: "idea" }]] as const) {
      expect((await send("reader", method, path, body)).status).toBe(403);
      expect((await send(null, method, path, body)).status).toBe(401);
    }
    expect((await db.select().from(topics).where(isNotNull(topics.fingerprint)))).toHaveLength(1);
  });
});
