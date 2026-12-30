// Only for tests: a made-up HubSpot that keeps deals and can fail in the middle.
import { env } from "cloudflare:workers";
import { jsonChunks } from "../db/bulk.ts";
import { proposals, sources, user } from "../db/schema.ts";
import { answerWith, json, type Sent } from "../connectors/test-helpers.ts";
import { sealSettings } from "../connectors/index.ts";
import { addWorkspace, db } from "../ops/test-helpers.ts";
import type { RunStep } from "../ops/backup.ts";
import { sealWriteKey } from "./hubspot.ts";
import { startWork, runCleanup } from "./work.ts";

export const READ_KEY = "made-up-reading-key";
export const WRITE_KEY = "made-up-writing-key";
export const MADE = "2026-11-02T15:00:00.000Z";
type FakeDeal = { closedate: string | null; hs_is_closed: string; createdate: string };
type Fail = (what: "read" | "update", sent: Sent, nth: number) => Response | void | Promise<Response | void>;

/** Every date is a little different, so that only the exact old one counts as put back. Every tenth deal has none. */
export const oldDate = (n: number): string | null => (n % 10 === 0 ? null : new Date(Date.UTC(2026, 11, 1 + (n % 20), 14, n % 60, 7, n)).toISOString());
export const range = (count: number) => Array.from({ length: count }, (_, i) => i + 1);
export const idOf = (n: number) => String(90_000 + n);

export class FakeHubspot {
  readonly deals = new Map<string, FakeDeal>();
  /** Every update that arrived, one entry per deal. */
  readonly changes: { id: string; closedate: string }[] = [];
  readonly sent: Sent[];
  fail: Fail = () => {};
  /** For something that happens right after an update has arrived. */
  afterUpdate: () => void | Promise<void> = () => {};
  #calls = 0;

  constructor(count: number) {
    for (const n of range(count)) this.deals.set(idOf(n), { closedate: oldDate(n), hs_is_closed: "false", createdate: MADE });
    this.sent = answerWith(async (sent) => {
      const what = sent.path.endsWith("/batch/update") ? "update" : "read";
      if (sent.headers.get("authorization") !== `Bearer ${WRITE_KEY}`) return json({ category: "INVALID_AUTHENTICATION" }, 401);
      const failed = await this.fail(what, sent, ++this.#calls);
      if (failed) return failed;
      const inputs = sent.body.inputs as { id: string; properties?: { closedate: string } }[];
      const known = inputs.filter(({ id }) => this.deals.has(id));
      if (what === "update") {
        for (const { id, properties } of known) {
          this.changes.push({ id, closedate: properties!.closedate });
          this.deals.get(id)!.closedate = properties!.closedate; // A date that was cleared reads "" from then on, as in HubSpot.
        }
        await this.afterUpdate();
      }
      return json({ status: "COMPLETE", results: known.map(({ id }) => ({ id, properties: { ...this.deals.get(id)! } })), ...(known.length < inputs.length && { numErrors: 1, errors: [{ category: "OBJECT_NOT_FOUND" }] }) }, known.length < inputs.length ? 207 : 200);
    });
  }
  dates = () => Object.fromEntries([...this.deals].map(([id, { closedate }]) => [id, closedate || null]));
}

const local = (iso: string | null) => iso && new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(iso));
/** A HubSpot connection that may write, `count` deals, and an open proposal for each. */
export async function setUp(count: number): Promise<{ ids: string[] }> {
  await addWorkspace();
  await db.insert(user).values((["owner", "editor", "reader"] as const).map((role) => ({ id: `person-${role}`, name: `Maya ${role}`, email: `${role}@quillmere.example`, role })));
  await db.insert(sources).values({ id: "s1", kind: "hubspot", route: "direct", label: "Our CRM", status: "connected", allowedActions: [], secretEncrypted: await sealSettings(env, "s1", { key: READ_KEY, webAddress: "https://app-na2.hubspot.com/contacts/1234567" }), writesOn: true, writeSecretEncrypted: await sealWriteKey(env, "s1", WRITE_KEY) });
  const rows = range(count).map((n) => ({ n, day: local(oldDate(n)) }));
  for (const chunk of jsonChunks(rows)) {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO deals (id, source_id, external_id, name, stage, amount, currency, created_on, close_date, is_open, is_won) SELECT 'deal-' || (value ->> 'n'), 's1', (90000 + (value ->> 'n')) || '', 'Deal ' || (value ->> 'n'), 'Contract sent', 100000, 'USD', ${Date.parse(MADE)}, value ->> 'day', 1, 0 FROM json_each(?1) WHERE true`).bind(chunk),
      env.DB.prepare(`INSERT INTO proposals (id, target_tool, record_ref, field, old_value, why, kind, connection_id, record_kind, external_id, status) SELECT 'proposal-' || (value ->> 'n'), 'hubspot', 'deal-' || (value ->> 'n'), 'closedate', value ->> 'day', 'Made up.', 'stale_deal', 's1', 'deal', (90000 + (value ->> 'n')) || '', 'open' FROM json_each(?1) WHERE true`).bind(chunk),
    ]);
  }
  return { ids: rows.map(({ n }) => `proposal-${n}`) };
}
export const all = () => db.select().from(proposals).orderBy(proposals.id);

export class Unplugged extends Error {}
/** Runs what waits. `stopAfter` pulls the plug after that many steps, the way a crash would, and `stopWhen` as soon as it is true. */
export async function work({ stopAfter = Infinity, stopWhen = () => false, twice = false }: { stopAfter?: number; stopWhen?: () => boolean; twice?: boolean } = {}): Promise<{ slept: number[]; steps: string[]; done: number | null }> {
  let id = "";
  await startWork({ ...env, BACKUP: { create: async (options: { id: string }) => { id = options.id; return {}; } } } as unknown as Env, db);
  if (!id) throw new Error("the work is locked");
  const slept: number[] = [];
  const steps: string[] = [];
  const step: RunStep = async (name, one) => {
    if (steps.length >= stopAfter || stopWhen()) throw new Unplugged();
    if (steps.includes(name)) throw new Error(`two steps are called ${name}`);
    steps.push(name);
    let result = await one();
    // As if Cloudflare lost the answer of a step that had already saved its work.
    if (twice) result = await one();
    return JSON.parse(JSON.stringify(result));
  };
  try {
    const { done } = await runCleanup(env, id, step, async (_name, seconds) => { slept.push(seconds); });
    return { slept, steps, done };
  } catch (error) {
    if (error instanceof Unplugged) return { slept, steps, done: null };
    throw error;
  }
}
/** As if the 20 minutes had passed after which a dead run gives up its place. */
export const lockRunsOut = () => env.DB.prepare("UPDATE jobs SET locked_until = 0").run();
