import { beforeEach, describe, expect, test } from "vitest";
import { workspace } from "../db/schema.ts";
import { add, addCall, addCompany, addLead, addPerson, addTeam, addToCalendar, at, db, NOW, read, ZONE } from "../followups/test-kit.ts";
import { middleWait, readAnswerTimes } from "./answer-times.ts";
import { readFollowups } from "./index.ts";
import { workHours } from "./work-hours.ts";

const ctx = async (now = NOW) => ({ db, workspace: (await db.select().from(workspace))[0]!, now });
const SPAN = { from: at("02-22 00:00").getTime(), to: at("03-13 00:00").getTime() };
const times = async (now = NOW) => readAnswerTimes(await ctx(now), { sourceId: "crm", imports: false }, SPAN);
/** Each lead has its own source here, so that it can be told apart. */
const waits = async () => Object.fromEntries((await times()).leads.map((one) => [one.channel, one.hours]));
const lead = (name: string, when: string, companyId: string | null = null) => addLead(name, when, { companyId, source: name });
const alone = (name: string) => ({ companyId: null, dealId: null, personId: `p-${name}` });

beforeEach(addTeam);

test("the first email, call or meeting counts, in working hours", async () => {
  await lead("night", "03-04 22:00"); await lead("friday", "03-05 16:00"); await lead("weekend", "03-06 12:00"); await lead("called", "03-09 10:00"); await lead("guest", "03-09 10:00"); await lead("waits", "03-09 10:00");
  await add("email", "03-05 09:30", "night", alone("night")); await add("email", "03-05 15:00", "night", alone("night"));
  await add("email", "03-08 10:00", "friday", alone("friday")); await add("email", "03-06 12:10", "weekend", alone("weekend")); await add("call", "03-09 10:15", "called", alone("called"));
  await addToCalendar("m1", "03-09 14:00", ["guest"]);
  // Theirs, a calendar's own, one that was called off and one that is still ahead.
  await add("email", "03-09 11:00", "waits", { ...alone("waits"), direction: "in" }); await add("email", "03-09 11:00", "waits", { ...alone("waits"), subject: "Accepted: Planning" });
  await add("meeting", "03-09 12:00", "waits", { ...alone("waits"), outcome: "Canceled" }); await addToCalendar("m2", "03-11 10:00", ["waits"]);
  expect(await waits()).toEqual({ night: 0.5, friday: 2, weekend: 0, called: 0.25, guest: 4, waits: null });
});

test("a colleague at the company counts, a stranger with the same mail service doesn't, and whoever was written to first has waited for nothing", async () => {
  await addCompany("harbor", { deal: false }); await addCompany("mail", { domain: "www.gmail.com", deal: false });
  await lead("ana", "03-09 10:00", "c-harbor"); await lead("bo", "03-09 10:00", "c-mail"); await lead("first", "03-09 10:00");
  await add("email", "03-09 09:00", "harbor", { dealId: null }); await addCall("k1", "03-09 13:00", { companyId: "c-harbor" });
  await add("email", "03-09 12:00", "mail", { dealId: null }); await add("email", "03-09 08:00", "first", alone("first"));
  expect(await waits()).toEqual({ ana: 3, bo: null, first: 0 });
});

test("nothing after the last word of the CRM is counted, and who can't be matched is named", async () => {
  await lead("early", "03-08 10:00"); await lead("late", "03-09 10:00"); await addLead("blank", "03-08 10:00");
  await db.run("delete from people where id = 'p-blank'");
  await add("email", "03-09 11:00", "early", alone("early"));
  await read(at("03-08 18:00"));
  expect(await times()).toMatchObject({ unmatched: 1, leads: [{ channel: "early", hours: null }] });
});

test("contacts of another tool are never measured with this one's emails", async () => {
  expect(await readAnswerTimes(await ctx(), { sourceId: "salesforce", imports: false }, SPAN)).toMatchObject({ knowledge: { state: "none" }, leads: [] });
});

test("the list and the report agree on who still waits", async () => {
  // A few hundred made-up days, always the same ones.
  let state = 7;
  const dice = (most: number) => { state = (state * 48_271) % 2_147_483_647; return state % most; };
  const moment = () => `03-${String(1 + dice(10)).padStart(2, "0")} ${String(dice(24)).padStart(2, "0")}:${String(dice(60)).padStart(2, "0")}`;
  for (let n = 0; n < 6; n++) await addCompany(`co${n}`, { deal: false, ...(n === 0 && { domain: "outlook.com" }) });
  const KINDS = ["email", "email", "call", "meeting", "note"] as const;
  for (let n = 0; n < 40; n++) {
    await lead(`l${n}`, moment(), dice(3) === 0 ? null : `c-co${dice(6)}`);
    if (dice(2)) await add(KINDS[dice(5)]!, moment(), "x", { dealId: null, companyId: dice(2) ? `c-co${dice(6)}` : null, personId: dice(2) ? `p-l${dice(n + 1)}` : null, outcome: dice(4) ? null : "No show", direction: dice(3) ? "out" : "in" });
  }
  await addPerson("extra", null); await addToCalendar("m1", moment(), ["l3"]); await addToCalendar("m2", moment(), ["l8", "extra"]);
  const through = NOW.getTime(), clock = workHours(ZONE, SPAN.from, through);
  const waiting = (await times()).leads.filter((one) => one.hours === null && clock.between(one.at, through) >= 4).map((one) => `lead:p-${one.channel}`).sort();
  const listed = (await readFollowups(await ctx())).items.flatMap((one) => one.covers).filter((id) => id.startsWith("lead:")).sort();
  expect(waiting.length).toBeGreaterThan(5);
  expect(listed).toEqual(waiting);
});

describe("the middle wait", () => {
  const of = (...hours: (number | null)[]) => middleWait(hours.map((one) => ({ hours: one })));
  test("counts whoever still waits as the longest", () => {
    expect([of(), of(3), of(1, 2), of(5, 1, 2), of(1, null, 2), of(1, 2, 3, null)]).toEqual([null, 3, 1.5, 2, 2, 2.5]);
    expect([of(null), of(1, null), of(1, null, null)]).toEqual([null, null, null]);
  });
});
