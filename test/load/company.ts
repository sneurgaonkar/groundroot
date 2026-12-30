// A made-up company at the size in docs/plan.md, "Speed and size targets":
// 50,000 contacts, 10,000 deals with their history, 10,000 calls of 60 lines,
// and two years of daily numbers. It is written straight into the two local
// databases, before the app starts, because loading it through the app would
// take hours. Nothing here is a real person, company or address.
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { emailFingerprint, encryptText } from "../../src/core/crypto.ts";

export type Size = { contacts: number; companies: number; deals: number; calls: number; lines: number; days: number; audit: number };
export const FULL: Size = { contacts: 50_000, companies: 20_000, deals: 10_000, calls: 10_000, lines: 60, days: 730, audit: 100_000 };
export const SMALL: Size = { contacts: 5_000, companies: 2_000, deals: 1_000, calls: 1_000, lines: 60, days: 730, audit: 10_000 };

const DAY = 86_400_000;
/** The same on every run, and in no order, like the random ids the app makes. */
export const idOf = (kind: string, n: number): string => createHash("md5").update(`${kind}${n}`).digest("hex");
/** Spreads n over a range without a pattern that a person would notice. */
const spread = (n: number, range: number, salt = 0): number => (n * 7919 + salt * 104_729) % range;
const pick = <T>(list: readonly T[], n: number): T => list[n % list.length]!;

const SYLLABLES = ["ba", "do", "fe", "gi", "ku", "la", "mo", "ne", "pi", "ra", "su", "ta", "vo", "we", "zi", "yo"] as const;
const word = (n: number): string => { const text = pick(SYLLABLES, n) + pick(SYLLABLES, Math.floor(n / 16)) + pick(SYLLABLES, Math.floor(n / 256)); return text[0]!.toUpperCase() + text.slice(1); };
/** One of a million made-up words, another for each n. */
const rare = (n: number, salt: number): string => { const at = spread(n, 1_000_003, salt); return word(at % 4096) + word(Math.floor(at / 4096)).toLowerCase(); };
/** No two of the first 16 million share a name. */
export const personName = (n: number): string => `${word(n % 4096)}n ${word(Math.floor(n / 4096) * 37 + (n % 4096) * 5)}sk`;
export const personEmail = (n: number): string => `contact${n}@company${n % 20_000}.example`;

const CHANNELS = ["LinkedIn", "Google Ads", "Organic search", "Referral", "Email", "Events"];
const STAGES = ["qualified", "demo", "trial", "proposal", "contract"];
const TOPICS = ["reason to buy", "objection", "price", "competitor", "timing", "missing feature", "praise"];
const OPENINGS = ["We looked at", "Our team keeps asking about", "Honestly I worry about", "Last year we changed", "Nobody here enjoys", "The board wants to see", "I would pay more for", "It took us weeks to fix", "Everyone liked", "We still do by hand"];
const THINGS = ["the price of the yearly plan", "the evening shift schedule", "how fast support answers", "the export to our payroll tool", "the reports for each site", "the phone app for drivers", "the time it takes to train people", "what the competitor offered us", "the contract length", "the holiday calendar"];
const ENDINGS = ["before the summer starts", "since two managers left", "because the old tool was slow", "and it saves an hour a day", "but only for the smaller sites", "so we need an answer this month", "which surprised me a little", "after the first pilot", "when we compared three tools", "and that decides it for us"];
/**
 * No part is longer than seven words, and a made-up word stands between them. So eight words in a row are
 * hardly ever said by two people, as in real calls. The app takes eight in a row for a copy.
 */
export const say = (n: number): string => `${pick(OPENINGS, spread(n, 1_009))} ${rare(n, 0)} ${pick(THINGS, spread(n, 1_013, 1))} ${rare(n, 1)} ${pick(ENDINGS, spread(n, 1_019, 2))} ${rare(n, 2)}, about ${n % 90 + 2} times.`;

type Value = string | number | null;

/** `main` and `search` are the files that Wrangler keeps for the two databases. */
export async function fillCompany(files: { main: string; search: string }, secret: string, size: Size, now = Date.now()): Promise<Record<string, number>> {
  const db = new DatabaseSync(files.main);
  const search = new DatabaseSync(files.search);
  const counts: Record<string, number> = {};
  const insert = (table: string, columns: string[]) => {
    const statement = db.prepare(`INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`);
    return (...row: Value[]) => { statement.run(...row); counts[table] = (counts[table] ?? 0) + 1; };
  };
  const start = now - size.days * DAY;
  const company = (n: number) => idOf("company", n % size.companies);
  const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

  db.exec("PRAGMA foreign_keys = OFF; PRAGMA synchronous = OFF; BEGIN");
  search.exec("PRAGMA synchronous = OFF; BEGIN");

  const source = insert("sources", ["id", "kind", "route", "label", "status", "allowed_actions", "last_ok_at", "created_at"]);
  for (const [kind, route, label] of [["hubspot", "direct", "HubSpot"], ["google_analytics", "direct", "Google Analytics"], ["search_console", "direct", "Google Search Console"], ["ad_spend", "csv", "Ad spend"], ["calls", "direct", "Call notes"]] as const) source(kind, kind, route, label, "connected", "[]", now - 3_600_000, start);

  const addCompany = insert("companies", ["id", "source_id", "external_id", "name", "domain", "employees", "segment"]);
  for (let n = 0; n < size.companies; n++) addCompany(company(n), "hubspot", `${n}`, `${word(n)} ${pick(["Freight", "Clinics", "Foods", "Studios", "Supply"], n)} ${n}`, `company${n}.example`, 10 + (n % 900), pick(["Small", "Middle", "Large"], n));

  const addPerson = insert("people", ["id", "source_id", "external_id", "company_id", "name", "email_hash", "email_encrypted"]);
  const addLead = insert("leads", ["id", "source_id", "external_id", "company_id", "created_on", "qualified_on", "source", "campaign", "created_by_import"]);
  for (let from = 0; from < size.contacts; from += 1_000) {
    const sealed = await Promise.all(Array.from({ length: Math.min(1_000, size.contacts - from) }, async (_, i) => {
      const id = idOf("person", from + i);
      return { id, hash: await emailFingerprint(secret, personEmail(from + i)), email: await encryptText(secret, `person:${id}`, personEmail(from + i)) };
    }));
    sealed.forEach(({ id, hash, email }, i) => {
      const n = from + i;
      const created = start + spread(n, size.days) * DAY + (n % 86_400) * 1_000;
      addPerson(id, "hubspot", `${n}`, company(n), personName(n), hash, email);
      addLead(idOf("lead", n), "hubspot", `${n}`, company(n), created, n % 7 === 0 && created + 5 * DAY < now ? created + 5 * DAY : null, pick(CHANNELS, spread(n, 997)), `campaign-${n % 40}`, n % 50 === 0 ? 1 : 0);
    });
  }

  const addDeal = insert("deals", ["id", "source_id", "external_id", "company_id", "name", "stage", "amount", "currency", "created_on", "closed_at", "close_date", "source", "is_open", "is_won"]);
  const addEvent = insert("deal_events", ["id", "source_id", "external_id", "deal_id", "field", "old_value", "new_value", "happened_at", "origin"]);
  for (let n = 0; n < size.deals; n++) {
    const id = idOf("deal", n);
    const created = start + spread(n, size.days) * DAY + (n % 86_400) * 1_000;
    const step = Math.min(9 * DAY, (now - created) / 13);
    const over = created + 90 * DAY < now && n % 10 >= 3;
    const won = over && n % 10 <= 5;
    const amount = 200_000 + spread(n, 4_000) * 1_000;
    const last = over ? (won ? "won" : "lost") : "contract";
    const closing = (i: number) => dayOf(created + (60 + i * 25) * DAY);
    let count = 0;
    const event = (field: string, before: string | null, after: string | null, at: number) => addEvent(idOf(`event${count++}-`, n), "hubspot", `${n}-${count}`, id, field, before, after, Math.round(created + at * step), "crm");
    addDeal(id, "hubspot", `${n}`, company(n), `${word(n)} rollout ${n}`, last, amount, "USD", created, over ? Math.round(created + 9 * step) : null, closing(2), pick(CHANNELS, spread(n, 997)), over ? 0 : 1, won ? 1 : 0);
    event("created", null, null, 0);
    event("stage", null, STAGES[0]!, 0);
    for (let i = 1; i < STAGES.length; i++) event("stage", STAGES[i - 1]!, STAGES[i]!, i * 1.5);
    if (over) event("stage", "contract", last, 9);
    event("amount", null, String(amount - 50_000), 0);
    event("amount", String(amount - 50_000), String(amount + 30_000), 3);
    event("amount", String(amount + 30_000), String(amount), 7);
    event("close_date", null, closing(0), 0);
    event("close_date", closing(0), closing(1), 4);
    event("close_date", closing(1), closing(2), 8);
  }

  const addDay = insert("daily_metrics", ["id", "source_id", "external_id", "day", "source", "metric", "dimensions_json", "value", "is_final"]);
  for (let d = 0; d < size.days; d++) {
    const day = dayOf(start + (d + 1) * DAY);
    const add = (sourceId: string, metric: string, i: number, dimensions: object, value: number) => addDay(idOf(`${metric}${d}-`, i), sourceId, `${day}|${metric}|${i}`, day, sourceId === "ad_spend" ? "linkedin_ads" : sourceId, metric, JSON.stringify(dimensions), value, 1);
    for (let i = 0; i < 10; i++) {
      add("google_analytics", "sessions", i, { channel: `Channel ${i}` }, 40 + ((d * 13 + i * 7) % 200));
      add("google_analytics", "key_events", i, { channel: `Channel ${i}` }, (d * 5 + i) % 20);
    }
    for (let i = 0; i < 2; i++) add("search_console", "search_clicks", i, { brand: i === 0 ? "yes" : "no" }, 30 + ((d * 11 + i) % 90));
    for (let i = 0; i < 20; i++) add("ad_spend", "ad_spend", i, { campaign: `campaign-${i}`, currency: "USD" }, 1_000 + ((d * 17 + i * 31) % 9_000));
  }

  const addCampaign = insert("campaigns", ["id", "name", "channel", "starts_on", "ends_on", "budget", "link_tag", "status"]);
  for (let n = 0; n < 40; n++) addCampaign(idOf("campaign", n), `Campaign ${word(n)} ${n}`, pick(CHANNELS, n), dayOf(now - (n + 5) * 10 * DAY), null, 1_000_000, `campaign-${n}`, n < 12 ? "running" : "ended");
  const addChange = insert("changes", ["id", "happened_on", "kind", "title", "channel", "origin"]);
  for (let n = 0; n < 500; n++) addChange(idOf("change", n), dayOf(now - Math.floor(n * 1.4) * DAY), pick(["price", "page", "campaign"], n), `Changed ${pick(THINGS, n)}`, pick(CHANNELS, n), "person");
  const addMeeting = insert("meetings", ["id", "source_id", "external_id", "company_id", "starts_at", "title", "guests_hash_json"]);
  for (let n = 0; n < size.calls; n++) addMeeting(idOf("meeting", n), "calls", `m${n}`, company(n), Math.round(start + spread(n, size.days) * DAY), `Meeting ${n}`, JSON.stringify([idOf("guest", n), idOf("guest", n + 1)]));

  const addCall = insert("calls", ["id", "source_id", "external_id", "company_id", "deal_id", "title", "started_at", "minutes", "consent_confirmed", "read_state", "read_at"]);
  const addLine = insert("utterances", ["id", "call_id", "position", "speaker_ref", "is_customer", "start_second", "text", "created_at"]);
  for (let n = 0; n < size.calls; n++) {
    const call = idOf("call", n);
    addCall(call, "calls", `${n}`, company(n), idOf("deal", n % size.deals), `Call ${n} with ${word(n)}`, Math.round(start + spread(n, size.days) * DAY), 30, 1, "read", now - DAY);
    // The customer is one of the company's own contacts, so that looking one up finds what they said.
    for (let i = 0; i < size.lines; i++) addLine(idOf("line", n * size.lines + i), call, i, i % 2 === 0 ? idOf("person", n) : "rep", i % 2 === 0 ? 1 : 0, i * 30, say(n * size.lines + i), now - DAY);
  }
  const addQuote = insert("quotes", ["id", "utterance_id", "call_id", "company_id", "topic", "text", "summary", "said_on", "start_second", "approved_for_use", "created_at"]);
  // Three quotes a call, in the way the nightly reading leaves them.
  for (let n = 0; n < size.calls; n++) {
    const day = dayOf(start + spread(n, size.days) * DAY);
    for (let i = 0; i < 3; i++) addQuote(idOf("quote", n * 3 + i), idOf("line", n * size.lines + i * 2), idOf("call", n), company(n), pick(TOPICS, n * 3 + i), say(n * size.lines + i * 2), "They said something about it.", day, i * 60, (n + i) % 9 === 0 ? 1 : 0, now - DAY);
  }

  const addFact = insert("facts", ["id", "key", "type", "statement", "status", "review_by", "approved_at"]);
  const addFactSource = insert("fact_sources", ["id", "fact_id", "kind", "ref", "quote", "seen_at"]);
  const kinds = ["price", "product", "proof", "competitor", "persona", "positioning"];
  for (let n = 0; n < 320; n++) {
    const type = pick(kinds, n);
    addFact(idOf("fact", n), `${type}.item_${n}`, type, `Our ${type} number ${n} covers ${pick(THINGS, n)}.`, n < 300 ? "approved" : "draft", dayOf(now + (30 + n) * DAY), n < 300 ? now - n * DAY : null);
    for (let i = 0; i < 2; i++) addFactSource(idOf(`fact-source${i}-`, n), idOf("fact", n), "document", `document-${n % 30}`, say(n), now - n * DAY);
  }
  const addDocument = insert("documents", ["id", "slug", "title", "markdown", "version"]);
  for (let n = 0; n < 30; n++) for (let version = 1; version <= 5; version++) addDocument(idOf(`document${version}-`, n), `document-${n}`, `Guide ${n}`, `# Guide ${n}\n\n${Array.from({ length: 80 }, (_, i) => say(n * 100 + i)).join("\n\n")}`, version);

  const addRun = insert("sync_runs", ["id", "source_id", "started", "finished", "rows_in", "status"]);
  for (let d = 1; d < size.days; d++) for (const id of ["hubspot", "google_analytics", "search_console"]) addRun(idOf(`run-${id}-`, d), id, now - d * DAY, now - d * DAY + 60_000, 200, "ok");
  const addAudit = insert("audit_events", ["id", "happened_at", "actor_id", "action", "target_kind", "result", "ip_hash"]);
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
  ["tidy_up", "sync_sources", "sync_sources_monday", "check_facts", "start_backup", "module:ask", "module:voices", "search_by_meaning"].forEach((name, n) => done.run(idOf("job", n), name, now));
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
}
