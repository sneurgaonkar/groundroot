// What runs while people sleep, at this size: how long each step takes, how
// many rows it reads, its slowest question, and how much memory it needs. The
// plan sets no time for these. D1 stops one question after 30 seconds, and a
// Worker has 128 MB, so whatever takes over 5 seconds is marked.
import { DatabaseSync } from "node:sqlite";
import type { Asked } from "./night-worker.ts";
import { HUB, NIGHT_INSPECTOR, sleep, startApp, stopApp } from "./app.ts";
import { seconds, type Line } from "./report.ts";

const LONG_MS = 5_000;
const REPORTS = ["website", "paid", "search", "content", "assistants", "pipeline", "funnel", "win-loss", "revenue", "signups", "events"];
const STEPS: [name: string, step: string][] = [
  ["Night: the history of deals, the first time", "history"],
  ["Night: the history of deals, after 200 deals changed", "history"],
  ["Night: the history of deals, with nothing new", "history"],
  ["Night: all reports after a CRM sync", "reports"],
  ...REPORTS.map((id): [string, string] => [`Night: the ${id} report`, `report:${id}`]),
  ["Night: finished weeks, the first time", "weeks"],
  ["Night: finished weeks, any other night", "weeks"],
  ["Night: the search index, with nothing new", "search"],
  ["Night: the search index, with a day's calls", "search"],
  ["Night: the search index, made again", "search"],
  ["Night: the look for links, 100 pages", "links"],
  ["Night: suggestions for clean-up", "cleanup"],
  ["Night: check of the approved facts", "facts"],
  ["Night: tidying up", "tidy"],
];

/** Asks the running Worker for its memory ten times a second, through the door that debuggers use. What isn't cleared away yet counts too, so the real need is lower. */
async function openMemory(): Promise<{ clear(): Promise<void>; most(): number; close(): void }> {
  const list = (await (await fetch(`http://127.0.0.1:${NIGHT_INSPECTOR}/json`)).json()) as { webSocketDebuggerUrl: string }[];
  // Without an address it knows, Wrangler shuts that door.
  const socket = new WebSocket(list[0]!.webSocketDebuggerUrl, { headers: { Origin: "http://127.0.0.1" } } as never);
  await new Promise((open, failed) => { socket.onopen = open; socket.onerror = failed; });
  const waiting = new Map<number, (result: Record<string, number>) => void>();
  let id = 0, most = 0, running = true;
  socket.onmessage = ({ data }) => { const { id: answered, result } = JSON.parse(String(data)); const done = waiting.get(answered); waiting.delete(answered); if (typeof done === "function") done(result ?? {}); };
  const send = (method: string) => new Promise<Record<string, number>>((done) => { waiting.set(++id, done); socket.send(JSON.stringify({ id, method })); setTimeout(done, 5_000, {}); });
  // What is asked before the door is quite open gets no answer.
  for (let tries = 0; !(await send("Runtime.getHeapUsage")).usedSize; tries++) if (tries > 5) throw new Error("The Worker doesn't say how much memory it uses.");
  void (async () => { while (running) { const { usedSize = 0, backingStorageSize = 0 } = await send("Runtime.getHeapUsage"); most = Math.max(most, usedSize + backingStorageSize); await sleep(100); } })();
  return { clear: async () => { await send("HeapProfiler.collectGarbage"); await sleep(150); most = 0; }, most: () => most, close: () => { running = false; socket.close(); } };
}

const count = (value: number) => Math.round(value).toLocaleString("en-US");
/** `before` changes the database files, so the app must be stopped. */
export async function measureNight(files: { main: string; search: string }, only: readonly string[] | null): Promise<Line[]> {
  const lines: Line[] = [];
  const change = async (work: (db: DatabaseSync) => void) => { await stopApp(); const db = new DatabaseSync(files.main); work(db); db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); db.close(); await startApp("night"); };
  await stopApp();
  await startApp("night");
  try {
    for (const [name, step] of STEPS) {
      if (only && !only.some((part) => name.includes(part))) continue;
      if (name.endsWith("weeks, the first time")) await change((db) => db.exec("DELETE FROM metric_snapshots"));
      if (name.endsWith("deals, the first time")) await change((db) => db.exec("DELETE FROM deal_steps; DELETE FROM deal_histories"));
      if (name.endsWith("200 deals changed")) await change((db) => db.exec("UPDATE deals SET amount = coalesce(amount, 0) + 100 WHERE rowid % 50 = 0; UPDATE deal_events SET happened_at = happened_at + 1000 WHERE deal_id IN (SELECT id FROM deals WHERE rowid % 50 = 0)"));
      // The lines of 50 calls once more, under new names, as if those calls came in today.
      if (name.endsWith("a day's calls")) await change((db) => db.exec(`INSERT INTO utterances (id, call_id, position, speaker_ref, is_customer, start_second, text, created_at)
        SELECT id || 'x', call_id, position + 1000, speaker_ref, is_customer, start_second, text, ${Date.now()} FROM utterances ORDER BY rowid DESC LIMIT 3000`));
      // The index starts over when the last line it knows has gone.
      if (name.endsWith("made again")) await change((db) => db.exec(`UPDATE utterances SET created_at = created_at + 1 WHERE rowid = (SELECT max(rowid) FROM utterances WHERE is_customer = 1)`));
      const memory = await openMemory();
      await memory.clear();
      const answer = await fetch(`${HUB}/?step=${step}`);
      if (!answer.ok) throw new Error(`${name} answered ${answer.status}: ${(await answer.text()).slice(0, 500)}`);
      const { ms, asked } = (await answer.json()) as { ms: number; asked: Asked[] };
      // A quick step is over before the next look at its memory.
      await sleep(250);
      const most = memory.most();
      memory.close();
      const read = asked.reduce((sum, one) => sum + one.read, 0), written = asked.reduce((sum, one) => sum + one.written, 0);
      const slowest = asked.toSorted((a, b) => b.ms - a.ms)[0];
      lines.push({ what: name, target: "none", measured: seconds(ms), note: [...(ms > LONG_MS ? ["OVER 5 SECONDS"] : []), `${count(read)} rows read, ${count(written)} written`, `${asked.length} questions`, `slowest ${seconds(slowest?.ms ?? 0)}`, `memory ${count(most / 1e6)} MB`].join("; ") });
      if (process.env.LOAD_EXPLAIN) for (const one of asked.toSorted((a, b) => b.ms - a.ms).slice(0, 4)) console.log(`${name}: ${seconds(one.ms)}, ${count(one.read)} rows\n${one.sql}\n`);
    }
  } finally {
    await stopApp();
    await startApp();
  }
  return lines;
}
