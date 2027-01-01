import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, test } from "vitest";
import { TryAgain } from "../connectors/types.ts";
import { API } from "../core/contract.ts";
import { AppError } from "../core/errors.ts";
import { attempts, auditEvents, calls, companies, findings, outputs, people, quotes, reasons, sharedLinks, sources, user, utterances, workspace } from "../db/schema.ts";
import { reviewsForMorning } from "./digest.ts";
import { makeMask } from "./mask.ts";
import { loadReview, type Loaded } from "./store.ts";
import { makeCall } from "./test-calls.ts";
import { addSample, db, makeWeek } from "./test-kit.ts";

beforeEach(async () => {
  await addSample();
  await db.insert(user).values((["owner", "editor", "reader"] as const).map((role) => ({ id: `person-${role}`, name: `Maya ${role}`, email: `${role}@quillmere.example`, role })));
});
const approved = async (week: number): Promise<Loaded> => {
  const review = await makeWeek(week);
  expect((await makeCall("owner", API.approveReview, { id: review.id }, { rev: 0 })).status).toBe(200);
  return (await loadReview(db, review.id))!;
};
const share = async (id: string, showNames = false, role: "owner" | "editor" = "owner") => {
  const { status, body } = await makeCall(role, API.shareReview, { id }, { showNames });
  return { status, body, token: ((body.url ?? "") as string).split("#")[1] ?? "" };
};
const open = (token: string) => makeCall(null, API.sharedReview, {}, { token });

describe("a private link", () => {
  test("opens one approved review without an account, saves only a fingerprint, runs out and can be ended", async () => {
    const { id } = await approved(26);
    const { body, token } = await share(id, false, "editor");
    expect(body.url).toMatch(/^https:\/\/hub\.example\/shared#.{20,}$/);
    const [row] = await db.select().from(sharedLinks);
    expect(row!.tokenHash).not.toContain(token);
    expect(row).toMatchObject({ showNames: false, revokedAt: null });
    expect(Math.round((row!.expiresAt.getTime() - Date.now()) / 86_400_000)).toBe(14);
    const seen = await open(token);
    expect(seen).toMatchObject({ status: 200, body: { workspaceName: "Harbor Lane Software", week: "Mar 1 to Mar 7, 2027", namesHidden: true } });
    for (const word of ['"work"', '"rev"', "smp_", "person-", '"id":"review']) expect(JSON.stringify(seen.body)).not.toContain(word);
    expect(JSON.stringify(await db.select().from(auditEvents))).not.toContain(token);

    expect((await open("x".repeat(43))).body.error.code).toBe("review_link_dead");
    await db.update(sharedLinks).set({ expiresAt: new Date(Date.now() - 1) });
    expect((await open(token)).body.error.code).toBe("review_link_dead");
    await db.update(sharedLinks).set({ expiresAt: new Date(Date.now() + 60_000) });
    expect((await open(token)).status).toBe(200);
    expect((await makeCall("editor", API.endReviewLink, { id: row!.id })).status).toBe(200);
    expect((await open(token)).body.error.code).toBe("review_link_dead");
    expect((await makeCall("editor", API.endReviewLink, { id: row!.id })).status).toBe(404);
  });

  test("guessing is slowed down", async () => {
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await open(`guess-number-${String(i).padStart(10, "0")}`)).status;
    expect(last).toBe(429);
    expect(JSON.stringify(await db.select().from(attempts))).not.toContain("guess");
  });

  test("only an owner can show names", async () => {
    const { id } = await approved(22);
    expect((await share(id, true, "editor")).body.error.code).toBe("review_names_owner");
    await db.update(quotes).set({ approvedForUse: true });
    const { body } = await open((await share(id, true)).token);
    expect(body.namesHidden).toBe(false);
    expect(JSON.stringify(body)).toContain("Ashkowick Family Clinic");
  });

  test("quotes stay in unless they are cleared, and names are hidden in all of it", async () => {
    // Names in every place a customer can be named: deals, quotes, a logged change, a campaign, a sentence of our own.
    await db.update(quotes).set({ text: "At Ashkowick we like it. Write to dana@ashkowick.example or see ashkowick.example/plan. RUSKVINGROVE does too, says Dana Whitlock." }).where(eq(quotes.id, (await db.select({ id: quotes.id }).from(quotes).where(eq(quotes.companyId, "smp_company_0001")))[0]!.id));
    await db.insert(people).values({ id: "smp_px", sourceId: "smp_source", externalId: "px", companyId: "smp_company_0001", name: "Dana Whitlock" });
    const review = await approved(22);
    // An editor's own words can name a customer too.
    await db.update(outputs).set({ bodyJson: { ...review.body, summary: "Talk to Ashkowick Family Clinic and to Whitlock about {{f1}}." } });
    const { token } = await share(review.id);
    const closed = await open(token);
    const saidOf = (body: any) => body.findings[0].reasons.find((reason: any) => reason.grade === "said");
    expect(saidOf(closed.body)).toMatchObject({ quotes: [], hidden: 2 });
    await db.update(quotes).set({ approvedForUse: true });
    const { body } = await open(token);
    const text = JSON.stringify(body);
    for (const name of [/ashkowick/i, /ruskvingrove/i, /istrendale/i, /whitlock/i, /@/, /\.example/]) expect(text).not.toMatch(name);
    expect(saidOf(body).quotes.map((quote: any) => quote.company).sort()).toEqual(["Customer 1", "Customer 2"]);
    expect(body.findings[0].splits.find((split: any) => split.by === "deal").rows.map((row: any) => row.label)).toEqual(["Deal 1", "Deal 2", "Deal 3"]);
    expect(body.summary.map((part: any) => part.text).join("")).toBe("Talk to a customer and to someone about $160,000.");
  });

  test("a customer's name in a campaign or in a logged change is hidden", async () => {
    await db.insert(companies).values({ id: "k", sourceId: "smp_source", externalId: "k", name: "Kettleford & Sons, Inc.", segment: "x" });
    const review = await makeWeek(21);
    const swap = (value: unknown) => JSON.parse(JSON.stringify(value).replaceAll("linkedin-clinic-managers", "abm-KETTLEFORD-2027").replaceAll("clinic managers", "Kettleford and Sons event"));
    await db.update(outputs).set({ bodyJson: swap(review.body) });
    for (const row of await db.select().from(findings)) await db.update(findings).set({ contributorsJson: swap(row.contributorsJson) }).where(eq(findings.id, row.id));
    for (const row of await db.select().from(reasons)) await db.update(reasons).set({ statementJson: swap(row.statementJson) }).where(eq(reasons.id, row.id));
    await makeCall("owner", API.approveReview, { id: review.id }, { rev: 0 });
    const text = JSON.stringify((await open((await share(review.id)).token)).body);
    expect(text).not.toMatch(/kettleford/i);
    expect(text).toContain("LinkedIn: a customer");
  });
});

describe("hiding names", () => {
  const hide = async (names: string[], text: string, more: { people?: string[]; kept?: string[]; domain?: string } = {}) => {
    await db.delete(people);
    await db.insert(companies).values(names.map((name, i) => ({ id: `c${i}`, sourceId: "smp_source", externalId: `c${i}`, name, domain: i === 0 ? more.domain ?? null : null })));
    if (more.people) await db.insert(people).values(more.people.map((name, i) => ({ id: `p${i}`, sourceId: "smp_source", externalId: `p${i}`, name })));
    return (await makeMask(db, [text], more.kept ?? []))(text);
  };
  test.each([
    ["capitals and marks", ["Orlinda-Vale Dental"], "ORLINDA VALE DENTAL's budget and orlindavaledental too", "a customer budget and a customer too"],
    ["accents", ["Café Süderholm"], "cafe suderholm, CAFÉ SÜDERHOLM and Su\u0308derholm", "a customer, a customer and a customer"],
    ["other alphabets", ["Ромашкина"], "We met РОМАШКИНА", "We met a customer"],
    ["one telling word", ["The Quennebec Group"], "The Quennebec renewal and the group plan", "a customer renewal and the group plan"],
    ["ordinary words stay", ["Price Partners", "Family Health Center"], "The price is fine for a family, says Price Partners.", "The price is fine for a family, says a customer."],
    ["not inside another word", ["Arvo"], "Arvo likes marvolous Arvos", "a customer likes marvolous Arvos"],
    ["signs with a meaning in a pattern", ["(A+B)* Zorvane"], "A+B Zorvane called", "a customer called"],
  ])("%s", async (_what, names, text, wanted) => { expect(await hide(names, text)).toBe(wanted); });
  test("people, addresses and a company's web address go, and competitors stay", async () => {
    expect(await hide(["Tindrelle Care", "Brindlecrew"], "Ada Lorimer (Lorimer!) of tindrelle.example, ada@tindrelle.example, compared Brindlecrew. See https://tindrelle.example/a?b=1", { people: ["Ada Lorimer"], kept: ["Brindlecrew"], domain: "tindrelle.example" }))
      .toBe("someone (someone!) of [address], [address] compared Brindlecrew. See [address]");
  });
});

describe("Slack", () => {
  const connect = () => db.insert(sources).values({ id: "slack", kind: "slack", route: "direct", label: "Slack", status: "connected", allowedActions: ["post"] });
  test("the switch needs a connected Slack", async () => {
    expect((await makeCall("owner", API.reviewToSlack, {}, { on: true })).body.error.code).toBe("review_no_slack");
    await connect();
    expect((await makeCall("owner", API.reviewToSlack, {}, { on: true })).status).toBe(200);
    expect((await makeCall("owner", API.reviewToSlack, {}, { on: false })).status).toBe(200);
  });

  test("an approval sends it once, without names, quotes or deals", async () => {
    await connect();
    await db.update(workspace).set({ reviewToSlack: true });
    const posts: string[] = [];
    const post = async (_context: unknown, text: string) => { posts.push(text); return true; };
    const { id } = await makeWeek(22);
    for (let i = 0; i < 2; i++) expect((await makeCall("owner", API.approveReview, { id }, { rev: 0 }, post)).body).toEqual({ ok: true, slack: i === 0 ? "sent" : "off" });
    expect((await makeCall("owner", API.sendReview, { id }, undefined, post)).body.slack).toBe("off");
    expect(posts).toHaveLength(1);
    expect(posts[0]).toBe([
      "Weekly review, Feb 1 to Feb 7, 2027", "These are made-up numbers from the sample company.", "Value of pushed deals came in at $160,000, $140,600 above the usual $19,400.",
      "• Value of pushed deals: $160,000, $140,600 (725%) above the usual $19,400", `Read it all: https://hub.example/m/weekly-review?review=${id}`,
    ].join("\n"));
  });

  test.each([["failed", () => new AppError("tool_refused")], ["unsure", () => new TryAgain("tool_timeout")]] as const)("when it is %s, the approval stays and a person can send it again", async (state, error) => {
    await connect();
    await db.update(workspace).set({ reviewToSlack: true });
    const { id } = await makeWeek(26);
    expect((await makeCall("owner", API.approveReview, { id }, { rev: 0 }, async () => { throw error(); })).body).toEqual({ ok: true, slack: state });
    expect(await loadReview(db, id)).toMatchObject({ status: "approved", body: { slack: { state } } });
    expect((await makeCall("editor", API.sendReview, { id }, undefined, async () => true)).body.slack).toBe("sent");
  });

  test("with the morning message on, an approval waits for it, and a person can still send it now", async () => {
    await connect();
    await db.update(workspace).set({ reviewToSlack: true, morningNote: true });
    const { id } = await makeWeek(26);
    await db.update(outputs).set({ bodyJson: sql`json_set(${outputs.bodyJson}, '$.sample', json('false'))` });
    const texts: string[] = [];
    const post = async (_: unknown, text: string) => { texts.push(text); return true; };
    expect((await makeCall("owner", API.approveReview, { id }, { rev: 0 }, post)).body.slack).toBe("morning");
    expect(texts).toEqual([]);
    expect(await reviewsForMorning(db, new Date())).toMatchObject([{ id }]);
    expect((await makeCall("owner", API.sendReview, { id }, undefined, post)).body.slack).toBe("sent");
    expect(texts).toHaveLength(1);
    expect(await reviewsForMorning(db, new Date())).toEqual([]);
  });

  test("two at the same moment send one note, and with the switch off none goes out", async () => {
    await connect();
    const { id } = await makeWeek(26);
    let sent = 0;
    const post = async () => { sent++; return true; };
    expect((await makeCall("owner", API.approveReview, { id }, { rev: 0 }, post)).body.slack).toBe("off");
    expect((await makeCall("owner", API.sendReview, { id }, undefined, post)).status).toBe(409);
    await db.update(workspace).set({ reviewToSlack: true });
    await Promise.all([1, 2, 3].map(() => makeCall("owner", API.sendReview, { id }, undefined, post)));
    expect(sent).toBe(1);
  });
});

test("someone who is known only from a call is hidden too", async () => {
  await db.insert(sources).values({ id: "rec", kind: "fireflies", route: "direct", label: "Fireflies", status: "connected", allowedActions: [] });
  await db.insert(calls).values({ id: "k", sourceId: "rec", externalId: "k", title: "t", startedAt: new Date(), consentConfirmed: true });
  await db.insert(utterances).values({ id: "k1", callId: "k", position: 1, speakerRef: "Odalys Vantrell", isCustomer: true, text: "Hello." });
  const text = "Odalys Vantrell told us so.";
  expect((await makeMask(db, [text], []))(text)).toBe("someone told us so.");
});
