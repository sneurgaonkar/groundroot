// A made-up company at the size in docs/plan.md, "Speed and size targets":
// 50,000 contacts, 10,000 deals with their history, 10,000 calls of 60 lines,
// and two years of daily numbers. It is written straight into the two local
// databases, before the app starts, because loading it through the app would
// take hours. Nothing here is a real person, company or address.
import { DatabaseSync } from "node:sqlite";
import { CORE_JOBS, MODULE_JOBS } from "./known.ts";
import { emailFingerprint, encryptText } from "../../src/core/crypto.ts";
import { ROLE_GROUPS, THEMES, TOPICS } from "../../src/voices/topics.ts";
import { CAMPAIGNS, fillDays, SITE } from "./days.ts";
import { CHANNELS, DAY, dayOf, idOf, personEmail, personName, pick, say, spread, THINGS, word, writer, type Insert, type Value } from "./made-up.ts";
import { fillTeam } from "./team.ts";
import { fillWebsite } from "./website.ts";

export type Size = { contacts: number; companies: number; deals: number; calls: number; lines: number; days: number; audit: number; pages: number; signups: number; messages: number; activitiesPerDeal: number };
export const FULL: Size = { contacts: 50_000, companies: 20_000, deals: 10_000, calls: 10_000, lines: 60, days: 730, audit: 100_000, pages: 2_000, signups: 40_000, messages: 10_000, activitiesPerDeal: 20 };
export const SMALL: Size = { contacts: 5_000, companies: 2_000, deals: 1_000, calls: 1_000, lines: 60, days: 730, audit: 10_000, pages: 2_000, signups: 4_000, messages: 1_000, activitiesPerDeal: 20 };

const STAGES = ["Qualified", "Demo", "Trial", "Proposal", "Contract"];
const PIPELINES = ["New customers", "Larger plans", "Partners"], OWNERS = 40, FORMS = 60, ACTIVITY = ["email", "call", "meeting", "note", "task"];

/** `main` and `search` are the files that Wrangler keeps for the two databases. */
export async function fillCompany(files: { main: string; search: string }, secret: string, size: Size, now = Date.now()): Promise<Record<string, number>> {
  const db = new DatabaseSync(files.main);
  const search = new DatabaseSync(files.search);
  const counts: Record<string, number> = {};
  const insert = writer(db, counts);
  const start = now - size.days * DAY;
  const company = (n: number) => idOf("company", n % size.companies);

  db.exec("PRAGMA foreign_keys = OFF; PRAGMA synchronous = OFF; BEGIN");
  search.exec("PRAGMA synchronous = OFF; BEGIN");

  const source = insert("sources", "id kind route label status allowed_actions last_ok_at created_at");
  for (const [kind, route, label] of [["hubspot", "direct", "HubSpot"], ["google_analytics", "direct", "Google Analytics"], ["search_console", "direct", "Google Search Console"], ["google_ads", "direct", "Google Ads"], ["ad_spend", "csv", "Ad spend"], ["posthog", "direct", "PostHog"], ["slack_channels", "direct", "Slack channels"], ["calls", "direct", "Call notes"]] as const) source(kind, kind, route, label, "connected", "[]", now - 3_600_000, start);

  const addCompany = insert("companies", "id source_id external_id name domain employees segment");
  for (let n = 0; n < size.companies; n++) addCompany(company(n), "hubspot", `${n}`, `${word(n)} ${pick(["Freight", "Clinics", "Foods", "Studios", "Supply"], n)} ${n}`, `company${n}.example`, 10 + (n % 900), pick(["Small", "Middle", "Large"], n));

  const addPerson = insert("people", "id source_id external_id company_id name email_hash email_encrypted");
  const addLead = insert("leads", "id source_id external_id company_id created_on qualified_on source campaign created_by_import");
  for (let from = 0; from < size.contacts; from += 1_000) {
    const sealed = await Promise.all(Array.from({ length: Math.min(1_000, size.contacts - from) }, async (_, i) => {
      const id = idOf("person", from + i);
      return { id, hash: await emailFingerprint(secret, personEmail(from + i)), email: await encryptText(secret, `person:${id}`, personEmail(from + i)) };
    }));
    sealed.forEach(({ id, hash, email }, i) => {
      const n = from + i;
      // A company's first contact comes on a day of its own, and the others any day after that.
      const born = spread(n % size.companies, size.days), day = n < size.companies ? born : born + spread(n, size.days - born, 3);
      const created = Math.min(start + day * DAY + (n % 86_400) * 1_000, now - 60_000);
      addPerson(id, "hubspot", `${n}`, company(n), personName(n), hash, email);
      addLead(idOf("lead", n), "hubspot", `${n}`, company(n), created, n % 7 === 0 && created + 5 * DAY < now ? created + 5 * DAY : null, pick(CHANNELS, spread(n, 997)), `campaign-${n % 40}`, n % 50 === 0 ? 1 : 0);
    });
  }

  await fillDeals(insert, size, now, secret);
  fillDays(insert, size.days, now);
  await fillWebsite(insert, size.pages, now);
  await fillTeam(insert, size, now, secret);

  const addCampaign = insert("campaigns", "id name channel starts_on ends_on budget link_tag status planned_leads links_json form_ids");
  for (let n = 0; n < 40; n++) addCampaign(idOf("campaign", n), `Campaign ${word(n)} ${n}`, n < CAMPAIGNS.linkedin_ads ? "LinkedIn" : "Google Ads", dayOf(now - (n + 5) * 10 * DAY), null, 1_000_000, `campaign-${n}`, n < 12 ? "running" : "ended", 200, JSON.stringify([{ id: "ad", label: "Ad", url: `${SITE}/?utm_campaign=campaign-${n}` }]), JSON.stringify([idOf("form", n)]));
  const addChange = insert("changes", "id happened_on kind title channel origin");
  for (let n = 0; n < 500; n++) addChange(idOf("change", n), dayOf(now - Math.floor(n * 1.4) * DAY), pick(["price", "page", "campaign"], n), `Changed ${pick(THINGS, n)}`, pick(CHANNELS, n), "person");
  const addMeeting = insert("meetings", "id source_id external_id company_id starts_at title guests_hash_json");
  for (let n = 0; n < size.calls; n++) addMeeting(idOf("meeting", n), "calls", `m${n}`, company(n), Math.round(start + spread(n, size.days) * DAY), `Meeting ${n}`, JSON.stringify([idOf("guest", n), idOf("guest", n + 1)]));

  const addCall = insert("calls", "id source_id external_id company_id deal_id title started_at minutes consent_confirmed read_state read_at");
  const addLine = insert("utterances", "id call_id position speaker_ref is_customer start_second text created_at");
  for (let n = 0; n < size.calls; n++) {
    const call = idOf("call", n);
    addCall(call, "calls", `${n}`, company(n), idOf("deal", n % size.deals), `Call ${n} with ${word(n)}`, Math.round(start + spread(n, size.days) * DAY), 30, 1, "read", now - DAY);
    // The customer is one of the company's own contacts, so that looking one up finds what they said.
    for (let i = 0; i < size.lines; i++) addLine(idOf("line", n * size.lines + i), call, i, i % 2 === 0 ? idOf("person", n) : "rep", i % 2 === 0 ? 1 : 0, i * 30, say(n * size.lines + i), now - DAY);
  }
  const addQuote = insert("quotes", "id utterance_id call_id company_id topic text summary said_on start_second approved_for_use created_at theme speaker_role_group company_type call_type is_strong exact");
  // Three quotes a call, in the way the nightly reading leaves them.
  for (let n = 0; n < size.calls; n++) {
    const day = dayOf(start + spread(n, size.days) * DAY);
    for (let i = 0; i < 3; i++) addQuote(idOf("quote", n * 3 + i), idOf("line", n * size.lines + i * 2), idOf("call", n), company(n), pick(TOPICS, n * 3 + i), say(n * size.lines + i * 2), "They said something about it.", day, i * 60, (n + i) % 9 === 0 ? 1 : 0, now - DAY, i === 2 ? null : pick(THEMES, n + i), n % 3 === 0 ? pick(ROLE_GROUPS, n) : null, pick(["Small", "Middle", "Large"], n % size.companies), n % 4 === 0 ? "customer" : "sales", n % 10 === i ? 1 : 0, 1);
  }

  const addFact = insert("facts", "id key type statement status review_by approved_at");
  const addFactSource = insert("fact_sources", "id fact_id kind ref quote seen_at");
  const kinds = ["price", "product", "proof", "competitor", "persona", "positioning"];
  for (let n = 0; n < 320; n++) {
    const type = pick(kinds, n);
    addFact(idOf("fact", n), `${type}.item_${n}`, type, `Our ${type} number ${n} covers ${pick(THINGS, n)}.`, n < 300 ? "approved" : "draft", dayOf(now + (30 + n) * DAY), n < 300 ? now - n * DAY : null);
    for (let i = 0; i < 2; i++) addFactSource(idOf(`fact-source${i}-`, n), idOf("fact", n), "document", `document-${n % 30}`, say(n), now - n * DAY);
  }
  fillPlaybook(insert, now);
  const addDocument = insert("documents", "id slug title markdown version");
  for (let n = 0; n < 30; n++) for (let version = 1; version <= 5; version++) addDocument(idOf(`document${version}-`, n), `document-${n}`, `Guide ${n}`, `# Guide ${n}\n\n${Array.from({ length: 80 }, (_, i) => say(n * 100 + i)).join("\n\n")}`, version);

  const addRun = insert("sync_runs", "id source_id started finished rows_in status");
  for (let d = 1; d < size.days; d++) for (const id of ["hubspot", "google_analytics", "search_console", "google_ads", "posthog", "slack_channels"]) addRun(idOf(`run-${id}-`, d), id, now - d * DAY, now - d * DAY + 60_000, 200, "ok");
  // The CRM is read to the end, activity too, so the follow-ups can tell who got an answer.
  db.prepare("UPDATE sources SET activity_kinds = ? WHERE id = 'hubspot'").run(JSON.stringify(ACTIVITY));
  const addCursor = insert("sync_cursors", "id source_id object updated_through");
  for (const object of [...ACTIVITY.map((kind) => `activity_${kind}`), "contacts", "companies", "deals"]) addCursor(`cursor-${object}`, "hubspot", object, now - 3_600_000);
  const addAudit = insert("audit_events", "id happened_at actor_id action target_kind result ip_hash");
  for (let n = 0; n < size.audit; n++) addAudit(idOf("audit", n), Math.round(start + (n / size.audit) * (now - start)), idOf("former", n % 30), pick(["sign_in", "answer.save", "fact.save", "sign_out"], n), "person", "ok", idOf("address", n % 30));
  db.exec("COMMIT");

  // The word search, in the order and with the marks that updateIndex() in src/ask/words.ts leaves.
  const words = search.prepare("INSERT INTO search_text (kind, ref, body) VALUES (?, ?, ?)");
  for (const [kind, from] of [["line", "utterances WHERE is_customer = 1"], ["quote", "quotes"]] as const) {
    let last: { row: number; id: string; made: number } | null = null;
    for (const one of db.prepare(`SELECT rowid AS row, id, created_at AS made, text FROM ${from} ORDER BY rowid`).iterate() as Iterable<{ row: number; id: string; made: number; text: string }>) {
      words.run(kind, one.id, one.text);
      last = { row: one.row, id: one.id, made: one.made };
      counts.search_text = (counts.search_text ?? 0) + 1;
    }
    if (last) words.run("ask_mark", kind, JSON.stringify(last));
  }
  search.exec("COMMIT");
  for (const file of [db, search]) { file.exec("PRAGMA wal_checkpoint(TRUNCATE)"); file.close(); }
  return counts;
}

/** The first owner gets the most answers one person may keep, which is the slowest that Ask can be. The others keep room to save more. */
export function saveAnswers(main: string, first: number, others: number, now = Date.now()): void {
  const db = new DatabaseSync(main);
  const add = db.prepare("INSERT INTO outputs (id, module, kind, subject_ref, body_json, sources_json, status, created_at) VALUES (?, 'ask', 'answer', ?, ?, ?, 'draft', ?)");
  db.exec("BEGIN");
  const people = db.prepare("SELECT id FROM user ORDER BY created_at, rowid").all() as { id: string }[];
  people.forEach(({ id }, p) => {
    for (let n = 0; n < (p === 0 ? first : others); n++) {
      const quotes = Array.from({ length: 4 }, (_, i) => ({ id: `q${i + 1}`, kind: "quote", label: `Call ${n}`, detail: null, link: null }));
      const body = { kind: "plain", question: "What do customers say about price?", lines: quotes.map(({ id: source }, i) => [{ kind: "quote", text: say(n * 7 + i), source }]), notes: [], table: null, next: null, askedAt: new Date(now - n * DAY).toISOString(), sample: false };
      add.run(idOf(`answer${p}-`, n), `user:${id}`, JSON.stringify(body), JSON.stringify(quotes), now - n * DAY);
    }
  });
  db.exec("COMMIT; PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
}

/**
 * Leaves "save the finished weeks" as the only job that is due, so that the app's own
 * scheduler can run it for real without also syncing tools that aren't connected.
 */
export function makeOnlyWeeksDue(main: string, now = Date.now()): void {
  const db = new DatabaseSync(main);
  db.prepare("UPDATE workspace SET created_at = ?").run(now - 30 * DAY);
  const done = db.prepare("INSERT INTO jobs (id, name, last_due_key, last_ok_at) VALUES (?, ?, '9999-12-31T00:00', ?) ON CONFLICT (name) DO UPDATE SET last_due_key = excluded.last_due_key");
  [...CORE_JOBS.filter((name) => name !== "save_weeks"), ...MODULE_JOBS].forEach((name, n) => done.run(idOf("job", n), name, now));
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
}

/** Deals as src/sync writes them: with their owner, pipeline and stage, all that changed, and who wrote, called and met. */
async function fillDeals(insert: Insert, size: Size, now: number, secret: string): Promise<void> {
  const start = now - size.days * DAY;
  const addOwner = insert("owners", "id source_id external_id name email_hash is_active");
  for (let n = 0; n < OWNERS; n++) addOwner(idOf("owner", n), "hubspot", `${n}`, personName(900_000 + n), await emailFingerprint(secret, `owner${n}@harborlane.example`), n < 30 ? 1 : 0);
  const addPipeline = insert("pipelines", "id source_id external_id name position"), addStage = insert("stages", "id source_id external_id pipeline_id name position is_open is_won");
  PIPELINES.forEach((name, p) => {
    addPipeline(idOf("pipeline", p), "hubspot", `${p}`, name, p);
    [...STAGES, "Won", "Lost"].forEach((stage, i) => addStage(idOf(`stage${p}-`, i), "hubspot", `${p}|${i}`, idOf("pipeline", p), stage, i, i < STAGES.length ? 1 : 0, stage === "Won" ? 1 : 0));
  });
  const addForm = insert("forms", "id source_id external_id name kind");
  for (let n = 0; n < FORMS; n++) addForm(idOf("form", n), "hubspot", `${n}`, `Form ${word(n)}`, "hubspot");

  const addDeal = insert("deals", "id source_id external_id company_id name owner_ref owner_id pipeline_id stage_id stage amount currency created_on closed_at close_date source is_open is_won");
  const addEvent = insert("deal_events", "id source_id external_id deal_id field old_value new_value happened_at origin");
  const addActivity = insert("activities", "id source_id external_id kind direction happened_at owner_id company_id deal_id person_id outcome subject");
  for (let n = 0; n < size.deals; n++) {
    const id = idOf("deal", n), company = idOf("company", n % size.companies), pipeline = n % PIPELINES.length, owner = spread(n, OWNERS, 3);
    const created = start + spread(n, size.days) * DAY + (n % 86_400) * 1_000;
    const step = Math.min(9 * DAY, (now - created) / 13);
    const over = created + 90 * DAY < now && n % 10 >= 3;
    const won = over && n % 10 <= 5;
    const amount = 200_000 + spread(n, 4_000) * 1_000;
    const last = over ? (won ? "Won" : "Lost") : "Contract", at = over ? (won ? 5 : 6) : 4;
    const closing = (i: number) => dayOf(created + (60 + i * 25) * DAY);
    let count = 0;
    const event = (field: string, before: Value, after: Value, when: number) => { const time = Math.round(created + when * step); addEvent(idOf(`event${count++}-`, n), "hubspot", `${n}|${field}|${new Date(time).toISOString()}`, id, field, before, after, time, "crm"); };
    addDeal(id, "hubspot", `${n}`, company, `${word(n)} rollout ${n}`, personName(900_000 + owner), idOf("owner", owner), idOf("pipeline", pipeline), idOf(`stage${pipeline}-`, at), last, amount, "USD", created, over ? Math.round(created + 9 * step) : null, closing(2), pick(CHANNELS, spread(n, 997)), over ? 0 : 1, won ? 1 : 0);
    event("created", null, null, 0);
    event("stage", null, STAGES[0]!, 0);
    for (let i = 1; i < STAGES.length; i++) event("stage", STAGES[i - 1]!, STAGES[i]!, i * 1.5);
    if (over) event("stage", "Contract", last, 9);
    event("amount", null, String(amount - 50_000), 0);
    event("amount", String(amount - 50_000), String(amount + 30_000), 3);
    event("amount", String(amount + 30_000), String(amount), 7);
    event("close_date", null, closing(0), 0);
    event("close_date", closing(0), closing(1), 4);
    event("close_date", closing(1), closing(2), 8);
    // Emails both ways, calls, meetings, tasks and notes, from the first day to the close, or to about now for an open deal.
    const until = over ? created + 9 * step : now - (n % 40) * DAY;
    for (let i = 0; i < size.activitiesPerDeal; i++) {
      const kind = pick(["email", "email", "call", "email", "meeting", "task", "note"], n + i), time = Math.round(created + (Math.max(until - created, 0) * i) / size.activitiesPerDeal);
      addActivity(idOf(`activity${i}-`, n), "hubspot", `${kind}:${n * 100 + i}`, kind, kind === "email" ? (i % 2 === 0 ? "out" : "in") : kind === "call" ? "out" : null, time, idOf("owner", owner), company, id, idOf("person", n % size.contacts), kind === "call" ? pick(["Connected", "No answer", "Left voicemail"], i) : kind === "meeting" || kind === "task" ? "Completed" : null, kind === "note" ? null : `About ${pick(THINGS, n + i)}`);
    }
  }
  // Contacts who never got a deal hear from the team too.
  for (let n = size.deals; n < size.contacts; n += 2) addActivity(idOf("activity-contact", n), "hubspot", `email:c${n}`, "email", "out", now - spread(n, 700) * DAY, idOf("owner", n % 30), idOf("company", n % size.companies), null, idOf("person", n), null, `About ${pick(THINGS, n)}`);
}

/** The approved answers behind the Playbook pages, as the forms there save them. */
function fillPlaybook(insert: Insert, now: number): void {
  const add = insert("facts", "id key type statement value_json status review_by approved_at audience say_line");
  const fact = (type: string, n: number, value: object, sayLine: string | null = null) => add(idOf(`fact-${type}`, n), `${type}.item_${n}`, type, say(n), JSON.stringify(value), "approved", dayOf(now + 60 * DAY), now - n * DAY, n % 8 === 0 ? "internal" : "public", sayLine);
  for (let n = 0; n < 200; n++) fact("buyer_question", n, { question: `Can we change ${pick(THINGS, n)} for ${word(n)}?`, topic: pick(["Getting started", "Price", "Security", "Support"], n) }, `Yes, that takes ${n + 1} minutes.`);
  for (let n = 0; n < 100; n++) fact("feature", n, { state: pick(["live", "live", "coming", "planned", "not_offered"], n), part: pick(["Schedule", "Messages", "Hours and pay"], n), demo: say(n) });
  for (let n = 0; n < 60; n++) fact("message_rule", n, { kind: pick(["story", "use", "avoid", "undecided"], n), ...(n % 4 === 0 && { order: n / 4 + 1 }), ...(n % 4 === 2 && { instead: "your people" }) });
  for (let n = 0; n < 20; n++) fact("competitor", 1_000 + n, { name: `${word(500 + n)} Tools`, good_at: [say(n)], stops: [say(n + 1)], our_edge: [say(n + 2), say(n + 3)], ask_them: [`How long does it take to change ${pick(THINGS, n)}?`] });
  add(idOf("fact-website", 0), "company.website", "company", `Our website is ${SITE}.`, JSON.stringify({ url: SITE }), "approved", null, now, "public", null);
}
