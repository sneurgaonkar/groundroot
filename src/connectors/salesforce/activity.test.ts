import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { addWorkspace, db } from "../test-helpers.ts";
import type { ActivityRecord, Page } from "../types.ts";
import { salesforceConnector } from "./read.ts";
import { onSalesforce, questions, settings, sfId, short, type Options, type Records } from "./test-fake.ts";

beforeEach(() => addWorkspace());
afterEach(() => void vi.restoreAllMocks());

const FROM = "2026-07-14T05:00:00.000Z";
const AT = "2026-12-01T15:00:00.000+0000";
type Kind = "email" | "call" | "meeting" | "task";
async function read(kind: Kind, records: Records, options?: Options, since: string | null = null) {
  const sent = onSalesforce(records, options), all: ActivityRecord[] = [];
  let position: string | null = null, pages = 0;
  do {
    const page: Page<ActivityRecord> = await salesforceConnector(db, settings).read(`activity_${kind}.page`, { position, from: FROM, since });
    expect(page.skipped).toEqual([]);
    all.push(...page.records);
    position = page.next;
    if (++pages > 10) throw new Error("no end");
  } while (position);
  return { all, asked: questions(sent) };
}
const task = (n: number, TaskSubtype: string, more: object = {}) => ({ Id: sfId("00T", n), TaskSubtype, Subject: `Task ${n}`, Status: "Completed", CreatedDate: AT, CompletedDateTime: null, ActivityDate: null, WhoId: sfId("003", 1), WhatId: sfId("006", 1), AccountId: sfId("001", 1), OwnerId: sfId("005", 1), Description: "PLANTED text", ...more });

test("is only a header: no question names a field with text", async () => {
  const records: Records = {
    Task: [task(1, "Call"), task(2, "Email"), task(3, "Task")], Event: [{ Id: sfId("00U", 1), Subject: "Demo", StartDateTime: AT, Description: "PLANTED", Location: "PLANTED" }], EmailMessage: [{ Id: sfId("02s", 1), Subject: "Hello", MessageDate: AT, TextBody: "PLANTED", HtmlBody: "PLANTED" }],
  };
  const asked: string[] = [];
  for (const kind of ["email", "call", "meeting", "task"] as const) {
    const found = await read(kind, records);
    expect(found.all.length).toBeGreaterThan(0);
    expect(JSON.stringify(found.all)).not.toContain("PLANTED");
    asked.push(...found.asked);
  }
  // The whole list. A new field needs a decision, and this line.
  expect([...new Set(asked.map((question) => question.split(" WHERE ")[0]))].sort()).toEqual([
    "SELECT Id, ActivityId FROM EmailMessage", "SELECT Id, EmailMessageId, RelationId, RelationType FROM EmailMessageRelation", "SELECT Id, EventId, RelationId FROM EventRelation",
    "SELECT Id, Subject, Incoming, MessageDate, RelatedToId, CreatedById FROM EmailMessage", "SELECT Id, Subject, StartDateTime, ActivityDate, IsAllDayEvent, WhoId, WhatId, AccountId, OwnerId FROM Event",
    "SELECT Id, Subject, Status, CallType, CallDisposition, ActivityDate, CompletedDateTime, CreatedDate, WhoId, WhatId, AccountId, OwnerId FROM Task", "SELECT Id, TaskId, RelationId FROM TaskRelation",
  ]);
});

test("a call counts when it took place, with everyone who was on it", async () => {
  const { all } = await read("call", {
    Task: [task(1, "Call", { CallType: "Inbound", CallDisposition: "Left a message", CompletedDateTime: "2026-12-02T15:00:00.000+0000" }), task(2, "Call", { ActivityDate: "2026-12-03", CallType: "Internal" }), task(3, "Call", { IsClosed: false }), task(4, "Call", { IsRecurrence: true }), task(5, "Call", { CompletedDateTime: "2026-05-01T15:00:00.000+0000" }), task(6, "Email")],
    TaskRelation: [{ Id: sfId("0RT", 1), TaskId: sfId("00T", 1), RelationId: sfId("003", 1) }, { Id: sfId("0RT", 2), TaskId: sfId("00T", 1), RelationId: sfId("00Q", 2) }, { Id: sfId("0RT", 3), TaskId: sfId("00T", 1), RelationId: sfId("006", 1) }],
  });
  expect(all).toEqual([
    { externalId: `call:${short("00T", 1)}`, kind: "call", direction: "in", outcome: "Left a message", subject: "Task 1", happenedAt: "2026-12-02T15:00:00.000Z", ownerExternalId: short("005", 1), companyExternalId: short("001", 1), dealExternalId: short("006", 1), contactExternalIds: [short("003", 1), short("00Q", 2)] },
    expect.objectContaining({ externalId: `call:${short("00T", 2)}`, direction: null, happenedAt: "2026-12-03T05:00:00.000Z" }),
  ]);
});

test("a meeting stands once, and a private one is left out", async () => {
  const event = (n: number, more: object = {}) => ({ Id: sfId("00U", n), Subject: `Meeting ${n}`, StartDateTime: AT, WhoId: null, WhatId: sfId("001", 2), AccountId: null, OwnerId: sfId("005", 1), ...more });
  const { all } = await read("meeting", { Event: [event(1), event(2, { IsChild: true }), event(3, { IsPrivate: true }), event(4, { IsAllDayEvent: true, ActivityDate: "2026-12-05", StartDateTime: "2026-12-05T00:00:00.000+0000" }), event(5, { IsRecurrence: true })] }, { closed: ["EventRelation"] });
  expect(all.map(({ externalId, happenedAt, companyExternalId, contactExternalIds }) => [externalId, happenedAt, companyExternalId, contactExternalIds])).toEqual([
    [`meeting:${short("00U", 1)}`, "2026-12-01T15:00:00.000Z", short("001", 2), []], [`meeting:${short("00U", 4)}`, "2026-12-05T05:00:00.000Z", short("001", 2), []],
  ]);
});

const mail = (n: number, more: object = {}) => ({ Id: sfId("02s", n), Subject: `Mail ${n}`, MessageDate: AT, Incoming: false, ParentId: null, RelatedToId: null, CreatedById: sfId("005", 9), ActivityId: null, ...more });
const side = (n: number, of: number, RelationType: string, RelationId: string | null) => ({ Id: sfId("0ER", n), EmailMessageId: sfId("02s", of), RelationType, RelationId });
test("an email stands once, however Salesforce keeps it, with the person it was for first", async () => {
  const records: Records = {
    EmailMessage: [mail(1, { RelatedToId: sfId("006", 1), ActivityId: sfId("00T", 1) }), mail(2, { Incoming: true }), mail(3, { Status: "5" }), mail(4, { ParentId: sfId("500", 1) }), mail(5, { MessageDate: "2026-06-01T15:00:00.000+0000" })],
    EmailMessageRelation: [side(1, 1, "CcAddress", sfId("003", 2)), side(2, 1, "ToAddress", sfId("003", 1)), side(3, 1, "FromAddress", sfId("005", 1)), side(4, 2, "FromAddress", sfId("003", 1)), side(5, 2, "ToAddress", sfId("005", 2)), side(6, 2, "CcAddress", null)],
    Contact: [{ Id: sfId("003", 1), AccountId: sfId("001", 7) }, { Id: sfId("003", 2), AccountId: null }], Opportunity: [{ Id: sfId("006", 1), AccountId: sfId("001", 8) }],
    Task: [task(1, "Email"), task(2, "Email")],
  };
  const { all } = await read("email", records, { most: 1 });
  expect(all).toEqual([
    { externalId: `email:${short("02s", 1)}`, kind: "email", direction: "out", outcome: null, subject: "Mail 1", happenedAt: "2026-12-01T15:00:00.000Z", ownerExternalId: short("005", 1), companyExternalId: short("001", 8), dealExternalId: short("006", 1), contactExternalIds: [short("003", 1), short("003", 2)] },
    expect.objectContaining({ externalId: `email:${short("02s", 2)}`, direction: "in", ownerExternalId: short("005", 2), companyExternalId: short("001", 7), dealExternalId: null, contactExternalIds: [short("003", 1)] }),
    // Written down by a program that only knows tasks. Nothing says who wrote to whom.
    expect.objectContaining({ externalId: `email:${short("00T", 2)}`, direction: null }),
  ]);
  // A Salesforce without the newer emails has all of them as tasks.
  expect((await read("email", records, { closed: ["EmailMessage"] })).all.map(({ externalId }) => externalId)).toEqual([`email:${short("00T", 1)}`, `email:${short("00T", 2)}`]);
});

test("later syncs ask only for what changed", async () => {
  const records: Records = { Task: [task(1, "Call", { SystemModstamp: "2026-12-01T16:00:00.000+0000" }), task(2, "Call", { SystemModstamp: "2026-12-09T16:00:00.000+0000" })] };
  const { all } = await read("call", records, {}, "2026-12-05T00:00:00.000Z");
  expect(all.map(({ externalId }) => externalId)).toEqual([`call:${short("00T", 2)}`]);
});
