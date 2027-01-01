// What people and nights leave behind: signups, team messages, topics, drafts,
// shared files, AI answers, clean-up and chats. Each table is as full as the
// app lets it get, and where it sets no limit, as two busy years would make it.
import { DatabaseSync } from "node:sqlite";
import { MOST_CALLS, MOST_QUESTIONS } from "../../src/core/api/answers.ts";
import { emailFingerprint, fingerprint } from "../../src/core/crypto.ts";
import { PROPOSAL_KINDS, WRITABLE } from "../../src/cleanup/kinds.ts";
import { KEPT } from "./known.ts";
import { DAY, dayOf, idOf, pick, rare, say, spread, text, THINGS, word, writer, type Insert } from "./made-up.ts";

export type TeamSize = { contacts: number; companies: number; signups: number; messages: number };
const MOST_TOPICS = 500, MOST_DRAFTS = 300, MOST_FILES = 300, MOST_VERSIONS = 10, MOST_TURNS = 50;
export const RULES = { signup: "signed_up", steps: [{ name: "Made a schedule", event: "schedule_made" }, { name: "Invited the team", event: "team_invited" }, { name: "Published a week", event: "week_published" }], use: "shift_filled", domains: ["harborlane.example"], testers: [], dailyTotals: true };

export async function fillTeam(insert: Insert, size: TeamSize, now: number, secret: string): Promise<void> {
  const addSignup = insert("signups", "id source_id external_id signed_up_at last_seen_at company_id lead_id steps_json left_out");
  for (let n = 0; n < size.signups; n++) {
    const at = now - spread(n, 730 * 24) * 3_600_000 - (n % 3_600) * 1_000, contact = n % 3 === 0 ? spread(n, size.contacts) : null;
    const steps = Object.fromEntries((["s1", "s2", "s3", "use"] as const).slice(0, n % 5).map((name, i) => [name, Math.min(now, at + (i + 1) * 5 * 3_600_000)]));
    addSignup(idOf("signup", n), "posthog", `${idOf("signup-person", n)}|${idOf("signup-email", n)}`, at, Math.min(now, at + spread(n, 60) * DAY), contact === null ? null : idOf("company", contact % size.companies), contact === null ? null : idOf("lead", contact), JSON.stringify(steps), n % 12 === 0 ? pick(["staff", "domain", "tester"], n) : null);
  }
  const addMessage = insert("team_messages", "id source_id external_id channel text link said_at role_group");
  for (let n = 0; n < size.messages; n++) addMessage(idOf("message", n), "slack_channels", `C${n % 10}:${n}|${idOf("teammate", n % 40)}`, pick(["product", "sales", "support", "launches"], n), text(n, 1 + (n % 3)), null, now - Math.floor((n / size.messages) * KEPT.messageDays * DAY), pick(["product", "sales", "team"], n));

  const addQuestion = insert("ai_questions", "id question is_active");
  for (let n = 0; n < MOST_QUESTIONS; n++) addQuestion(idOf("ai-question", n), `Which tool is best for ${pick(THINGS, n)} at ${word(n)}?`, 1);
  const addAnswer = insert("ai_answers", "id question_id provider model month asked_at answer named_json cited_json claims_json");
  const [year, month] = dayOf(now).split("-").map(Number) as [number, number];
  // Three assistants for two years of months. Each asks every question, which stays under its limit for a month.
  for (let back = 0; back < 24; back++) for (const [p, provider] of (["openai", "anthropic", "perplexity"] as const).entries()) for (let q = 0; q < Math.min(MOST_QUESTIONS, MOST_CALLS); q++) {
    const first = Date.UTC(year, month - 1 - back, 1), n = back * 90 + p * 30 + q, names = [0, 1, 2, 3].slice(0, 1 + (n % 4)).map((i) => ((i + n) % 5 === 0 ? { name: "Harbor Lane Software", own: true } : { name: `${word(500 + i + (q % 9))} Tools`, own: false }));
    const cited = names.map(({ name, own }, i) => ({ url: own ? "https://harborlane.example/" : `https://${word(500 + i).toLowerCase()}.example/page-${q}`, title: name, own }));
    addAnswer(idOf("ai-answer", n), idOf("ai-question", q), provider, "made-up model", new Date(first).toISOString().slice(0, 7), first + 13 * 3_600_000, text(n, 12), JSON.stringify(names), JSON.stringify(cited), JSON.stringify({ checked: true, skipped: 0, found: n % 15 === 0 ? [{ id: `claim-${n}`, sentence: say(n), factId: idOf("fact", n % 300), state: n % 30 === 0 ? "open" : "fine", by: null, at: null }] : [] }));
  }
  const addAiRun = insert("ai_runs", "id created_at module model tokens_in tokens_out cost_estimate status");
  for (let n = 0; n < 730 * 40; n++) addAiRun(idOf("ai-run", n), now - Math.floor(n / 40) * DAY - (n % 40) * 60_000, pick(["ask", "voices", "write", "answers:openai"], n), "made-up model", 3_000, 400, 0.0001, "ok");

  const addFile = insert("library_items", "id kind title purpose needs works_with body status");
  for (let n = 0; n < MOST_FILES; n++) addFile(idOf("file", n), pick(["skill", "prompt", "recipe"], n), `${pick(THINGS, n)}, ${word(n)}`, say(n), null, JSON.stringify(["Any assistant"]), text(n, 60), pick(["approved", "approved", "approved", "waiting", "retired"], n));

  // A thousand of each kind wait, which is the most, and two years of answered ones stay.
  const addProposal = insert("proposals", "id target_tool record_ref field old_value new_value why status kind connection_id record_kind external_id batch_id decided_at applied_at");
  for (const [k, kind] of PROPOSAL_KINDS.entries()) for (let n = 0; n < 4_000; n++) {
    const about = kind === "duplicate_contact" ? "contact" : kind === "duplicate_company" || kind === "no_domain" ? "company" : "deal";
    const done = n >= 1_000, isChange = WRITABLE.includes(kind) && n % 3 === 0, at = now - spread(n, 700) * DAY;
    // Three of every ten deals are open, and only those can be quiet.
    const record = about === "deal" ? Math.floor(n / 3) * 10 + (n % 3) : n;
    addProposal(idOf(`proposal${k}-`, n), "hubspot", idOf(about, record), about === "deal" ? "closedate" : "record", about === "deal" ? dayOf(now - 90 * DAY) : null, done && isChange ? dayOf(now + 30 * DAY) : null, `Nothing on this ${about} has changed since ${dayOf(now - 100 * DAY)}.`, !done ? "open" : isChange ? "applied" : "dismissed", kind, "hubspot", about, `${record}`, done && isChange ? idOf("batch", Math.floor(n / 100)) : null, done ? at : null, done && isChange ? at : null);
  }

  // Of the kinds that nothing in this company sets off, so that a run of the clock leaves them alone.
  const addAutomation = insert("automations", "id name trigger_kind trigger_json action_kind action_json enabled");
  const addAct = insert("automation_runs", "id created_at automation_id event_key happened_at status error_code");
  for (let n = 0; n < 10; n++) {
    addAutomation(idOf("automation", n), `When a review is approved, note it as ${word(n)}.`, "review_approved", '{"amount":null}', "add_change", '{"names":false}', 1);
    for (let i = 0; i < KEPT.runDays * KEPT.runsADay; i++) { const at = now - Math.floor(i / KEPT.runsADay) * DAY; addAct(idOf(`act${n}-`, i), at, idOf("automation", n), `event-${i}`, at, i % 20 === 0 ? "failed" : "ok", i % 20 === 0 ? "automation_stopped" : null); }
  }

  const addTopic = insert("topics", "id title brief status origin origin_ref fingerprint due_on");
  for (let n = 0; n < MOST_TOPICS; n++) { const title = `${pick(THINGS, n)} for ${rare(n, 5)}`; addTopic(idOf("topic", n), title, say(n), pick(["idea", "planned", "writing", "done", "dropped"], n), pick(["search", "question", "person"], n), null, await fingerprint(secret, "topic", title), n % 5 === 1 ? dayOf(now + spread(n, 60) * DAY) : null); }
}

/** What belongs to somebody, once the people have signed up: chats, drafts, and who is who in the CRM. */
export async function fillPeople(main: string, secret: string, chatsEach: number, now = Date.now()): Promise<Record<string, number>> {
  const db = new DatabaseSync(main), counts: Record<string, number> = {}, insert = writer(db, counts);
  db.exec("PRAGMA synchronous = OFF; BEGIN");
  db.prepare("UPDATE workspace SET signup_rules_json = ?").run(JSON.stringify(RULES));
  const people = db.prepare("SELECT id, name, role, email FROM user ORDER BY created_at, rowid").all() as { id: string; name: string; role: string; email: string }[];
  // Each has the same email address in the CRM, which is how the app knows who they are there.
  const owns = db.prepare("UPDATE owners SET email_hash = ? WHERE external_id = ?");
  for (const [n, { email }] of people.slice(0, 40).entries()) owns.run(await emailFingerprint(secret, email), `${n}`);

  const addChat = insert("chats", "id user_id title last_at"), addTurn = insert("chat_turns", "id created_at chat_id position question answer_json looked_at_json");
  people.forEach(({ id: person }, p) => {
    for (let n = 0; n < chatsEach; n++) {
      const chat = idOf(`chat${p}-`, n), at = now - Math.floor((n / chatsEach) * 89 * DAY);
      addChat(chat, person, "What do customers say about price?", at);
      // The first chat of each person is as long as one can get.
      for (let i = 1; i <= (n === 0 ? MOST_TURNS - 1 : 1 + (n % 6)); i++) {
        const sources = Array.from({ length: 4 }, (_, s) => ({ id: `q${s + 1}`, kind: "quote", label: `Call ${n}`, detail: null, link: null }));
        const answer = { kind: "answer", question: "What do customers say about price?", lines: sources.map(({ id: source }, s) => [{ kind: "text", text: say(n * 7 + s), source: null }, { kind: "quote", text: say(n * 11 + i + s), source }]), notes: [], table: null, sources, next: null, askedAt: new Date(at).toISOString(), sample: false };
        addTurn(idOf(`turn${p}-${n}-`, i), at, chat, i, answer.question, JSON.stringify(answer), JSON.stringify({ lookups: [{ kind: "words", phrases: ["price"], topic: null, when: null }], reading: null, sawCalls: true }));
      }
    }
  });
  const writers = people.filter(({ role }) => role !== "reader");
  const addDraft = insert("outputs", "id created_at updated_at module kind body_json sources_json status created_by");
  for (let n = 0; n < MOST_DRAFTS; n++) {
    const savedBy = pick(writers, n).id, at = now - n * 2 * DAY, savedAt = new Date(at).toISOString(), title = `${pick(THINGS, n)} for ${word(n)}`;
    const version = (i: number) => ({ title, text: text(n * 11 + i, 30), savedAt, savedBy });
    addDraft(idOf("draft", n), at, at, "write", "draft", JSON.stringify({ ...version(0), recipe: "blog-post", email: false, check: [], notes: [], typed: say(n), reads: { facts: ["price", "product"], quotes: ["price"] }, voice: null, signed: null, versions: Array.from({ length: MOST_VERSIONS }, (_, i) => version(i + 1)) }), JSON.stringify({ extras: [], quotes: [] }), n % 3 === 0 ? "approved" : "draft", savedBy);
  }
  db.exec("COMMIT; PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
  return counts;
}
