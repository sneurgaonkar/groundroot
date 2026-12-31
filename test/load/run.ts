// `npm run load`: the whole app at the size the plan promises, on this computer.
// It is slow, so it isn't part of `npm test`. LOAD_SHORT=1 tries it in about a
// minute at a tenth of the size. docs/load-test.md explains the results.
import { cpus, loadavg } from "node:os";
import { addressesSeen, prepareState, runScheduler, SECRET, serverLog, signEveryoneUp, sleep, startApp, stopApp, whileStopped, type Person, type Role } from "./app.ts";
import { fillCompany, FULL, makeOnlyWeeksDue, saveAnswers, SMALL } from "./company.ts";
import { DAY, dayOf } from "./made-up.ts";
import { measureNight } from "./night.ts";
import { measureSize } from "./size.ts";
import { fillPeople } from "./team.ts";
import { CROWD, measureCrowd } from "./crowd.ts";
import { measurePages, PAGES } from "./pages.ts";
import { measureReads, measureWords, syncTomorrow } from "./reads.ts";
import { missed, table, type Line } from "./report.ts";

const short = !!process.env.LOAD_SHORT;
const size = short ? SMALL : FULL;
const loads = Number(process.env.LOAD_TIMES ?? (short ? 2 : 100));
const crowdMs = Number(process.env.LOAD_MINUTES ?? (short ? 0.2 : 15)) * 60_000;
/** Such as "pages,reads" or "crowd", to look at one part again. */
const parts = new Set((process.env.LOAD_PARTS ?? "pages,reads,night,crowd").split(","));
/** Words from the names of the pages and reads to measure, such as "Numbers,Look up". */
const only = process.env.LOAD_ONLY?.split(",") ?? null;
/** Look-ups and ready-made questions have a limit per person, so the ones who measure them are many, and nobody from the crowd. */
const MEASURERS: Role[] = [...Array<Role>(16).fill("owner"), ...Array<Role>(14).fill("editor")];

const started = Date.now();
const say = (text: string) => console.log(`[${String(Math.round((Date.now() - started) / 1000)).padStart(4)} s, load ${loadavg()[0]!.toFixed(1)} on ${cpus().length} CPUs] ${text}`);

async function measure(lines: Line[]): Promise<void> {
  say("Building the app and making empty databases.");
  const files = prepareState();
  say("Filling them with the made-up company.");
  const counts = await fillCompany(files, SECRET, size);
  say(`Filled: ${Object.entries(counts).map(([name, count]) => `${name} ${count.toLocaleString("en-US")}`).join(", ")}.`);

  await startApp();
  const people = await signEveryoneUp([...MEASURERS, ...CROWD]);
  const measurers = people.slice(0, MEASURERS.length), crowd = people.slice(MEASURERS.length);
  const joined = people.slice(1).map(({ name }) => name);
  const seen = await addressesSeen(measurers[0]!, joined);
  if (seen !== joined.length) throw new Error(`The app saw ${seen} addresses for ${joined.length} people, so its limits per address would count them as one.`);
  say(`Signed up ${people.length} people. The app sees an address of its own for each.`);
  await whileStopped(async () => {
    saveAnswers(files.main, short ? 20 : 200, short ? 2 : 20);
    say(`And what belongs to somebody: ${Object.entries(await fillPeople(files.main, SECRET, short ? 10 : 60)).map(([name, count]) => `${name} ${count.toLocaleString("en-US")}`).join(", ")}.`);
  });

  // As after the first sync: the history of deals is there, and the finished weeks aren't.
  await runScheduler();
  const pages = async (when: string, list?: typeof PAGES) => { if (parts.has("pages")) { say(`Opening pages${when}.`); lines.push(...await measurePages(measurers[0]!, loads, when, only, list)); } };
  const reads = async (when: string, more: { only?: string[] | null; refresh?: boolean } = {}) => { if (parts.has("reads")) { say(`Asking for rows, filters and searches${when}.`); lines.push(...await measureReads(measurers, { loads, calls: size.calls, when, only, ...more })); } };
  await pages(", first day", PAGES);
  await reads(", first day", { only: only ?? ["Filter"] });
  await whileStopped(() => {
    makeOnlyWeeksDue(files.main);
    if (parts.has("reads")) lines.push(...measureWords(files.search, loads));
  });
  await runScheduler();
  await writeForReaders(measurers[0]!);
  await pages("");
  await reads("");
  if (parts.has("reads")) {
    await whileStopped(() => syncTomorrow(files.main, true));
    await reads("", { refresh: true });
    await whileStopped(() => syncTomorrow(files.main, false));
  }
  if (parts.has("crowd")) { say(`Letting ${crowd.length} people work for ${crowdMs / 60_000} minutes.`); lines.push(...await measureCrowd(crowd, crowdMs)); }
  if (parts.has("night")) { say("Doing the work of a night."); lines.push(...await measureNight(files, only)); }
  await whileStopped(() => { console.log(`\n${measureSize(files)}\n`); });
  await sleep(500);
  const broken = [...new Set(serverLog().split("\n").filter((line) => /"status":5\d\d|"level":"error"/.test(line)))];
  if (broken.length > 0) console.log(`From the app's own log:\n${broken.slice(0, 20).join("\n")}`);
}

/** Last week's review and last month's summary, made by the app itself. Without AI both are put together by code. */
async function writeForReaders(owner: Person): Promise<void> {
  if (!parts.has("pages")) return;
  say("Making a weekly review and a leadership summary.");
  const monday = Date.now() - ((new Date().getUTCDay() + 6) % 7) * DAY;
  await owner.must("POST", "/api/review/make", { week: dayOf(monday - 7 * DAY), replace: false });
  await owner.must("POST", "/api/leadership/make", { replace: false });
  for (const [module, name] of [["weekly-review", "review"], ["leadership-summary", "summary"]] as const) {
    let there = false;
    for (let tries = 0; tries < 300 && !there; tries++) { await sleep(1_000); there = (await owner.must<{ body: Record<string, unknown> }>("GET", `/api/modules/${module}`)).body[name] !== null; }
    if (!there) throw new Error(`The ${name} wasn't there after five minutes. Look in the app's log.`);
  }
}

const lines: Line[] = [];
let stopped = false;
// Two hours of measuring shouldn't be lost because someone stops it near the end.
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
  stopped = true;
  if (lines.length > 0) console.log(`\nMeasured before it was stopped:\n${table(lines)}\n`);
  void stopApp().then(() => process.exit(130));
});
try {
  await measure(lines);
  say("Done.");
  console.log(`\n${table(lines)}\n`);
  const slow = missed(lines);
  if (short) console.log("This was the short try, at a tenth of the size. Its times prove nothing.");
  if (slow.length > 0) { console.error(`${slow.length} missed: ${slow.map(({ what }) => what).join("; ")}.`); process.exitCode = 1; }
} catch (error) {
  if (lines.length > 0 && !stopped) console.log(`\nMeasured before it stopped:\n${table(lines)}\n`);
  console.error(error);
  process.exitCode = 1;
} finally {
  await stopApp();
}
