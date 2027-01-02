// The slowest things a person can ask for without opening a page: rows behind
// a number, filters, the activity log, looking someone up, and the ready-made
// questions, which run the same searches as Ask but need no AI.
import { DatabaseSync } from "node:sqlite";
import { BEST_MATCHES, matchText } from "../../src/ask/match.ts";
import type { Person } from "./app.ts";
import { pathOf, searchFor } from "./days.ts";
import { DAY, dayOf, idOf, personEmail, personName } from "./made-up.ts";
import { timed, within, type Line } from "./report.ts";

const TARGET_MS = 1_000;

type Read = { name: string; method?: "POST"; path: string; /** `person` is their place in the list of everyone. */ body?: (turn: number, person: number) => unknown; targetMs?: number; /** Has a limit per person, so people take turns. */ who?: "owners" | "everyone" };

/** Making a report anew is as much work as opening its page without a copy, so it has the time of a page. */
const REFRESH_MS = 1_500;
export const REPORTS = ["website", "paid", "search", "content", "assistants", "pipeline", "funnel", "win-loss", "revenue", "signups", "events"] as const;

const READY = ["leads_week", "qualified_month", "pipeline_change", "won_quarter", "spend_channels", "customers_price", "campaigns_now", "facts_price"] as const;

async function listReads(owner: Person, calls: number): Promise<Read[]> {
  const today = Date.now();
  // A day behind, so that the workspace's own time zone has reached it.
  const two = `from=${dayOf(today - 725 * DAY)}&to=${dayOf(today - DAY)}`;
  const quarter = `from=${dayOf(today - 90 * DAY)}&to=${dayOf(today - DAY)}`;
  const next = async (path: string, name: "next" | "before") => encodeURIComponent((await owner.must<Record<string, string>>("GET", path))[name]!);
  const leads = `/api/numbers/leads/rows?${two}`, deals = `/api/numbers/deals_created/rows?${two}`;
  const middle = `${today - 365 * DAY}.0`;
  const month = `from=${dayOf(today - 28 * DAY)}&to=${dayOf(today - DAY)}`;
  const rows = (name: string, show: string, part?: string, days = month): Read => ({ name: `Report rows: ${name}`, path: `/api/reports/rows/${show}?${days}${part === undefined ? "" : `&part=${encodeURIComponent(part)}`}` });
  return [
    { name: "Filter: numbers of this week", path: "/api/numbers?period=this_week" },
    { name: "Filter: numbers of last 4 weeks", path: "/api/numbers?period=last_4_weeks" },
    { name: "Filter: numbers of a quarter", path: "/api/numbers?period=quarter_to_date" },
    { name: "Filter: numbers of two years", path: `/api/numbers?${two}` },
    { name: "Rows: leads of two years", path: leads },
    { name: "Rows: leads of two years, next page", path: `${leads}&after=${await next(leads, "next")}` },
    { name: "Rows: leads of one channel", path: `${leads}&part=LinkedIn` },
    { name: "Rows: qualified leads", path: `/api/numbers/qualified_leads/rows?${two}` },
    { name: "Rows: open pipeline", path: `/api/numbers/open_pipeline/rows?${quarter}` },
    { name: "Rows: deals of two years", path: deals },
    { name: "Rows: deals of two years, next page", path: `${deals}&after=${await next(deals, "next")}` },
    { name: "Rows: won deals of one channel", path: `/api/numbers/won_revenue/rows?${two}&part=Referral` },
    { name: "Rows: win rate", path: `/api/numbers/win_rate/rows?${quarter}` },
    { name: "Rows: visits of two years", path: `/api/numbers/sessions/rows?${two}` },
    { name: "Rows: ad spend of two years", path: `/api/numbers/ad_spend/rows?${two}` },
    ...["new", "raised", "lowered", "won", "lost", "pushed"].map((part) => ({ name: `Bridge: ${part}, two years`, path: `/api/bridge/${part}/rows?${two}` })),
    { name: "Accounts: a page far down", path: "/api/accounts?page=200" },
    { name: "Accounts: search", path: "/api/accounts?search=clinics" },
    { name: "Accounts: search without a match", path: "/api/accounts?search=zzzz" },
    { name: "Accounts: one company", path: `/api/accounts/${idOf("company", 1)}` },
    { name: "Accounts: the plan for a deal", path: `/api/deals/${idOf("deal", 1)}/plan` },
    ...[["4 weeks", ""], ["half a year", "?when=26w"], ["one topic", "?when=26w&topic=price"], ["a common word", "?when=26w&words=price"], ["three words", "?when=26w&words=evening%20shift%20schedule"], ["a rare word in 4 weeks", "?words=payroll"]].map(([name, query]): Read => ({ name: `Voices: ${name}`, path: `/api/voices${query}`, who: "owners" })),
    { name: "Activity log, newest", path: "/api/audit" },
    { name: "Activity log, a year back", path: `/api/audit?before=${middle}` },
    { name: "Look up: an email with calls", method: "POST", path: "/api/your-data/look-up", who: "owners", body: (turn) => ({ email: personEmail(turn * 37 % calls), name: "", picked: [] }) },
    { name: "Look up: an email without calls", method: "POST", path: "/api/your-data/look-up", who: "owners", body: (turn) => ({ email: `nobody${turn}@harborlane.example`, name: "", picked: [] }) },
    { name: "Look up: a name", method: "POST", path: "/api/your-data/look-up", who: "owners", body: (turn) => ({ email: "", name: personName(turn * 41), picked: [] }) },
    ...READY.map((id): Read => ({ name: `Ask, ready-made: ${id}`, method: "POST", path: "/api/ask/ready", who: "everyone", body: () => ({ id }) })),
    rows("visits of one page", "page_sessions", pathOf(1)),
    rows("leads from ads", "paid_people"),
    rows("leads of one campaign", "paid_people", "campaign:campaign-3"),
    rows("spend of one platform", "paid_spend", "platform:LinkedIn"),
    rows("clicks of one search", "found_clicks", ` ${searchFor(1)}`),
    rows("deals in one stage", "stage_open", stageKey(1, 4)),
    rows("companies that became a lead, two years", "funnel_lead", undefined, two),
    rows("companies that got a deal, two years", "funnel_deal", undefined, two),
    rows("people who signed up, two years", "signups", undefined, two),
    rows("people who are stuck", "signups_stuck", "s1"),
    ...[["one theme", "theme=why%20now"], ["one job", "role=finance"], ["customers only", "call=customer"], ["the strong ones", "strong=yes"], ["four at once", "theme=why%20now&role=finance&call=sales&words=price"], ["the last page", "after=1000"]].map(([name, query]): Read => ({ name: `Voices, half a year: ${name}`, path: `/api/voices?when=26w&${query}`, who: "owners" })),
    { name: "Chat: open one with 49 questions", path: `/api/chats/${idOf("chat0-", 0)}` },
    { name: "Chat: the list", path: "/api/chats" },
    { name: "Chat: go on without AI", method: "POST", path: "/api/ask/ready", who: "everyone", body: (_turn, person) => ({ id: "leads_week", chat: idOf(`chat${person}-`, 6) }) },
    { name: "Campaign report", path: `/api/campaigns/${idOf("campaign", 3)}/report` },
    { name: "Follow-ups: everyone's", path: "/api/followups?who=all" },
    { name: "Follow-ups: the team's activity", path: "/api/followups/activity/team" },
    { name: "Draft: open one", path: `/api/write/drafts/${idOf("draft", 1)}` },
    { name: "Library: open a file", path: `/api/write/library/${idOf("file", 1)}` },
  ];
}
/** As the pipeline report names a stage in its links. */
const stageKey = (pipeline: number, stage: number) => idOf(`stage${pipeline}-`, stage);

/** Every one of these makes a new copy, as long as the tools' last sync is later than the last copy. `syncTomorrow` sees to that. */
const REFRESHES: Read[] = REPORTS.map((id) => ({ name: `Report made anew: ${id}`, method: "POST", path: `/api/reports/${id}/refresh`, who: "everyone", targetMs: REFRESH_MS }));
/** So that the last copy always counts as old, and no refresh is spared. `on: false` puts the clock right again. */
export function syncTomorrow(main: string, on: boolean, now = Date.now()): void {
  const db = new DatabaseSync(main);
  db.prepare("UPDATE sources SET last_ok_at = ?").run(on ? now + DAY : now - 3_600_000);
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
}

type Wanted = { loads: number; calls: number; when: string; only?: readonly string[] | null; refresh?: boolean };
export async function measureReads(people: readonly Person[], { loads, calls, when, only = null, refresh = false }: Wanted): Promise<Line[]> {
  const owners = people.filter(({ role }) => role === "owner");
  const reads = (refresh ? REFRESHES : await listReads(owners[0]!, calls)).filter(({ name }) => !only || only.some((part) => name.includes(part)));
  const target = ({ targetMs = TARGET_MS }: Read) => targetMs;
  let asked = 0;
  const once = async (read: Read, turn: number): Promise<number> => {
    const from = read.who === "everyone" ? people : read.who === "owners" ? owners : owners.slice(0, 1);
    const person = from[asked++ % from.length]!;
    const answer = await person.send(read.method ?? "GET", read.path, read.body?.(turn, people.indexOf(person)));
    if (answer.status !== 200) throw new Error(`${read.name} answered ${answer.status}: ${JSON.stringify(answer.body).slice(0, 300)}`);
    if (refresh && !(answer.body as { made: boolean }).made) throw new Error(`${read.name} answered with the old copy, so it proves nothing.`);
    return answer.ms;
  };
  // Once each before it counts, so that all that is wrong is told together.
  const broken: string[] = [];
  for (const read of reads) await once(read, 0).catch((error: Error) => broken.push(error.message));
  if (broken.length > 0) throw new Error(broken.join("\n"));
  const measure = async (which: number[]): Promise<number[][]> => {
    const times: number[][] = reads.map(() => []);
    for (let turn = 0; turn < loads; turn++) for (const i of which) times[i]!.push(await once(reads[i]!, turn));
    return times;
  };
  const first = await measure(reads.map((_, i) => i));
  const slow = reads.flatMap((read, i) => (within(first[i]!) < target(read) ? [] : [i]));
  const second = slow.length > 0 ? await measure(slow) : [];
  return reads.map((read, i) => timed(`${read.name}${when}`, slow.includes(i) ? [first[i]!, second[i]!] : [first[i]!], target(read)));
}

/**
 * A typed question needs the AI to choose its words, so this part of Ask can't be reached over
 * HTTP here. It runs the app's own search on the same file, while the app is stopped.
 */
export function measureWords(search: string, loads: number): Line[] {
  const db = new DatabaseSync(search, { readOnly: true });
  try {
    const find = db.prepare(BEST_MATCHES);
    return ([["one common word", ["price"]], ["three phrases", ["payroll tool", "competitor offered", "evening shift"]]] as const).map(([name, phrases]) => {
      const times = Array.from({ length: loads }, () => { const from = performance.now(); find.all(matchText(phrases)!, 300); return performance.now() - from; });
      return timed(`Word search in calls: ${name}`, [times], TARGET_MS);
    });
  } finally {
    db.close();
  }
}
