// A working day squeezed into a few minutes: 25 people with their own accounts,
// roles, addresses and pauses. They mostly read, and sometimes write. Every
// answer that isn't a good one counts as an error, a "too many tries" included.
import { sleep, type Answer, type Person, type Role } from "./app.ts";
import { DAY, dayOf, idOf, personEmail } from "./made-up.ts";
import { REPORTS } from "./reads.ts";
import { errorLine, seconds, timed, type Line } from "./report.ts";

export const CROWD: Role[] = [...Array<Role>(3).fill("owner"), ...Array<Role>(8).fill("editor"), ...Array<Role>(14).fill("reader")];

/** The same choices on every run. */
function dice(seed: number): () => number {
  let state = seed;
  return () => { state = (state * 1_103_515_245 + 12_345) % 2_147_483_648; return state / 2_147_483_648; };
}

type Worker = { person: Person; roll: () => number; ask: (method: string, path: string, body?: unknown) => Promise<Answer>; saved: string[] };
type Action = { weight: number; roles: readonly Role[]; run: (one: Worker) => Promise<unknown> };
const ALL: readonly Role[] = ["owner", "editor", "reader"], EDITORS: readonly Role[] = ["owner", "editor"], OWNERS: readonly Role[] = ["owner"];
const chosen = <T>(list: readonly T[], roll: () => number): T => list[Math.floor(roll() * list.length)]!;
const nextOf = ({ body }: Answer) => (body as { next?: string | null }).next;

export async function measureCrowd(people: readonly Person[], ms: number): Promise<Line[]> {
  const requests = { all: 0, writes: 0 };
  const wrong = new Map<string, number>();
  /** The longest wait for each address. */
  const waits = new Map<string, number>();
  const pageTimes: number[] = [], readTimes: number[] = [], writeTimes: number[] = [];
  const last = dayOf(Date.now() - DAY);
  const days = (back: number) => `from=${dayOf(Date.now() - back * DAY)}&to=${last}`;

  /** What the browser asks for when someone opens a page: sometimes all of the app, mostly only the page's part. */
  const open = async (one: Worker, ...paths: string[]) => {
    const started = performance.now();
    const answers: Answer[] = [];
    if (one.roll() < 0.3) { answers.push(await one.ask("GET", "/")); answers.push(await one.ask("GET", "/api/session")); }
    answers.push(...await Promise.all([...paths, ...(one.person.role === "owner" ? ["/api/alerts"] : [])].map((path) => one.ask("GET", path))));
    if (answers.every(({ status }) => status === 200)) pageTimes.push(performance.now() - started);
  };
  const read = async (one: Worker, path: string) => { const answer = await one.ask("GET", path); if (answer.status === 200) readTimes.push(answer.ms); return answer; };
  const write = async (one: Worker, method: string, path: string, body?: unknown) => { requests.writes++; const answer = await one.ask(method, path, body); if (answer.status === 200) writeTimes.push(answer.ms); return answer; };

  const actions: Action[] = [
    { weight: 14, roles: ALL, run: (one) => open(one, "/api/modules/home") },
    { weight: 18, roles: ALL, run: (one) => open(one, "/api/modules/numbers") },
    { weight: 10, roles: ALL, run: (one) => read(one, `/api/numbers?period=${chosen(["this_week", "last_4_weeks", "quarter_to_date"], one.roll)}`) },
    { weight: 14, roles: ALL, run: async (one) => {
      const path = `/api/numbers/${chosen(["leads", "qualified_leads", "open_pipeline", "won_revenue", "win_rate", "sessions", "ad_spend"], one.roll)}/rows?${days(chosen([7, 28, 90], one.roll))}`;
      const next = nextOf(await read(one, path));
      if (next && one.roll() < 0.5) { await sleep(1_000 + one.roll() * 2_000); await read(one, `${path}&after=${encodeURIComponent(next)}`); }
    } },
    { weight: 5, roles: ALL, run: (one) => read(one, `/api/bridge/${chosen(["new", "raised", "lowered", "won", "lost", "pushed"], one.roll)}/rows?${days(90)}`) },
    { weight: 10, roles: ALL, run: async (one) => {
      await open(one, "/api/modules/ask", "/api/answers");
      await sleep(1_000 + one.roll() * 2_000);
      const answer = await one.ask("POST", "/api/ask/ready", { id: chosen(["leads_week", "pipeline_change", "won_quarter", "spend_channels", "customers_price", "facts_price"], one.roll) });
      if (answer.status !== 200) return;
      readTimes.push(answer.ms);
      if (one.roll() > 0.4) return;
      const kept = await write(one, "POST", "/api/answers", { sealed: (answer.body as { sealed: string }).sealed });
      if (kept.status === 200) one.saved.push((kept.body as { id: string }).id);
    } },
    { weight: 3, roles: ALL, run: async (one) => { const id = one.saved.shift(); if (id) await write(one, "DELETE", `/api/answers/${id}`); } },
    { weight: 8, roles: ALL, run: async (one) => { await open(one, "/api/modules/brain"); if (one.roll() < 0.5) await read(one, `/api/brain/documents/document-${Math.floor(one.roll() * 30)}`); } },
    { weight: 8, roles: ALL, run: async (one) => { await open(one, "/api/modules/voices"); await read(one, `/api/voices?when=${chosen(["4w", "13w", "26w"], one.roll)}${chosen(["", "&topic=price", "&words=payroll"], one.roll)}`); } },
    { weight: 5, roles: EDITORS, run: (one) => write(one, "POST", "/api/brain/facts", { key: `proof.load_${Math.floor(one.roll() * 1e9)}`, type: "proof", statement: `A made-up fact number ${Math.floor(one.roll() * 1e9)}.`, value: null, ownerId: null, reviewBy: null, basedOn: null, seen: null, approve: false }) },
    { weight: 4, roles: EDITORS, run: (one) => open(one, "/api/modules/connections") },
    { weight: 5, roles: OWNERS, run: (one) => open(one, chosen(["/api/people", "/api/audit", "/api/health", "/api/your-data", "/api/backups"], one.roll)) },
    { weight: 1, roles: OWNERS, run: async (one) => { const answer = await one.ask("POST", "/api/your-data/look-up", { email: personEmail(Math.floor(one.roll() * 1_000)), name: "", picked: [] }); if (answer.status === 200) readTimes.push(answer.ms); } },
    // What came after the first release.
    { weight: 14, roles: ALL, run: async (one) => {
      const id = chosen(REPORTS, one.roll);
      await open(one, `/api/modules/reports/${id}`);
      if (one.roll() < 0.3) await write(one, "POST", `/api/reports/${id}/refresh`);
      if (one.roll() < 0.5) await read(one, `/api/reports/rows/${chosen(["signups", "funnel_lead", "funnel_deal", "paid_people"], one.roll)}?${days(28)}`);
    } },
    { weight: 6, roles: ALL, run: async (one) => {
      const { status, body } = await write(one, "POST", "/api/ask/ready", { id: "leads_week" });
      const chat = status === 200 ? (body as { chat?: { id: string } }).chat?.id : undefined;
      if (!chat) return;
      await sleep(2_000 + one.roll() * 2_000);
      await write(one, "POST", "/api/ask/ready", { id: "pipeline_change", chat });
    } },
    { weight: 5, roles: ALL, run: (one) => open(one, `/api/modules/brain/${chosen(["message-guide", "product-tour", "buyer-questions", "competitors"], one.roll)}`) },
    { weight: 4, roles: ALL, run: (one) => open(one, "/api/modules/weekly-review") },
    { weight: 4, roles: ALL, run: (one) => open(one, "/api/followups") },
    { weight: 4, roles: ALL, run: (one) => read(one, `/api/accounts/${idOf("company", Math.floor(one.roll() * 1_000))}`) },
    { weight: 4, roles: ALL, run: (one) => open(one, "/api/modules/write/library") },
    { weight: 4, roles: EDITORS, run: async (one) => { await open(one, "/api/modules/campaigns"); await read(one, `/api/campaigns/${idOf("campaign", Math.floor(one.roll() * 40))}/report`); } },
    { weight: 3, roles: EDITORS, run: (one) => open(one, "/api/modules/clean-up") },
    { weight: 3, roles: EDITORS, run: (one) => open(one, "/api/modules/write") },
  ];

  const until = Date.now() + ms;
  await Promise.all(people.map(async (person, n) => {
    const roll = dice(n * 7_919 + 17);
    roll();
    const one: Worker = { person, roll, saved: [], ask: async (method, path, body) => {
      const answer = await person.send(method, path, body);
      requests.all++;
      const address = `${method} ${path.split("?")[0]!.replace(/[0-9a-f]{32}/i, ":id")}`;
      waits.set(address, Math.max(waits.get(address) ?? 0, answer.ms));
      if (answer.status !== 200) {
        const code = (answer.body as { error?: { code?: string } } | null)?.error?.code ?? "";
        const what = `${answer.status || "no answer"} ${code} ${address}`;
        wrong.set(what, (wrong.get(what) ?? 0) + 1);
      }
      return answer;
    } };
    const mine = actions.filter(({ roles }) => roles.includes(person.role));
    const total = mine.reduce((sum, { weight }) => sum + weight, 0);
    await sleep(roll() * Math.min(10_000, ms / 4));
    while (Date.now() < until) {
      let left = roll() * total;
      await (mine.find(({ weight }) => (left -= weight) < 0) ?? mine[0]!).run(one);
      // Reading what came back takes a person two to ten seconds.
      await sleep(Math.min(2_000 + roll() * 8_000, Math.max(0, until - Date.now())));
    }
  }));

  const errors = [...wrong.values()].reduce((sum, count) => sum + count, 0);
  const refused = [...wrong].filter(([what]) => what.startsWith("429")).reduce((sum, [, count]) => sum + count, 0);
  const slowest = [...waits].sort(([, a], [, b]) => b - a).slice(0, 3).map(([address, ms]) => `${address} ${seconds(ms)}`);
  return [
    { ...errorLine(`${people.length} people at once for ${(ms / 60_000).toFixed(ms < 60_000 ? 1 : 0)} minutes`, requests.all, errors), note: [`${requests.writes} of them writes`, `${refused} refused by a limit`, ...[...wrong].map(([what, count]) => `${count} x ${what}`), `longest waits: ${slowest.join(", ")}`].join("; ") },
    // The plan sets no time for this. It is here so that a slow crowd can't go unseen.
    ...[["What a page asks for, while all of them work", pageTimes], ["Filters, rows and searches, while all of them work", readTimes], ["Writes, while all of them work", writeTimes]].flatMap(([what, times]) => (times!.length > 0 ? [timed(what as string, [times as number[]], null)] : [])),
  ];
}
