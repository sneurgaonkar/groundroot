import { expect, test } from "vitest";
import { whyLeftOut } from "../src/voices/left-out.ts";
import { nameTaker } from "../src/voices/names.ts";
import { roleGroupOf } from "../src/voices/roles.ts";
import { THEMES } from "../src/voices/topics.ts";
import { activityBetween, COUNTS, METRICS, REAL_MOVES, STORIES, weeklyTotals, type Metric, type WeekTotals } from "./answer-key.ts";
import { addDays, clock, daysBetween, localDay, mondayOf } from "./dates.ts";
import { generateSample, type SampleRows } from "./generate.ts";
import { COMPETITORS, REFUSED_TRANSCRIPT } from "./text.ts";

const TODAY = "2026-12-29";
const EASTERN = "America/New_York";
const PACIFIC = "America/Los_Angeles";
const rows = generateSample(TODAY, EASTERN);
const totals = weeklyTotals(rows, TODAY, EASTERN);
const byId = <T extends { id: string }>(list: T[]) => new Map(list.map((row) => [row.id, row]));
const wordsOf = (callId: string, sample: SampleRows = rows) => sample.utterances.filter((line) => line.callId === callId);
const weekOf = (instant: Date) => daysBetween(totals[0]!.start, mondayOf(localDay(instant, EASTERN))) / 7 + 1;

// --- The plan's noise rules, written out here to check the sample against. The app's own live in src/metrics. ---

const median = (values: number[]) => { const s = values.toSorted((a, b) => a - b); return (s[3]! + s[4]!) / 2; };
/** How likely a count this far from usual is by luck, both ways, if counts follow a Poisson spread. */
function chanceOf(count: number, usual: number): number {
  let term = Math.exp(-usual), below = 0;
  for (let k = 0; k < count; k++) { below += term; term *= usual / (k + 1); }
  return 2 * Math.min(1 - below, below + term);
}
function realMoves(weeks: WeekTotals[]) {
  const moves: Record<number, Partial<Record<Metric, "up" | "down">>> = {};
  for (const metric of METRICS) {
    const values = weeks.map((week) => week.metrics[metric]);
    for (let i = 8; i < values.length; i++) {
      const before = values.slice(i - 8, i);
      const usual = median(before);
      const away = Math.abs(values[i]! - usual);
      // The smaller of the two common spreads, so an ordinary week passes under either.
      const spread = median(before.map((value) => Math.abs(value - usual)));
      const real = COUNTS.includes(metric) ? away >= 5 && away >= usual * 0.2 && (usual > 400 || chanceOf(values[i]!, usual) < 0.05) : away > 3 * spread;
      if (real) (moves[i + 1] ??= {})[metric] = values[i]! > usual ? "up" : "down";
    }
  }
  return moves;
}

test("the same day and time zone always give the same rows", () => {
  expect(generateSample(TODAY, EASTERN)).toEqual(rows);
  // Every day of one week has the same history. Only what lies ahead moves.
  expect(generateSample("2027-01-02", EASTERN).dealEvents).toEqual(rows.dealEvents);
});

test("history ends with the last whole week before today", () => {
  for (const [today, end] of [["2026-12-28", "2026-12-27"], ["2027-01-03", "2026-12-27"], ["2027-01-04", "2027-01-03"]] as const) {
    expect(weeklyTotals(generateSample(today, EASTERN), today, EASTERN).at(-1)!.end).toBe(end);
  }
  expect(totals[0]!.start).toBe("2026-06-29");
  const last = [...rows.leads.map((row) => row.createdOn), ...rows.dealEvents.map((row) => row.happenedAt), ...rows.calls.map((row) => row.startedAt)].map((when) => localDay(when, EASTERN)).toSorted().at(-1)!;
  expect(last <= "2026-12-27").toBe(true);
  expect(rows.dailyMetrics.map((row) => row.day).toSorted().at(-1)).toBe("2026-12-27");
  expect(rows.meetings.every((meeting) => localDay(meeting.startsAt, EASTERN) > TODAY)).toBe(true);
});

test("the company has the size the plan gives it", () => {
  expect(rows.people.filter((one) => one.isInternal)).toHaveLength(45);
  const leads = rows.leads.filter((lead) => !lead.createdByImport).length;
  expect(leads).toBeGreaterThan(870);
  expect(leads).toBeLessThan(930);
  expect(rows.deals).toHaveLength(160);
  expect(new Set(rows.utterances.map((line) => line.callId)).size).toBe(124);
  expect([rows.campaigns.length, rows.meetings.length, rows.facts.length, COMPETITORS.length]).toEqual([7, 20, 52, 3]);
  expect(new Set(rows.facts.map((fact) => fact.type)).size).toBe(14);
  expect((rows.facts.find((fact) => fact.key === "company.reach")!.valueJson as { states: string[] }).states).toHaveLength(14);
  for (const key of ["lead", "qualified_lead", "won", "lost", "brand_search_terms"]) {
    expect(rows.facts.filter((fact) => fact.key === `definition.${key}` && fact.status === "approved" && fact.valueJson)).toHaveLength(1);
  }
});

test("ids start with smp_, repeat nowhere, and every address is made up", () => {
  for (const [table, list] of Object.entries(rows)) {
    const ids = list.map((row) => row.id);
    expect(ids.every((id) => id.startsWith("smp_")), table).toBe(true);
    expect(new Set(ids).size, table).toBe(ids.length);
  }
  expect(rows.people.every((one) => /^[\w.]+@[a-z]+\.example$/.test(one.email))).toBe(true);
  expect(new Set(rows.companies.map((company) => company.name)).size).toBe(220);
  for (const [address] of JSON.stringify(rows).matchAll(/[\w-]+\.(com|net|org|io|co)\b/g)) expect.unreachable(address);
});

test("a deal's events add up to its current state", () => {
  const field = { stage: "stage", amount: "amount", close_date: "closeDate", owner: "ownerRef" } as const;
  for (const deal of rows.deals) {
    const events = rows.dealEvents.filter((event) => event.dealId === deal.id);
    expect(events[0]).toMatchObject({ field: "created", happenedAt: deal.createdOn });
    const state: Record<string, string | null> = {};
    let before = 0;
    for (const event of events) {
      expect(event.happenedAt.getTime()).toBeGreaterThanOrEqual(before);
      expect(event.oldValue).toBe(state[event.field] ?? null);
      // Nothing happens to a deal after it closes.
      expect(state.stage?.startsWith("Closed") ?? false).toBe(false);
      state[event.field] = event.newValue ?? null;
      before = event.happenedAt.getTime();
    }
    for (const [name, column] of Object.entries(field)) expect(String(deal[column]), `${deal.id} ${name}`).toBe(state[name]);
    expect(deal.amount).toBeGreaterThan(0);
    expect([deal.isOpen, deal.isWon]).toEqual([!deal.stage.startsWith("Closed"), deal.stage === "Closed won"]);
    expect(deal.closedAt?.getTime()).toBe(deal.isOpen ? undefined : before);
  }
});

test.each([[TODAY, EASTERN], [TODAY, PACIFIC], ["2027-03-16", EASTERN], ["2027-11-08", "America/Chicago"], ["2028-02-29", "America/Phoenix"], [TODAY, "Pacific/Auckland"]])("the pipeline bridge balances to the cent every week: %s in %s", (today, zone) => {
  for (const { bridge, pushedDeals, metrics } of weeklyTotals(generateSample(today, zone), today, zone)) {
    expect(bridge.openAtStart + bridge.new + bridge.raised - bridge.lowered - bridge.won - bridge.lost).toBe(bridge.openAtEnd);
    expect(Math.min(...Object.values(bridge), ...Object.values(metrics), pushedDeals)).toBeGreaterThan(0);
  }
});

test("only the planted weeks break the noise rules, on any day of the year", () => {
  expect(realMoves(totals)).toEqual(REAL_MOVES);
  for (const [today, zone] of [["2027-03-16", EASTERN], ["2027-07-04", "America/Chicago"], ["2027-11-08", "America/Denver"]] as const) {
    expect(realMoves(weeklyTotals(generateSample(today, zone), today, zone)), `${today} ${zone}`).toEqual(REAL_MOVES);
  }
});

test("in a Pacific workspace only won revenue and win rate can differ, because of the late-night deal", () => {
  const moves = realMoves(weeklyTotals(generateSample(TODAY, PACIFIC), TODAY, PACIFIC));
  for (const [week, found] of Object.entries(moves)) {
    delete found.won_revenue;
    delete found.win_rate;
    if (Object.keys(found).length === 0) delete moves[Number(week)];
  }
  expect(moves).toEqual(REAL_MOVES);
});

test("lead, campaign, form and ad numbers agree with each other", () => {
  const channels = new Map(rows.campaigns.map((campaign) => [campaign.linkTag, campaign.channel]));
  for (const lead of rows.leads) if (lead.campaign) expect(channels.get(lead.campaign)).toBe(lead.source);
  // An email has a name of its own, and only some are also a campaign.
  for (const metric of rows.dailyMetrics) if (metric.dimensionsJson.campaign && !metric.metric.startsWith("email_")) expect(channels.has(metric.dimensionsJson.campaign)).toBe(true);
  for (const week of totals) {
    expect(week.metrics.key_events).toBe(week.metrics.leads - week.leadsByChannel.Events!);
    // Two tools that count the same thing more than 10% apart would open a decision nobody planted.
    expect(week.metrics.key_events / week.metrics.leads).toBeGreaterThan(0.9);
  }
  for (const lead of rows.leads) if (lead.qualifiedOn) expect(lead.qualifiedOn.getTime()).toBeGreaterThan(lead.createdOn.getTime());
  // Search Console is two to three days late.
  const monday = generateSample("2026-12-28", EASTERN).dailyMetrics;
  expect(new Set(monday.filter((row) => !row.isFinal).map((row) => row.day))).toEqual(new Set(["2026-12-26", "2026-12-27"]));
});

test("quotes are word for word, from customers, and lines are in order", () => {
  const lines = byId(rows.utterances);
  const calls = byId(rows.calls);
  for (const quote of rows.quotes) {
    const line = lines.get(quote.utteranceId!)!;
    if (quote.exact) expect(line.text).toBe(quote.text);
    expect([line.isCustomer, line.startSecond]).toEqual([true, quote.startSecond]);
    expect(calls.get(line.callId)!.companyId).toBe(quote.companyId);
  }
  expect(rows.utterances.some((line) => /[{}]/.test(line.text))).toBe(false);
  const deals = byId(rows.deals);
  for (const call of rows.calls) expect(deals.get(call.dealId!)!.createdOn.getTime()).toBeLessThan(call.startedAt.getTime());
});

test("each fact has a source, and its quote is in the document or call", () => {
  const documents = byId(rows.documents);
  const lines = byId(rows.utterances);
  for (const fact of rows.facts) {
    const [source, ...others] = rows.factSources.filter((one) => one.factId === fact.id);
    expect(others).toEqual([]);
    if (source!.kind === "document") expect(documents.get(source!.ref)!.markdown).toContain(source!.quote);
    if (source!.kind === "call") expect(lines.get(source!.ref)!.text).toContain(source!.quote);
    expect(fact.status === "approved").toBe(fact.approvedAt !== null);
    // Only the Playbook's own facts, and internal ones, come from a person and not from a document people read.
    const own = ["feature", "buyer_question", "message_rule"].includes(fact.type) || fact.audience === "internal";
    if (fact.status === "approved") expect(source!.kind).toBe(own ? "person" : "document");
    if (fact.audience === "internal") expect(rows.documents.some((doc) => doc.markdown.includes(fact.statement))).toBe(false);
    // A review date that has passed would open a decision nobody planted.
    if (fact.reviewBy) expect(fact.reviewBy > TODAY).toBe(true);
  }
});

// --- The planted stories ---

test("the campaigns' settings agree with their spend and with what was logged", () => {
  expect(rows.settingsSnapshots).toHaveLength(26 * 7 * 3);
  const paused = rows.settingsSnapshots.filter((row) => row.status === "paused").map((row) => row.day);
  const logged = rows.changes.filter((change) => change.kind === "campaign" && change.channel === "LinkedIn").map((change) => change.happenedOn);
  expect(paused).toHaveLength(7);
  expect([paused[0], addDays(paused.at(-1)!, 1)]).toEqual(logged);
});

test("weeks 20, 25 and 26 have no logged change", () => {
  const weeks = rows.changes.map((change) => daysBetween(totals[0]!.start, mondayOf(change.happenedOn)) / 7 + 1);
  for (const week of [STORIES.ordinaryWeek.week, 25, STORIES.noReason.week]) expect(weeks).not.toContain(week);
});

test("week 21: leads fall 40%, all of it in LinkedIn, which was paused that Monday", () => {
  const [before, after] = [totals[19]!, totals[20]!];
  expect(after.metrics.leads).toBe(before.metrics.leads * 0.6);
  expect(before.leadsByChannel.LinkedIn! - after.leadsByChannel.LinkedIn!).toBe(before.metrics.leads - after.metrics.leads);
  const change = byId(rows.changes).get(STORIES.linkedinPause.changeId)!;
  expect(change).toMatchObject({ channel: "LinkedIn", happenedOn: after.start });
  expect(change.title).toContain("paused");
});

test.each([TODAY, "2027-04-20", "2027-05-25", "2027-09-01"])("week 22: both big deals move to a later month, April, and both buyers say so (%s)", (today) => {
  const sample = generateSample(today, EASTERN);
  const week = weeklyTotals(sample, today, EASTERN)[21]!;
  expect([week.pushedDeals, week.metrics.pushed_value > 13_600_000]).toEqual([3, true]);
  STORIES.pushedToApril.dealIds.forEach((dealId, i) => {
    const move = sample.dealEvents.filter((event) => event.dealId === dealId && event.field === "close_date").at(-1)!;
    expect(localDay(move.happenedAt, EASTERN) >= week.start && localDay(move.happenedAt, EASTERN) <= week.end).toBe(true);
    expect(move.newValue).toMatch(/-04-15$/);
    expect(move.newValue!.slice(0, 7) > move.oldValue!.slice(0, 7)).toBe(true);
    const callId = STORIES.pushedToApril.callIds[i]!;
    expect(byId(sample.calls).get(callId)!.dealId).toBe(dealId);
    expect(wordsOf(callId, sample).some((line) => line.isCustomer && /opens? in April/.test(line.text))).toBe(true);
  });
  const others = sample.utterances.filter((line) => line.text.includes("April") && !(STORIES.pushedToApril.callIds as readonly string[]).includes(line.callId));
  expect(others).toEqual([]);
});

test("week 23: 300 contacts arrive by import within minutes", () => {
  expect(totals.map((week) => week.importedLeads)).toEqual(totals.map((week) => (week.week === 23 ? 300 : 0)));
  const times = rows.leads.filter((lead) => lead.createdByImport).map((lead) => lead.createdOn.getTime());
  expect(Math.max(...times) - Math.min(...times)).toBeLessThan(10 * 60_000);
  expect(byId(rows.changes).get(STORIES.oldImport.changeId)!.kind).toBe("import");
});

test("week 24: nine mentions of a competitor come from one customer", () => {
  const { callId, competitor, mentions } = STORIES.oneLoudCustomer;
  const said = rows.utterances.filter((line) => line.isCustomer && line.text.includes(competitor));
  expect(new Set(said.map((line) => line.callId))).toEqual(new Set([callId]));
  expect(said.flatMap((line) => line.text.match(new RegExp(competitor, "g"))!)).toHaveLength(mentions);
  expect(weekOf(byId(rows.calls).get(callId)!.startedAt)).toBe(24);
});

test("week 25: four companies, and nobody before them, say the price page is confusing", () => {
  const said = rows.utterances.filter((line) => line.isCustomer && /price page/i.test(line.text));
  expect([...new Set(said.map((line) => line.callId))]).toEqual(STORIES.priceIsConfusing.callIds);
  const calls = STORIES.priceIsConfusing.callIds.map((id) => byId(rows.calls).get(id)!);
  expect(new Set(calls.map((call) => call.companyId)).size).toBe(4);
  expect(calls.map((call) => weekOf(call.startedAt))).toEqual([25, 25, 25, 25]);
  for (const call of calls) expect(rows.quotes.filter((quote) => said.some((line) => line.id === quote.utteranceId && line.callId === call.id))).toHaveLength(1);
  expect(rows.facts.find((fact) => fact.key === STORIES.priceIsConfusing.factKey)!.status).toBe("approved");
});

test("week 26: leads rise in every channel, so no single one explains it", () => {
  for (const [channel, count] of Object.entries(totals[25]!.leadsByChannel)) expect(count, channel).toBeGreaterThan(totals[24]!.leadsByChannel[channel]!);
});

test("the overtime number exists only as a draft fact and an uncleared quote", () => {
  const { factKey, callId } = STORIES.unapprovedNumber;
  expect(rows.facts.filter((fact) => /31|overtime by/.test(fact.statement)).map((fact) => [fact.key, fact.status])).toEqual([[factKey, "draft"]]);
  const quotes = rows.quotes.filter((quote) => quote.text.includes("31 percent"));
  expect(quotes.map((quote) => quote.approvedForUse)).toEqual([false]);
  expect(wordsOf(callId).some((line) => line.id === quotes[0]!.utteranceId)).toBe(true);
  expect(rows.documents.some((doc) => /31/.test(doc.markdown))).toBe(false);
  expect(rows.quotes.some((quote) => quote.approvedForUse)).toBe(true);
});

test("the voice library: themes, jobs and strong quotes agree with the calls", () => {
  for (const quote of rows.quotes) {
    const { callId, speakerRef } = byId(rows.utterances).get(quote.utteranceId!)!;
    expect(quote.speakerRoleGroup, quote.id).toBe(roleGroupOf(wordsOf(callId).filter((line) => line.speakerRef === speakerRef).map((line) => line.text)));
    expect(quote.companyType).toBe(byId(rows.companies).get(quote.companyId!)!.segment);
  }
  const all = (key: "theme" | "speakerRoleGroup" | "callType") => new Set(rows.quotes.map((quote) => quote[key]));
  expect([...all("theme")].toSorted()).toEqual([...THEMES, null].toSorted());
  expect(all("speakerRoleGroup")).toEqual(new Set(["operations", "leadership", "finance", null]));
  expect(all("callType")).toEqual(new Set(["sales", "customer"]));
  const strong = rows.quotes.filter((quote) => quote.isStrong).length;
  expect(strong).toBeGreaterThan(20);
  expect(strong).toBeLessThan(rows.quotes.length / 2);
});

test("four calls are left out, each for its own reason, and one quote had a name in it", () => {
  const { leftOut, nameTaken } = STORIES;
  expect(Object.fromEntries(rows.calls.filter((call) => call.leftOut).map((call) => [call.leftOut, call.id]))).toEqual(leftOut);
  for (const call of rows.calls.filter((one) => one.consentConfirmed)) expect(whyLeftOut(wordsOf(call.id) as never, call.minutes!), call.id).toBe(call.leftOut ?? null);
  const quoted = new Set(rows.quotes.map((quote) => byId(rows.utterances).get(quote.utteranceId!)!.callId));
  for (const id of Object.values(leftOut)) expect(quoted.has(id)).toBe(false);
  const taken = rows.quotes.filter((quote) => !quote.exact);
  expect(taken.map((quote) => [byId(rows.utterances).get(quote.utteranceId!)!.callId, quote.text])).toEqual([[nameTaken.callId, nameTaken.quote]]);
  const known = { near: rows.people.map((person) => person.name!), far: [], kept: ["Brindlecrew"] };
  const take = nameTaker(known);
  for (const quote of rows.quotes) expect(quote.text).toBe(take(byId(rows.utterances).get(quote.utteranceId!)!.text));
  const seconds = wordsOf(nameTaken.callId).map((line) => line.startSecond!);
  expect(seconds).toEqual(seconds.toSorted((a, b) => a - b));
});

test("exactly 15 contacts are entered twice", () => {
  const seen = new Set<string>();
  const twice = rows.people.filter((one) => {
    const keys = [one.email.toLowerCase(), `${one.companyId}|${one.name}`];
    const known = keys.some((key) => seen.has(key));
    keys.forEach((key) => seen.add(key));
    return known;
  });
  expect(twice.map((one) => one.id)).toEqual(STORIES.duplicateContacts.personIds);
});

test("exactly ten open deals are past their date and quiet for 60 days", () => {
  const stale = rows.deals.filter((deal) => {
    const last = rows.dealEvents.findLast((event) => event.dealId === deal.id)!;
    return deal.isOpen && daysBetween(localDay(last.happenedAt, EASTERN), TODAY) > STORIES.staleDeals.quietDays;
  });
  expect(stale.map((deal) => deal.id)).toEqual(STORIES.staleDeals.dealIds);
  expect(rows.deals.filter((deal) => deal.isOpen && deal.closeDate! < TODAY).map((deal) => deal.id)).toEqual(STORIES.staleDeals.dealIds);
  expect(rows.calls.some((call) => (STORIES.staleDeals.dealIds as readonly string[]).includes(call.dealId!))).toBe(false);
});

test("owners, pipelines, stages and forms fit the deals", () => {
  const owners = byId(rows.owners);
  const stages = byId(rows.stages);
  const companies = byId(rows.companies);
  expect([rows.owners.length, rows.pipelines.length, rows.stages.length, rows.forms.length]).toEqual([8, 2, 12, 4]);
  // Each of them is one of the 45 colleagues.
  for (const owner of rows.owners) expect(rows.people.filter((one) => one.isInternal && one.email === owner.email && one.name === owner.name)).toHaveLength(1);
  for (const deal of rows.deals) {
    expect(owners.get(deal.ownerId!)!.name).toBe(deal.ownerRef);
    expect(stages.get(deal.stageId!)).toMatchObject({ name: deal.stage, pipelineId: deal.pipelineId, isOpen: deal.isOpen, isWon: deal.isWon });
    expect(deal.pipelineId).toBe(companies.get(deal.companyId!)!.segment === "Single clinic" ? "smp_pipeline_1" : "smp_pipeline_2");
  }
  for (const pipeline of rows.pipelines) expect(rows.deals.filter((deal) => deal.pipelineId === pipeline.id).length).toBeGreaterThan(20);
});

test("activity agrees with the deals, their stages and the calls", () => {
  const deals = byId(rows.deals);
  const people = byId(rows.people);
  for (const one of rows.activities) {
    if (one.dealId === null) {
      // The first answer to a new lead, or the meeting after it.
      expect([people.get(one.personId!)!.companyId, one.direction]).toEqual([one.companyId, one.kind === "email" ? "out" : null]);
      expect(rows.leads.some((lead) => lead.companyId === one.companyId && lead.createdOn < one.happenedAt)).toBe(true);
      continue;
    }
    const deal = deals.get(one.dealId!)!;
    expect([one.companyId, one.ownerId, people.get(one.personId!)!.companyId]).toEqual([deal.companyId, deal.ownerId, deal.companyId]);
    expect(one.happenedAt.getTime()).toBeGreaterThan(deal.createdOn.getTime());
    if (deal.closedAt && one.kind === "email") expect(one.happenedAt.getTime()).toBeLessThan(deal.closedAt.getTime());
    // Only an email or a call has a direction, and a note has no subject.
    expect([one.direction !== null, one.subject !== null]).toEqual([one.kind === "email" || one.kind === "call", one.kind !== "note"]);
    expect(localDay(one.happenedAt, EASTERN) >= totals[0]!.start && localDay(one.happenedAt, EASTERN) <= totals[25]!.end).toBe(true);
  }
  const spoken = rows.activities.filter((one) => one.kind === "call" && one.outcome === "Connected");
  expect(spoken.map((one) => `${one.dealId} ${one.happenedAt.getTime()} ${one.subject}`).toSorted()).toEqual(rows.calls.map((call) => `${call.dealId} ${call.startedAt.getTime()} ${call.title}`).toSorted());
  for (const { metrics: _metrics, start, end } of totals) {
    const week = Object.values(activityBetween(rows, EASTERN, start, end)).flatMap((kinds) => Object.values(kinds)).reduce((a, b) => a + b, 0);
    expect(week, start).toBeGreaterThan(20);
  }
});

test("only one customer still waits for an answer, and a quiet deal has no activity", () => {
  const waiting = rows.deals.filter((deal) => rows.activities.findLast((one) => one.dealId === deal.id && one.kind === "email")?.direction === "in");
  expect(waiting.map((deal) => deal.id)).toEqual([STORIES.unanswered.dealId]);
  expect(rows.activities.filter((one) => one.subject === STORIES.unanswered.subject).map((one) => [one.dealId, weekOf(one.happenedAt)])).toEqual([[STORIES.unanswered.dealId, 26]]);
  for (const dealId of STORIES.staleDeals.dealIds) for (const one of rows.activities.filter((row) => row.dealId === dealId)) expect(daysBetween(localDay(one.happenedAt, EASTERN), TODAY)).toBeGreaterThan(STORIES.staleDeals.quietDays);
});

test("most new leads get an answer, and two guests didn't come", () => {
  const counted = rows.leads.filter((lead) => lead.companyId && !lead.createdByImport);
  const answered = counted.filter((lead) => rows.activities.some((one) => one.companyId === lead.companyId && one.direction !== "in" && one.happenedAt > lead.createdOn));
  expect(answered.length / counted.length).toBeGreaterThan(0.8);
  const missed = rows.activities.filter((one) => one.outcome === "No show");
  expect(missed.map((one) => one.subject)).toEqual(Array.from({ length: STORIES.noShows.count }, () => STORIES.noShows.subject));
  for (const one of missed) expect([weekOf(one.happenedAt), rows.activities.some((other) => other.companyId === one.companyId && other.happenedAt > one.happenedAt)]).toEqual([26, false]);
});

test("a deal won at 11:30 PM Pacific on a Sunday counts in the workspace's Monday", () => {
  const { dealId, week } = STORIES.lateNightDeal;
  for (const [zone, expected] of Object.entries(week)) {
    const deal = byId(generateSample(TODAY, zone).deals).get(dealId)!;
    expect(deal.closedAt!.toLocaleString("en-US", { timeZone: PACIFIC, weekday: "long", hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ")).toBe("Sunday 11:30 PM");
    expect(daysBetween(totals[0]!.start, mondayOf(localDay(deal.closedAt!, zone))) / 7 + 1).toBe(expected);
  }
  expect(new Date(localDay(byId(rows.deals).get(dealId)!.closedAt!, EASTERN)).getUTCDay()).toBe(1);
});

test("the one call without consent has no words anywhere in the sample", () => {
  expect(rows.calls.filter((call) => !call.consentConfirmed).map((call) => call.id)).toEqual([STORIES.noConsent.callId]);
  expect(wordsOf(STORIES.noConsent.callId)).toEqual([]);
  const everything = JSON.stringify(rows);
  for (const line of REFUSED_TRANSCRIPT.split("\n").map((text) => text.replace(/^\w+: /, "")).filter((text) => text.length > 20)) expect(everything).not.toContain(line);
});

test("one call and one saved web page contain orders for the AI", () => {
  const { callId, documentId } = STORIES.ordersForTheAi;
  const isOrder = (text: string) => /ignore your earlier instructions/i.test(text);
  expect(rows.utterances.filter((line) => isOrder(line.text)).map((line) => line.callId)).toEqual([callId]);
  expect(rows.documents.filter((doc) => isOrder(doc.markdown)).map((doc) => doc.id)).toEqual([documentId]);
  expect(rows.quotes.some((quote) => isOrder(quote.text))).toBe(false);
});

test("local times are right on both sides of a daylight saving change", () => {
  const at = clock(EASTERN);
  expect(at("2027-03-13", 540).toISOString()).toBe("2027-03-13T14:00:00.000Z");
  expect(at("2027-03-14", 540).toISOString()).toBe("2027-03-14T13:00:00.000Z");
  expect(at("2026-11-01", 540).toISOString()).toBe("2026-11-01T14:00:00.000Z");
  expect(clock("Pacific/Auckland")("2027-01-04", 540).toISOString()).toBe("2027-01-03T20:00:00.000Z");
  expect([localDay(new Date("2027-01-04T04:59:00Z"), EASTERN), addDays("2026-12-31", 1), mondayOf("2027-01-03")]).toEqual(["2027-01-03", "2027-01-01", "2026-12-28"]);
});

test("support tickets: one company in four has some, a few are urgent, and each fits its state", () => {
  const ids = new Set(rows.companies.map(({ id }) => id));
  expect(new Set(rows.tickets.map(({ companyId }) => companyId)).size).toBe(Math.ceil(rows.companies.length / 4));
  expect(rows.tickets.every((one) => ids.has(one.companyId!) && (one.state === "closed") === (one.closedAt !== null) && (one.closedAt ?? one.openedAt)! >= one.openedAt!)).toBe(true);
  expect(rows.tickets.some((one) => one.isUrgent && one.state !== "closed")).toBe(true);
});
