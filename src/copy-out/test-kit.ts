// Only for tests: a made-up BigQuery that behaves as Google's documentation
// says, and a way to run a copy without Cloudflare's Workflow.
import { env } from "cloudflare:workers";
import { vi } from "vitest";
import { googleFile, json } from "../connectors/test-helpers.ts";
import type { RunStep } from "../ops/backup.ts";
import { db } from "../ops/test-helpers.ts";
import { sources } from "../db/schema.ts";
import { openBigQuery } from "./bigquery.ts";
import { noteCopyDue, runCopy, startCopy } from "./run.ts";
import { COPY_KIND, sealCopy, type CopySetup } from "./store.ts";

export const PROJECT = "harborlane-data";
export const COPY_EMAIL = `groundroot-copy@${PROJECT}.iam.gserviceaccount.com`;
export const copyFile = (email = COPY_EMAIL) => googleFile({ client_email: email });

export type There = { labels: Record<string, string>; fields: { name: string; type: string }[]; rows: Record<string, unknown>[] };
type Dataset = { labels: Record<string, string>; location: string; tables: Record<string, There>; made?: unknown };
type Upload = { job: any; bytes: Uint8Array[]; size: number; whole: boolean };
export type Asked = { method: string; url: URL; path: string; headers: Headers; body: any; bytes: number; piece: Uint8Array | null };
const UNIT = 256 * 1024;
const refused = (status: number, reason: string) => json({ error: { code: status, errors: [{ reason, message: "Made up by Google, with someone@wrenfield.example in it" }] } }, status);

export class FakeBigQuery {
  datasets: Record<string, Dataset> = {};
  sent: Asked[] = [];
  uploads: Upload[] = [];
  jobs = new Map<string, { upload: Upload; looks: number; error?: string }>();
  /** Looks that a job says it isn't done yet. */
  slow = 0;
  /** Answers in place of Google. */
  fail: (asked: Asked) => Response | undefined | void = () => {};
  /** Why the next jobs end without replacing their table. */
  jobError: (table: string) => string | undefined = () => undefined;

  constructor() {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init = {}) => {
      const url = new URL(String(input)), headers = new Headers(init.headers);
      if (url.host === "oauth2.googleapis.com") return json({ access_token: "made-up-token", expires_in: 3599, token_type: "Bearer" });
      const bytes = init.body instanceof Uint8Array ? init.body : null;
      const asked: Asked = { method: init.method ?? "GET", url, path: url.pathname, headers, body: bytes || !init.body ? undefined : JSON.parse(String(init.body)), bytes: bytes?.length ?? 0, piece: bytes };
      this.sent.push(asked);
      return this.fail(asked) ?? this.answer(asked, bytes);
    });
  }

  get tables() { return this.datasets.groundroot?.tables ?? {}; }
  /** What is written there, all in one text. */
  get text() { return JSON.stringify(this.datasets); }

  answer({ method, path, headers, body, url }: Asked, bytes: Uint8Array | null): Response {
    if (path === `/bigquery/v2/projects/${PROJECT}/datasets` && method === "POST") {
      const name = body.datasetReference.datasetId;
      if (this.datasets[name]) return refused(409, "duplicate");
      this.datasets[name] = { labels: body.labels, location: body.location, tables: {}, made: body };
      return json(body);
    }
    const at = new RegExp(`^/bigquery/v2/projects/${PROJECT}/datasets/(\\w+)(/tables(?:/(\\w+))?)?$`).exec(path);
    if (at) {
      const dataset = this.datasets[at[1]!];
      if (!dataset) return refused(404, "notFound");
      if (method === "GET" && !at[2]) return json({ labels: dataset.labels, location: dataset.location });
      if (method === "GET" && !at[3]) return json({ tables: Object.entries(dataset.tables).map(([tableId, { labels }]) => ({ tableReference: { tableId }, ...(Object.keys(labels).length > 0 && { labels }) })) });
      if (method === "DELETE" && at[3]) {
        if (!dataset.tables[at[3]]) return refused(404, "notFound");
        delete dataset.tables[at[3]];
        return new Response(null, { status: 204 });
      }
    }
    if (path === `/upload/bigquery/v2/projects/${PROJECT}/jobs`) {
      if (method === "POST") {
        this.uploads.push({ job: body, bytes: [], size: 0, whole: false });
        return new Response("", { status: 200, headers: { location: `https://www.googleapis.com${path}?uploadType=resumable&upload_id=${this.uploads.length - 1}` } });
      }
      const upload = this.uploads[Number(url.searchParams.get("upload_id"))]!;
      const [, from, to, total] = /^bytes (?:(\d+)-(\d+)|\*)\/(\d+|\*)$/.exec(headers.get("content-range")!)!;
      if (bytes && !upload.whole) {
        if (Number(from) !== upload.size || Number(to) - Number(from) + 1 !== bytes.length) return refused(400, "invalid");
        if (total === "*" && bytes.length % UNIT !== 0) return refused(400, "invalid");
        upload.bytes.push(bytes.slice());
        upload.size += bytes.length;
      }
      if (upload.whole || Number(total) === upload.size) {
        upload.whole = true;
        this.jobs.set(upload.job.jobReference.jobId, this.jobs.get(upload.job.jobReference.jobId) ?? { upload, looks: this.slow, error: this.jobError(upload.job.configuration.load.destinationTable.tableId) });
        if (this.slow === 0) this.load(upload.job.jobReference.jobId);
        return json({ status: { state: "RUNNING" } });
      }
      return new Response("", { status: 308, headers: upload.size > 0 ? { range: `bytes=0-${upload.size - 1}` } : {} });
    }
    const job = new RegExp(`^/bigquery/v2/projects/${PROJECT}/jobs/(\\w+)$`).exec(path)?.[1];
    if (job && this.jobs.has(job)) {
      const one = this.jobs.get(job)!;
      if (one.looks-- > 0) return json({ status: { state: "RUNNING" } });
      this.load(job);
      return json({ status: { state: "DONE", ...(one.error && { errorResult: { reason: one.error, message: "Made up" } }) } });
    }
    return refused(400, "invalid");
  }

  /** Replaces a table in one go, or not at all. */
  load(id: string): void {
    const one = this.jobs.get(id)!;
    const { destinationTable: { datasetId, tableId }, schema: { fields }, destinationTableProperties: { labels } } = one.upload.job.configuration.load;
    const dataset = this.datasets[datasetId];
    if (!dataset) one.error = "notFound";
    else if (dataset.tables[tableId] && JSON.stringify(dataset.tables[tableId].labels) !== JSON.stringify(labels)) one.error = "invalid";
    if (one.error) return;
    const all = new Uint8Array(one.upload.size);
    let at = 0;
    for (const bytes of one.upload.bytes) { all.set(bytes, at); at += bytes.length; }
    const rows = new TextDecoder().decode(all).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);
    for (const row of rows) for (const name of Object.keys(row)) if (!fields.some((field: { name: string }) => field.name === name)) { one.error = "invalid"; return; }
    dataset!.tables[tableId] = { labels, fields, rows };
  }
}

/** The copy as it is once an owner turned it on, with its dataset. */
export async function copyOn(lake: FakeBigQuery | null, options: Partial<CopySetup> = {}, id = "mark1"): Promise<void> {
  const setup: CopySetup = { key: await copyFile(), dataset: "groundroot", location: "US", people: false, quotes: false, ...options };
  await db.insert(sources).values({ id, kind: COPY_KIND, route: "direct", label: `${PROJECT}.${setup.dataset}`, status: "connected", allowedActions: [], writesOn: true, writeSecretEncrypted: await sealCopy(env, id, setup) });
  if (lake) lake.datasets[setup.dataset] ??= { labels: { groundroot: id }, location: setup.location, tables: {} };
}

export class Unplugged extends Error {}
export type Started = { id: string; params: { work: string } };
export function noted(fails = false): { env: Env; started: Started[] } {
  const started: Started[] = [];
  return { started, env: { ...env, BACKUP: { create: async (one: Started) => { if (fails) throw new Error("down"); started.push(one); return {}; } } } as unknown as Env };
}
type How = { pieceBytes?: number; /** Pulls the plug after this many steps. */ stopAfter?: number; twice?: boolean; afterStep?: (name: string) => Promise<void> | void; whileAsleep?: () => Promise<void> | void; now?: Date };
/** Asks for a copy and carries it out. The steps fail and repeat as they do in Cloudflare, without the waiting. */
export async function copy({ pieceBytes = 4_000_000, stopAfter = Infinity, twice = false, afterStep, whileAsleep, now = new Date() }: How = {}): Promise<{ steps: string[]; results: unknown[]; slept: number; error: string | null }> {
  const { env: using, started } = noted();
  await noteCopyDue(db, now);
  await startCopy(using, db, now);
  if (!started[0]) throw new Error("busy");
  return carryOut(started[0].id, { pieceBytes, stopAfter, twice, afterStep, whileAsleep });
}
export async function carryOut(id: string, { pieceBytes = 4_000_000, stopAfter = Infinity, twice = false, afterStep, whileAsleep }: How = {}) {
  const ran = { steps: [] as string[], results: [] as unknown[], slept: 0, error: null as string | null };
  const step = (async (name: string, work: () => Promise<unknown>) => {
    if (ran.steps.length >= stopAfter) throw new Unplugged();
    if (ran.steps.includes(name)) throw new Error(`two steps are called ${name}`);
    ran.steps.push(name);
    for (let n = 1; ; n++) {
      try {
        let result = await work();
        if (twice) result = await work();
        ran.results.push(result);
        await afterStep?.(name);
        return JSON.parse(JSON.stringify(result ?? null));
      } catch (error) {
        if (n === 5) throw error;
      }
    }
  }) as RunStep;
  try {
    await runCopy(env, id, step, async (_name, seconds) => { ran.slept += seconds; await whileAsleep?.(); }, { open: openBigQuery, pieceBytes });
  } catch (error) {
    ran.error = error instanceof Unplugged ? "unplugged" : (error as { code?: string }).code ?? String(error);
  }
  return ran;
}
