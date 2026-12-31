import { afterEach, describe, expect, test, vi } from "vitest";
import { openConnector } from "../index.ts";
import { answerWith, context, json, source, timeOut } from "../test-helpers.ts";
import { ACTIVITY_KINDS, MissingRight, type ActivityKind, type OwnerRecord, type Page } from "../types.ts";

afterEach(() => void vi.restoreAllMocks());

const open = async () => openConnector(context, await source("hubspot", "direct", { key: "pat-na1-made-up" }));
const PATHS: Record<ActivityKind, string> = { email: "emails", call: "calls", meeting: "meetings", note: "notes", task: "tasks" };
const FROM = "2026-07-06";
const AT = "2026-12-01T10:00:00Z";
type Found = { id: string; properties: Record<string, string | null> };
type Asked = { filterGroups: { filters: { propertyName: string; operator: string; value: string }[] }[]; sorts: object[]; properties: string[]; limit: number };

/** Answers like HubSpot: a search by rising ID, and links in a second request. */
function hubspot(all: Found[], links: Partial<Record<"companies" | "deals" | "contacts", { from: string; to: [id: number, label?: string][] }[]>> = {}) {
  return answerWith((sent) => {
    const body = JSON.parse(String(sent.init.body));
    if (sent.path.endsWith("/search")) {
      const after = (body as Asked).filterGroups[0]!.filters.find((one) => one.propertyName === "hs_object_id")?.value ?? "0";
      const rest = all.filter(({ id }) => BigInt(id) > BigInt(after));
      return json({ total: rest.length, results: rest.slice(0, body.limit) });
    }
    const [, , , , , to] = sent.path.split("/") as [string, string, string, string, string, "companies" | "deals" | "contacts"];
    const without = (body as unknown as { inputs: { id: string }[] }).inputs.filter(({ id }) => !links[to]?.some(({ from }) => from === id));
    const errors = without.map(({ id }) => ({ status: "error", category: "OBJECT_NOT_FOUND", subCategory: "crm.associations.NO_ASSOCIATIONS_FOUND", message: `No ${to} is associated with ${id}.` }));
    return json({ status: "COMPLETE", ...(errors.length > 0 && { errors, numErrors: errors.length }), results: (links[to] ?? []).map((one) => ({ from: { id: one.from }, to: one.to.map(([toObjectId, label]) => ({ toObjectId, associationTypes: [{ category: "HUBSPOT_DEFINED", typeId: 1, label: label ?? null }] })) })) }, errors.length > 0 ? 207 : 200);
  });
}
const read = async (kind: ActivityKind, position: string | null = null, since: string | null = null) => (await open()).read(`activity_${kind}.page`, { position, from: FROM, since });

describe("activity from HubSpot", () => {
  test("is only a header: no request asks for a text, and one that came anyway is not kept", async () => {
    const planted = Object.fromEntries(["hs_email_text", "hs_email_html", "hs_call_body", "hs_meeting_body", "hs_internal_meeting_notes", "hs_note_body", "hs_task_body", "hs_body_preview"].map((name) => [name, "PLANTED text"]));
    for (const kind of ACTIVITY_KINDS) {
      const sent = hubspot([{ id: "5", properties: { hs_timestamp: AT, ...planted } }]);
      const page = await read(kind);
      expect(page).toMatchObject({ skipped: [], next: null, records: [{ externalId: `${kind}:5`, kind, happenedAt: "2026-12-01T10:00:00.000Z", subject: null }] });
      expect(JSON.stringify(page)).not.toContain("PLANTED");
      expect(sent.map(({ path }) => path)).toEqual([`/crm/objects/2026-09/${PATHS[kind]}/search`, ...["companies", "deals", "contacts"].map((to) => `/crm/associations/2026-09/${PATHS[kind]}/${to}/batch/read`)]);
      const { properties } = JSON.parse(String(sent[0]!.init.body)) as Asked;
      // The whole list. A new field needs a decision, and this line.
      expect(properties).toEqual(["hs_timestamp", "hubspot_owner_id", ...{
        email: ["hs_email_direction", "hs_email_subject"], call: ["hs_call_direction", "hs_call_disposition", "hs_call_title"], meeting: ["hs_meeting_title", "hs_meeting_outcome"], note: [], task: ["hs_task_subject", "hs_task_status"],
      }[kind]]);
      expect(properties.filter((name) => /body|html|text|notes|preview|transcript|headers|attachment|location|recording/.test(name))).toEqual([]);
    }
  });

  test("keeps who, when, which way and how it ended", async () => {
    const one = async (kind: ActivityKind, properties: Record<string, string | null>) => {
      hubspot([{ id: "5", properties: { hs_timestamp: AT, hubspot_owner_id: "55", ...properties } }], { companies: [{ from: "5", to: [[31], [30, "Primary"]] }], deals: [{ from: "5", to: [[8]] }], contacts: [{ from: "5", to: [[71], [72]] }] });
      return (await read(kind)).records[0]!;
    };
    expect(await one("email", { hs_email_direction: "EMAIL", hs_email_subject: " Your  trial " })).toEqual({
      externalId: "email:5", kind: "email", direction: "out", happenedAt: "2026-12-01T10:00:00.000Z", ownerExternalId: "55", companyExternalId: "30", dealExternalId: "8", contactExternalIds: ["71", "72"], outcome: null, subject: expect.stringMatching(/^Your +trial$/),
    });
    expect(await one("email", { hs_email_direction: "INCOMING_EMAIL" })).toMatchObject({ direction: "in" });
    expect(await one("call", { hs_call_direction: "OUTBOUND", hs_call_disposition: "73a0d17f-1163-4015-bdd5-ec830791da20", hs_call_title: "First try" })).toMatchObject({ direction: "out", outcome: "No answer", subject: "First try" });
    expect(await one("call", { hs_call_direction: "INBOUND", hs_call_disposition: "00000000-0000-4000-8000-000000000001" })).toMatchObject({ direction: "in", outcome: "Other" });
    expect(await one("meeting", { hs_meeting_title: "Demo", hs_meeting_outcome: "NO_SHOW" })).toMatchObject({ direction: null, outcome: "No show", subject: "Demo" });
    expect(await one("note", {})).toMatchObject({ direction: null, outcome: null, subject: null });
    expect(await one("task", { hs_task_subject: "Send the offer", hs_task_status: "COMPLETED" })).toMatchObject({ outcome: "Completed", subject: "Send the offer" });
  });

  test("some without a deal keep the links of the others, and any other error stops the read", async () => {
    hubspot([{ id: "5", properties: { hs_timestamp: AT } }, { id: "6", properties: { hs_timestamp: AT } }], { companies: [{ from: "6", to: [[31]] }] });
    expect((await read("call")).records.map((one) => [one.externalId, one.companyExternalId, one.dealExternalId, one.contactExternalIds])).toEqual([["call:5", null, null, []], ["call:6", "31", null, []]]);
    const partly = { results: [{ id: "5", properties: { hs_timestamp: AT } }], errors: [{ subCategory: null, message: "PLANTED" }] };
    answerWith((sent) => (sent.path.endsWith("/search") ? json(partly) : json({ status: "COMPLETE", results: [], errors: partly.errors }, 207)));
    await expect(read("call")).rejects.toMatchObject({ code: "tool_bad_answer" });
    // Everywhere else such an answer is still a refusal.
    answerWith(() => json(partly, 207));
    await expect(read("call")).rejects.toMatchObject({ code: "tool_refused" });
  });

  test("goes on by ID, so there is no end at 10,000, and asks only for what changed", async () => {
    const all = Array.from({ length: 450 }, (_, i) => ({ id: String(9_007_199_254_740_990n + BigInt(i)), properties: { hs_timestamp: AT } }));
    const sent = hubspot(all);
    const seen: string[] = [];
    for (let position: string | null = null; ;) {
      const page = await read("call", position, "2026-12-01T00:00:00.000Z");
      seen.push(...page.records.map((one) => one.externalId));
      if (page.next === null) break;
      position = page.next;
    }
    expect(seen).toEqual(all.map(({ id }) => `call:${id}`));
    const searches = sent.filter(({ path }) => path.endsWith("/search")).map(({ init }) => JSON.parse(String(init.body)) as Asked);
    expect(searches).toHaveLength(3);
    const first = [{ propertyName: "hs_timestamp", operator: "GTE", value: String(Date.parse(FROM)) }, { propertyName: "hs_lastmodifieddate", operator: "GTE", value: String(Date.parse("2026-12-01T00:00:00Z")) }];
    expect(searches[0]).toMatchObject({ filterGroups: [{ filters: first }], sorts: [{ propertyName: "hs_object_id", direction: "ASCENDING" }], limit: 200 });
    expect(searches[1]!.filterGroups).toEqual([{ filters: [...first, { propertyName: "hs_object_id", operator: "GT", value: all[199]!.id }] }]);
  });

  test("stops when the IDs don't rise, because some would be left out", async () => {
    for (const ids of [["5", "5"], ["6", "5"]]) {
      answerWith(() => json({ results: ids.map((id) => ({ id, properties: {} })) }));
      await expect(read("task")).rejects.toMatchObject({ code: "tool_bad_answer" });
    }
    answerWith(() => json({ results: [{ id: "4", properties: {} }] }));
    await expect(read("task", "4")).rejects.toMatchObject({ code: "tool_bad_answer" });
  });

  test("leaves out what has no time, without showing its words", async () => {
    hubspot([{ id: "5", properties: { hs_timestamp: null, hs_task_subject: "PLANTED" } }]);
    const page = await read("task");
    expect(page).toMatchObject({ records: [], skipped: [{ ref: "5" }] });
    expect(JSON.stringify(page)).not.toContain("PLANTED");
  });
});

describe("a right that the key doesn't have", () => {
  const FORBIDDEN = () => json({ category: "MISSING_SCOPES" }, 403);
  test("is no error for owners, forms and activity, and is one for pipelines", async () => {
    const sent = answerWith(FORBIDDEN);
    const connector = await open();
    for (const object of ["owners", "forms"] as const) await expect(connector.read(`${object}.page`, { position: null })).rejects.toBeInstanceOf(MissingRight);
    for (const kind of ACTIVITY_KINDS) await expect(read(kind)).rejects.toBeInstanceOf(MissingRight);
    await expect(connector.read("pipelines.page", { position: null })).rejects.toMatchObject({ code: "hubspot_needs_deals" });
    expect(sent.length).toBe(8);
  });
  test("is told apart from a refused key and a slow answer", async () => {
    answerWith(() => json({}, 401));
    await expect(read("email")).rejects.toMatchObject({ code: "hubspot_key_wrong" });
    answerWith(timeOut);
    await expect(read("email")).rejects.toMatchObject({ code: "tool_timeout" });
  });
  test("counts too when only the links are closed", async () => {
    answerWith((sent) => (sent.path.endsWith("/search") ? json({ results: [{ id: "5", properties: { hs_timestamp: AT } }] }) : FORBIDDEN()));
    await expect(read("email")).rejects.toBeInstanceOf(MissingRight);
  });
});

describe("the lists that give names", () => {
  test("pipelines bring their stages, open, won or lost by HubSpot's own mark", async () => {
    answerWith(() => json({ results: [
      { id: "default", label: "Sales", displayOrder: 0, archived: false, stages: [
        { id: "a", label: " Demo ", displayOrder: 0, archived: false, metadata: { isClosed: "false", probability: "0.4" } }, { id: "b", label: "Signed", displayOrder: 1, metadata: { isClosed: "true", probability: "1.0" } },
        { id: "c", label: "Closed lost", displayOrder: 2, metadata: { isClosed: "true", probability: "0.0" } }, { id: "d", label: "Old won", metadata: { probability: "1.0" } }, { id: "e", label: "", metadata: {} },
      ] },
      { id: "77", label: "Partners", displayOrder: 1, archived: true, stages: [] },
      { id: "78", stages: "PLANTED" },
    ] }));
    const page = await (await open()).read("pipelines.page", { position: null });
    expect(page.next).toBeNull();
    expect(page.records.map(({ externalId, name, position, isActive }) => [externalId, name, position, isActive])).toEqual([["default", "Sales", 0, true], ["77", "Partners", 1, false]]);
    expect(page.records[0]!.stages.map((one) => [one.externalId, one.name, one.position, one.isOpen, one.isWon])).toEqual([["a", "Demo", 0, true, false], ["b", "Signed", 1, false, true], ["c", "Closed lost", 2, false, false], ["d", "Old won", 3, false, true], ["e", "e", 4, true, false]]);
    expect(page.skipped).toMatchObject([{ ref: "78" }]);
  });

  test("owners who left come after the others, page by page", async () => {
    const person = (id: string, archived = false) => ({ id, email: `${id}@quillmere.example`, firstName: "Ada", lastName: id === "3" ? null : "Birch", archived });
    const sent = answerWith(({ url }) => {
      if (url.searchParams.get("archived") === "true") return json({ results: [person("9", true)] });
      return url.searchParams.get("after") ? json({ results: [person("3")] }) : json({ results: [person("1"), person("2")], paging: { next: { after: "2" } } });
    });
    const connector = await open();
    const all = [];
    for (let position: string | null = null; ;) {
      const page: Page<OwnerRecord> = await connector.read("owners.page", { position });
      all.push(...page.records);
      if (page.next === null) break;
      position = page.next;
    }
    expect(all.map(({ externalId, name, isActive }) => [externalId, name, isActive])).toEqual([["1", "Ada Birch", true], ["2", "Ada Birch", true], ["3", "Ada", true], ["9", "Ada Birch", false]]);
    expect(sent).toHaveLength(3);
    answerWith(() => json({ results: [], paging: { next: { after: "2" } } }));
    await expect(connector.read("owners.page", { position: "here:2" })).rejects.toMatchObject({ code: "tool_bad_answer" });
  });

  test("forms keep their name and kind, and nothing that is in them", async () => {
    answerWith(() => json({ results: [{ id: "f-1", name: "Book a demo", formType: "hubspot", archived: false, fieldGroups: [{ richText: "PLANTED" }] }] }));
    const page = await (await open()).read("forms.page", { position: null });
    expect(page).toEqual({ records: [{ externalId: "f-1", name: "Book a demo", kind: "hubspot", isActive: true }], skipped: [], next: null });
  });
});
