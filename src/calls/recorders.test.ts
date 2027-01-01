// Every tool that brings calls, side by side: the same made-up call has to end
// up as the same words and the same quotes, and nothing comes in without consent.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { openConnector, openSettings, TOOLS } from "../connectors/index.ts";
import { answerWith, json, type Sent } from "../connectors/test-helpers.ts";
import type { ToolKind } from "../connectors/types.ts";
import { tidyZoomKey } from "../connectors/zoom/key.ts";
import * as schema from "../db/schema.ts";
import { addWorkspace, db } from "../ops/test-helpers.ts";
import { addSource, count, later, runOf, sourceOf, sync, TUESDAY } from "../sync/test-kit.ts";
import { readCalls } from "../voices/read.ts";
import { pretendMeaning } from "../voices/test-kit.ts";
import { withdrawConsent } from "./consent.ts";

const START = "2027-01-11T16:00:00.000Z", END = "2027-01-11T16:30:00.000Z", TITLE = "Shift planning";
const MAYA = { name: "Maya Ortiz", email: "maya@harborlane.example" }, BRAM = { name: "Bram Tallowell", email: "bram@larkhollow.example" };
const SAID = [
  { who: MAYA, at: 0, text: "How do you plan your shifts at the moment, and who does it?" },
  { who: BRAM, at: 6, text: "We lose two days every week to a spreadsheet, and nobody trusts it." },
  { who: MAYA, at: 15, text: "I'll send you a summary by Friday." },
  { who: BRAM, at: 1798, text: "Good, because the price of our old tool went up again." },
];
const clock = (seconds: number) => new Date(seconds * 1000).toISOString().slice(11, 19);
const at = (seconds: number) => new Date(Date.parse(START) + seconds * 1000).toISOString();
const ZOOM_FILE = "https://us02web.zoom.us/rec/meeting/transcript/download/made-up";

/** How each tool tells of that one call. A new tool for calls has to be added here. */
const TELLS: Partial<Record<ToolKind, { key: string; answer: (sent: Sent) => Response }>> = {
  fireflies: { key: "made-up-key", answer: ({ body }) => json({ data: { transcripts: body.variables.skip ? [] : [{
    id: "one", title: TITLE, date: Date.parse(START), duration: 30, is_live: false, organizer_email: MAYA.email, participants: [MAYA.email, BRAM.email], workspace_users: [MAYA.email],
    meeting_attendees: [{ displayName: BRAM.name, email: BRAM.email, name: null }], sentences: SAID.map(({ who, at: start_time, text }) => ({ speaker_name: who.name, text, start_time })),
  }] } }) },
  fathom: { key: "made-up-key", answer: () => json({ next_cursor: null, items: [{
    recording_id: 1, title: TITLE, meeting_title: TITLE, created_at: END, recording_start_time: START, recording_end_time: END, calendar_invitees_domains_type: "one_or_more_external", recorded_by: MAYA,
    calendar_invitees: [{ ...BRAM, is_external: true, matched_speaker_display_name: BRAM.name }], transcript: SAID.map(({ who, at: second, text }) => ({ speaker: { display_name: who.name, matched_calendar_invitee_email: null }, text, timestamp: clock(second) })),
  }] }) },
  zoom: { key: tidyZoomKey("made-up-secret", "made-up-account", "made-up-client"), answer: ({ path, url }) => {
    if (path === "/oauth/token") return json({ access_token: "made-up-token" });
    if (path.endsWith("/meeting_summaries")) return json({ summaries: Date.parse(url.searchParams.get("to")!) > Date.parse(START) && Date.parse(url.searchParams.get("from")!) <= Date.parse(START) ? [{ meeting_uuid: "made+up/Meeting==", meeting_topic: TITLE, meeting_host_email: MAYA.email, meeting_start_time: START, meeting_end_time: END }] : [] });
    if (path.endsWith("/participants")) return json({ participants: [{ name: MAYA.name, user_email: MAYA.email, internal_user: true }, { name: BRAM.name, user_email: BRAM.email, internal_user: false }] });
    if (path.endsWith("/transcript")) return json({ can_download: true, download_url: ZOOM_FILE });
    return new Response(`WEBVTT\n\n${SAID.map(({ who, at: second, text }, i) => `${i + 1}\n${clock(second)}.000 --> ${clock(second + 2)}.000\n${who.name}: ${text}\n`).join("\n")}`);
  } },
  granola: { key: "made-up-key", answer: ({ path }) => {
    const one = { id: "not_00000000000001", title: TITLE, owner: MAYA, created_at: END, deleted_at: null };
    return path === "/v1/notes" ? json({ notes: [one], hasMore: false, cursor: null }) : json({ ...one, calendar_event: null, attendees: [MAYA, BRAM],
      transcript: SAID.map(({ who, at: second, text }) => ({ speaker: { source: "speaker", attribution: who === MAYA ? "me" : "them", ...(who === BRAM && { name: BRAM.name }) }, text, start_time: at(second), end_time: at(second + 2) })) });
  } },
};
const recorders = Object.values(TOOLS).filter(({ objects }) => objects.includes("calls")).map(({ kind }) => kind);
const real = { open: openConnector as never, reads: [] as never };
const connect = (kind: ToolKind) => addSource("rec", { kind, label: TOOLS[kind].title }, { key: TELLS[kind]!.key });

afterEach(() => void vi.restoreAllMocks());
beforeEach(async () => {
  await addWorkspace({ timeZone: "America/New_York", callsConsentAt: TUESDAY, callsConsentBy: "u" });
  await db.insert(schema.user).values({ id: "u", name: MAYA.name, email: MAYA.email, role: "owner" });
  await addSource("crm");
  await db.insert(schema.companies).values({ id: "lark", sourceId: "crm", externalId: "1", name: "Larkhollow", domain: "larkhollow.example" });
});

describe.each(recorders)("calls from %s", (kind) => {
  test("the same call gives the same words and the same quotes", async () => {
    await connect(kind);
    const sent = answerWith(TELLS[kind]!.answer);
    expect(await sync(real, { id: "rec" })).toMatchObject({ status: "ok" });
    expect(await db.select().from(schema.calls)).toMatchObject([{ title: TITLE, startedAt: new Date(START), minutes: 30, companyId: "lark", consentConfirmed: true, readState: "waiting", fileKey: null }]);
    expect((await db.select().from(schema.utterances).orderBy(schema.utterances.position)).map(({ speakerRef, isCustomer, startSecond, text }) => ({ speakerRef, isCustomer, startSecond, text })))
      .toEqual(SAID.map(({ who, at: startSecond, text }) => ({ speakerRef: who.name, isCustomer: who === BRAM, startSecond, text })));

    // A stand-in for the AI, which points at what the customer said.
    const ask = async (_ctx: unknown, request: { material: unknown; schema: { parse: (value: unknown) => unknown } }) =>
      request.schema.parse({ points: (request.material as { lines: { n: number; text: string }[] }).lines.filter(({ text }) => /spreadsheet|price/.test(text)).map(({ n, text }) => ({ topic: text.includes("price") ? "price" : "reason to buy", lines: [n], summary: "They said something about it." })) });
    await readCalls({ env: pretendMeaning().env, db, workspace: { timeZone: "America/New_York" }, now: TUESDAY, recipe: "Pick good quotes.", ask: ask as never }, { most: 5, seconds: 60, again: false });
    expect((await db.select().from(schema.quotes).orderBy(schema.quotes.startSecond)).map(({ topic, text, companyId, startSecond, saidOn }) => ({ topic, text, companyId, startSecond, saidOn }))).toEqual([
      { topic: "reason to buy", text: SAID[1]!.text, companyId: "lark", startSecond: 6, saidOn: "2027-01-11" },
      { topic: "price", text: SAID[3]!.text, companyId: "lark", startSecond: 1798, saidOn: "2027-01-11" },
    ]);

    // The next night brings nothing twice, and no request ever asked for sound or pictures.
    await sync(real, { id: "rec", now: later(1) });
    expect([await count("calls"), await count("utterances")]).toEqual([1, 4]);
    expect(JSON.stringify(sent.map(({ url, body }) => [url.href, body]))).not.toMatch(/audio|video|media|recordings|\/rec\/(?!meeting\/transcript)/i);
  });

  test("without confirmed consent, nothing is asked and nothing comes in", async () => {
    await connect(kind);
    await db.update(schema.workspace).set({ callsConsentAt: null });
    const sent = answerWith(TELLS[kind]!.answer);
    const ran = await sync(real, { id: "rec" });
    expect(ran.status).toBe("failed");
    expect((await runOf(ran.runId)).errorPlain).toContain("nobody has confirmed that everyone on your calls is told and agrees");
    expect([sent, await count("calls"), await count("utterances")]).toEqual([[], 0, 0]);
  });

  test("consent taken back while it reads stops the page, disconnects the tool and forgets its key", async () => {
    await connect(kind);
    const ctx = { env, db, actor: { id: "u" } as never, ipHash: "x" };
    let withdrawn = false;
    answerWith(async (sent) => { if (!withdrawn) { withdrawn = true; await withdrawConsent(ctx); } return TELLS[kind]!.answer(sent); });
    expect(await sync(real, { id: "rec" }).then(({ status }) => status, () => "thrown")).not.toBe("ok");
    expect([await count("calls"), await count("utterances")]).toEqual([0, 0]);
    const source = await sourceOf("rec");
    expect([source.status, (await openSettings(env, source)).key]).toEqual(["disconnected", undefined]);
  });
});
