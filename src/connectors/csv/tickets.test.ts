// A file of support tickets, from the upload to the database. Every ticket is
// made up. What matters most: what a customer wrote is nowhere, at no moment.
import { env } from "cloudflare:workers";
import { expect, test, vi } from "vitest";
import { AppError } from "../../core/errors.ts";
import { companies, sources } from "../../db/schema.ts";
import { db } from "../../ops/test-helpers.ts";
import { runOf, sync } from "../../sync/test-kit.ts";
import { openConnector } from "../index.ts";
import { TOOLS } from "../tools.ts";
import type { SourceRow } from "../types.ts";
import { addSource, csvFixture, streamOf } from "./fixture.ts";
import { importUpload } from "./import.ts";
import { load } from "./store.ts";
import { guessMatch } from "./table.ts";
import { takeUpload } from "./upload.ts";

const NOW = new Date("2027-03-10T18:00:00Z");
const HEAD = "ID,Subject,Description,Requester,Requester email,Organization,Requested,Solved,Status,Priority,Type,Notes";
const PLANTED = ["zebrafinch", "Odalys", "Vantrell"];
const SUBJECT = "Zebrafinch crashed when Odalys Vantrell pressed save";
const ROWS = [
  `101,${SUBJECT},"Hi, I am Odalys Vantrell and the zebrafinch is broken",Odalys Vantrell,odalys.vantrell@harborlane.example,Harbor Lane,2027-03-01 09:00,,Open,Urgent,Billing,zebrafinch is how she calls it`,
  `102,${SUBJECT},x,Odalys Vantrell,,Fernhill Clinic,2027-02-01 09:00,,Pending,High,Shift swaps,`,
  `103,${SUBJECT},x,Odalys Vantrell,lee@harborlane.example,,2027-01-04 09:00,2027-01-06 10:00,Solved,Normal,Zebrafinch is broken again,`,
  `104,${SUBJECT},x,Odalys Vantrell,someone@gmail.com,Nobody Knows,2027-03-02 09:00,,new,Low,Zebrafinch,`,
];
const file = (...rows: string[]) => [HEAD, ...rows].join("\n");
const tickets = async () => (await env.DB.prepare("SELECT external_id AS id, company_id AS company, state, is_urgent AS urgent, topic, opened_at AS opened, closed_at AS closed FROM tickets ORDER BY external_id").all()).results;
async function crm() {
  await db.insert(sources).values({ id: "crm", kind: "hubspot", route: "direct", label: "CRM", status: "connected", allowedActions: [] });
  const one = (id: string, name: string, domain: string | null) => ({ id, sourceId: "crm", externalId: id, name, domain });
  await db.insert(companies).values([one("c1", "Harbor Lane", "harborlane.example"), one("c2", "fernhill clinic", null), one("c3", "Twin Oaks", null), one("c4", "Twin Oaks", null)]);
}
const upload = (content: string, into?: SourceRow) => csvFixture("ticket_files", "tickets", content, NOW, undefined, into);
const run = (id: string, days = 0) => sync({ open: openConnector, reads: [] }, { id, now: new Date(NOW.getTime() + days * 86_400_000) });
/** What the import keeps. The parts of the upload are deleted by then. */
const everything = async (sourceId: string) => {
  const names = (await env.FILES.list({ prefix: `uploads/${sourceId}/` })).objects.map(({ key }) => key.split("/").slice(2)).filter(([, name]) => !name!.startsWith("part-"));
  return JSON.stringify(await Promise.all(names.map(([fileId, name]) => load(env, sourceId, fileId!, name as "page-0"))));
};
const clean = (text: string) => { for (const word of PLANTED) expect(text.toLowerCase()).not.toContain(word.toLowerCase()); };

test("tickets come in with their state, their age and a category, and find their company", async () => {
  await crm();
  const { source, fileId } = await upload(file(...ROWS));
  const { runId } = await run(source.id);
  expect((await runOf(runId)).rowsIn).toBe(4);
  const at = (text: string) => Date.parse(`${text}:00-05:00`);
  expect(await tickets()).toEqual([
    { id: "101", company: "c1", state: "open", urgent: 1, topic: "Billing", opened: at("2027-03-01T09:00"), closed: null },
    // By its name, which the CRM writes in small letters. "High" isn't urgent, and "Shift swaps" comes only once.
    { id: "102", company: "c2", state: "waiting", urgent: 0, topic: null, opened: at("2027-02-01T09:00"), closed: null },
    { id: "103", company: "c1", state: "closed", urgent: 0, topic: null, opened: at("2027-01-04T09:00"), closed: at("2027-01-06T10:00") },
    { id: "104", company: null, state: "open", urgent: 0, topic: null, opened: at("2027-03-02T09:00"), closed: null },
  ]);
  expect((await load(env, source.id, fileId, "rejected")).rows.map(({ why }) => why)).toContain("Topic: this may be something a customer wrote, and not a category, so the row came in without it.");
  clean(await everything(source.id));
});

test("what customers wrote is dropped while the file is read: not stored, not shown as an example, not logged", async () => {
  const source = await addSource("ticket_files"), [definition] = TOOLS.ticket_files.uploads, said: string[] = [];
  const spies = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation((...parts) => void said.push(parts.map(String).join(" "))));
  const taken = await takeUpload(env, source.id, "a".repeat(32), definition!, streamOf(file(...ROWS)));
  // Someone who picks the subject as the topic gets nothing out of it.
  const workspace = (await db.query.workspace.findFirst())!, match = { ...guessMatch(definition!, taken.columns), topic: "Subject" };
  await importUpload(env, { id: source.id, kind: "ticket_files" }, { fileId: "a".repeat(32), object: "tickets", upload: definition!, match, workspace, now: NOW });
  spies.forEach((spy) => spy.mockRestore());
  // The requester's address is needed to find the company, so it waits with the file, and is gone after the import.
  expect(taken.examples[0]).toEqual(["101", "", "", "", "odalys.vantrell@harborlane.example", "Harbor Lane", "2027-03-01 09:00", "", "Open", "Urgent", "Billing", ""]);
  clean(JSON.stringify(taken.examples.slice(1)) + said.join());
  const stored = await everything(source.id);
  clean(stored);
  expect(stored).toContain("harborlane.example");
  expect(stored).not.toContain("@");
});

test("a word is a topic in a file if it comes again", async () => {
  const row = (id: number, type: string) => `${id},x,x,x,,,2027-03-01,,Open,,${type},`;
  const { source } = await upload(file(...[1, 2, 3].map((id) => row(id, "Shift swaps")), row(4, "Night plan"), row(5, "Night plan"), row(6, "I can't log in any more!"), row(7, "I can't log in any more!"), row(8, "I can't log in any more!")));
  await run(source.id);
  expect((await tickets()).map(({ topic }) => topic)).toEqual(["Shift swaps", "Shift swaps", "Shift swaps", null, null, null, null, null]);
});

test("a newer file is the whole list: a ticket that isn't in it any more is over, and the same file changes nothing", async () => {
  const { source } = await upload(file(...ROWS));
  await run(source.id);
  const first = await tickets();
  await upload(file(...ROWS), source);
  await run(source.id, 1);
  expect(await tickets()).toEqual(first);
  await upload(file(ROWS[1]!.replace("Pending", "Closed"), "105,x,x,x,,,not a day,,Open,,,"), source);
  const { runId } = await run(source.id, 2);
  expect(await tickets()).toMatchObject([{ id: "102", state: "closed", closed: null }]);
  expect(await runOf(runId)).toMatchObject({ rowsIn: 1, rowsSkipped: 1 });
});

test("a status we don't know and an ID that is a sentence stop the row, and a file without a company is refused", async () => {
  const { source, fileId } = await upload(file("1,x,x,x,,,2027-03-01,,Zebra,,,", "2,x,x,x,,,2027-03-01,2027-03-02,Zebra,,,", "it does not work,x,x,x,,,2027-03-01,,Open,,,"));
  await run(source.id);
  expect(await tickets()).toMatchObject([{ id: "2", state: "closed" }]);
  expect((await load(env, source.id, fileId, "rejected")).rows).toEqual([
    { ref: "Row 2", why: "Status: we don't know this status. Use words such as Open, Pending or Solved." }, { ref: "Row 4", why: "Ticket ID: this isn't the ID of a ticket." },
  ]);
  const error = await upload("ID,Requested,Status\n1,2027-03-01,Open").then(() => null, (reason: unknown) => reason);
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).fields?.domain).toContain("no ticket finds its company");
});
