// The slowest things a person can ask for without opening a page: rows behind
// a number, filters, the activity log, looking someone up, and the ready-made
// questions, which run the same searches as Ask but need no AI.
import { DatabaseSync } from "node:sqlite";
import { BEST_MATCHES, matchText } from "../../src/ask/match.ts";
import type { Person } from "./app.ts";
import { idOf, personEmail, personName } from "./company.ts";
import { timed, within, type Line } from "./report.ts";

const TARGET_MS = 1_000;
const DAY = 86_400_000;
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);

type Read = { name: string; method?: "POST"; path: string; body?: (turn: number) => unknown; /** Has a limit per person, so people take turns. */ who?: "owners" | "everyone" };

const READY = ["leads_week", "qualified_month", "pipeline_change", "won_quarter", "spend_channels", "customers_price", "campaigns_now", "facts_price"] as const;

async function listReads(owner: Person, calls: number): Promise<Read[]> {
  const today = Date.now();
  // A day behind, so that the workspace's own time zone has reached it.
  const two = `from=${dayOf(today - 725 * DAY)}&to=${dayOf(today - DAY)}`;
  const quarter = `from=${dayOf(today - 90 * DAY)}&to=${dayOf(today - DAY)}`;
  const next = async (path: string, name: "next" | "before") => encodeURIComponent((await owner.must<Record<string, string>>("GET", path))[name]!);
  const leads = `/api/numbers/leads/rows?${two}`, deals = `/api/numbers/deals_created/rows?${two}`;
  const middle = `${today - 365 * DAY}.0`;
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
    ...[["4 weeks", ""], ["half a year", "?when=26w"], ["one topic", "?when=26w&topic=price"], ["a common word", "?when=26w&words=price"], ["three words", "?when=26w&words=evening%20shift%20schedule"], ["a rare word in 4 weeks", "?words=payroll"]].map(([name, query]): Read => ({ name: `Voices: ${name}`, path: `/api/voices${query}`, who: "owners" })),
    { name: "Activity log, newest", path: "/api/audit" },
    { name: "Activity log, a year back", path: `/api/audit?before=${middle}` },
    { name: "Look up: an email with calls", method: "POST", path: "/api/your-data/look-up", who: "owners", body: (turn) => ({ email: personEmail(turn * 37 % calls), name: "", picked: [] }) },
    { name: "Look up: an email without calls", method: "POST", path: "/api/your-data/look-up", who: "owners", body: (turn) => ({ email: `nobody${turn}@harborlane.example`, name: "", picked: [] }) },
    { name: "Look up: a name", method: "POST", path: "/api/your-data/look-up", who: "owners", body: (turn) => ({ email: "", name: personName(turn * 41), picked: [] }) },
    ...READY.map((id): Read => ({ name: `Ask, ready-made: ${id}`, method: "POST", path: "/api/ask/ready", who: "everyone", body: () => ({ id }) })),
  ];
}

export async function measureReads(people: readonly Person[], loads: number, calls: number, when: string, only: readonly string[] | null = null): Promise<Line[]> {
  const owners = people.filter(({ role }) => role === "owner");
  const reads = (await listReads(owners[0]!, calls)).filter(({ name }) => !only || only.some((part) => name.includes(part)));
  let asked = 0;
  const once = async (read: Read, turn: number): Promise<number> => {
    const from = read.who === "everyone" ? people : read.who === "owners" ? owners : owners.slice(0, 1);
    const answer = await from[asked++ % from.length]!.send(read.method ?? "GET", read.path, read.body?.(turn));
    if (answer.status !== 200) throw new Error(`${read.name} answered ${answer.status}: ${JSON.stringify(answer.body).slice(0, 300)}`);
    return answer.ms;
  };
  const measure = async (which: number[]): Promise<number[][]> => {
    const times: number[][] = reads.map(() => []);
    for (let turn = 0; turn < loads; turn++) for (const i of which) times[i]!.push(await once(reads[i]!, turn));
    return times;
  };
  const first = await measure(reads.map((_, i) => i));
  const slow = reads.flatMap((_, i) => (within(first[i]!) < TARGET_MS ? [] : [i]));
  const second = slow.length > 0 ? await measure(slow) : [];
  return reads.map(({ name }, i) => timed(`${name}${when}`, slow.includes(i) ? [first[i]!, second[i]!] : [first[i]!], TARGET_MS));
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
