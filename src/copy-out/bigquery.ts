// THE ONLY CODE THAT WRITES TO A COMPANY'S DATA WAREHOUSE.
//
// What holds it in:
// - It uses a key of its own, and a token that no connector asks for.
// - Every request goes through sendCopy, whose list (src/connectors/allowed.ts)
//   has only this dataset, and only tables and columns of our own list.
// - It makes the dataset itself and puts this install's mark on it. `check`
//   looks at the mark, and `tables` at the mark of each table.
//
// Uploads: https://docs.cloud.google.com/bigquery/docs/reference/api-uploads#resumable
// Load jobs: https://docs.cloud.google.com/bigquery/docs/reference/rest/v2/Job (free, and WRITE_TRUNCATE replaces a table in one go or not at all)
import { z } from "zod";
import type { CopyTarget } from "../connectors/allowed.ts";
import { accountEmail, getToken } from "../connectors/google/key.ts";
import { expectShape } from "../connectors/records.ts";
import { sendCopy, throwIfBusy, type CopyAnswer, type CopyRequest } from "../connectors/send.ts";
import { TryAgain } from "../connectors/types.ts";
import { AppError } from "../core/errors.ts";
import { COPIED, COPY_LABEL, COPY_NOTE, fieldsOf, HISTORY_DAYS, type CopyPlace } from "./tables.ts";
import "./errors.ts";

/** What another warehouse would need too. */
export interface CopyLake {
  /** Makes the place for the copy, or finds the one that we made. Refuses any other. */
  prepare(): Promise<void>;
  /** The place is there and has our mark. */
  check(): Promise<void>;
  /** Our own tables that are there. Refuses if someone else's has a name that we need. */
  tables(): Promise<string[]>;
  /** Starts to replace one table. Until its last part has arrived, the old one stays as it is. */
  begin(table: string, job: string): Promise<string>;
  /** Sends the next part. `null` asks only how far it is. */
  send(upload: string, part: Part | null): Promise<Reached>;
  /** Whether a table has been replaced. */
  finished(job: string): Promise<boolean>;
  /** Removes one of our tables. One that is gone already is fine. */
  drop(table: string): Promise<void>;
}
/** `total` is the size of the whole upload, once this part is the last. */
export type Part = { bytes: Uint8Array<ArrayBuffer>; from: number; total: number | null };
/** How many bytes have arrived. `whole` once Google has all of them and started its work. */
export type Reached = { at: number; whole: boolean };
export type CopyPlaceOf = CopyTarget & { key: string; location: CopyPlace };

const SCOPE = "https://www.googleapis.com/auth/bigquery";
const REUSE_MS = 50 * 60_000;
const labels = z.record(z.string(), z.string()).default({});
const aboutDataset = z.object({ labels, location: z.string() });
const aboutTables = z.object({ tables: z.array(z.object({ tableReference: z.object({ tableId: z.string() }), labels })).default([]), nextPageToken: z.string().optional() });
const problem = z.object({ reason: z.string().default(""), message: z.string().default("") });
const aboutJob = z.object({ status: z.object({ state: z.string(), errorResult: problem.optional() }) });

export function openBigQuery({ key, location, ...target }: CopyPlaceOf): CopyLake {
  const { project, dataset, mark } = target;
  const home = `https://bigquery.googleapis.com/bigquery/v2/projects/${project}`;
  const here = `${home}/datasets/${dataset}`;
  let token: { value: Promise<string>; from: number } | null = null;
  const ask = async (address: string, request: Omit<CopyRequest, "key">): Promise<CopyAnswer> => {
    if (!token || Date.now() - token.from > REUSE_MS) token = { value: getToken(key, SCOPE), from: Date.now() };
    return sendCopy(target, address, { ...request, key: await token.value });
  };
  /** The dataset as Google describes it, or null if there is none. */
  const look = async () => {
    const answer = await ask(here, { method: "GET" });
    if (answer.status === 404) return null;
    if (answer.status !== 200) return refuse(answer);
    return expectShape(aboutDataset, answer.body);
  };
  const mustBeOurs = (found: z.output<typeof aboutDataset>) => {
    if (found.labels[COPY_LABEL] !== mark) throw new AppError("copy_dataset_taken");
    if (found.location.toUpperCase() !== location) throw new AppError("copy_other_place");
  };

  return {
    prepare: async () => {
      const found = await look();
      if (found) return mustBeOurs(found);
      const made = await ask(`${home}/datasets`, { method: "POST", body: {
        datasetReference: { projectId: project, datasetId: dataset }, location, description: COPY_NOTE, labels: { [COPY_LABEL]: mark }, maxTimeTravelHours: String(HISTORY_DAYS * 24),
        access: [{ role: "OWNER", specialGroup: "projectOwners" }, { role: "OWNER", userByEmail: accountEmail(key) }],
      } });
      // 409: someone made one with this name a moment ago, perhaps we did, in a try whose answer was lost.
      if (made.status !== 200 && made.status !== 409) return refuse(made);
      const now = await look();
      if (!now) throw new AppError("copy_dataset_gone");
      mustBeOurs(now);
    },
    check: async () => {
      const found = await look();
      if (!found) throw new AppError("copy_dataset_gone");
      mustBeOurs(found);
    },
    tables: async () => {
      const ours: string[] = [];
      for (let page: string | undefined, more = true; more; more = page !== undefined) {
        const answer = await ask(`${here}/tables?${new URLSearchParams({ maxResults: "1000", ...(page && { pageToken: page }) })}`, { method: "GET" });
        if (answer.status !== 200) return refuse(answer);
        const { tables, nextPageToken } = expectShape(aboutTables, answer.body);
        for (const { tableReference: { tableId }, labels: marks } of tables) {
          if (!Object.hasOwn(COPIED, tableId)) continue; // someone else's, and never touched
          if (marks[COPY_LABEL] !== mark) throw new AppError("copy_table_taken");
          ours.push(tableId);
        }
        page = nextPageToken || undefined;
      }
      return ours;
    },
    begin: async (table, job) => {
      const answer = await ask(`https://bigquery.googleapis.com/upload/bigquery/v2/projects/${project}/jobs?uploadType=resumable`, { method: "POST", body: {
        jobReference: { projectId: project, jobId: job, location },
        configuration: { load: {
          destinationTable: { projectId: project, datasetId: dataset, tableId: table },
          sourceFormat: "NEWLINE_DELIMITED_JSON", encoding: "UTF-8", createDisposition: "CREATE_IF_NEEDED", writeDisposition: "WRITE_TRUNCATE",
          schema: { fields: fieldsOf(table) }, destinationTableProperties: { labels: { [COPY_LABEL]: mark } },
        } },
      } });
      if (answer.status !== 200) return refuse(answer);
      if (!answer.location) throw new AppError("tool_bad_answer");
      return answer.location;
    },
    send: async (upload, part) => {
      const range = part === null ? "bytes */*" : part.bytes.length === 0 ? `bytes */${part.total}` : `bytes ${part.from}-${part.from + part.bytes.length - 1}/${part.total ?? "*"}`;
      const answer = await ask(upload, { method: "PUT", range, ...(part && part.bytes.length > 0 && { piece: part.bytes }) });
      // 308 is how Google says "go on". Without a range, nothing has arrived.
      if (answer.status === 308) return { at: answer.range === null ? 0 : Number(/^bytes=0-(\d{1,15})$/.exec(answer.range)?.[1] ?? NaN) + 1, whole: false };
      if (answer.status === 200 || answer.status === 201) return { at: part ? part.from + part.bytes.length : 0, whole: true };
      if (answer.status === 404 || answer.status === 410) return { at: NaN, whole: false }; // this upload has run out, so it has to start over
      return refuse(answer);
    },
    finished: async (job) => {
      const answer = await ask(`${home}/jobs/${job}?${new URLSearchParams({ location })}`, { method: "GET" });
      if (answer.status !== 200) return refuse(answer);
      const { status: { state, errorResult } } = expectShape(aboutJob, answer.body);
      if (errorResult) return refuseJob(errorResult.reason);
      return state === "DONE";
    },
    drop: async (table) => {
      const answer = await ask(`${here}/tables/${table}`, { method: "DELETE" });
      if (![200, 204, 404].includes(answer.status)) refuse(answer);
    },
  };
}

/** Google's words can name a dataset or a person, so only its codes are read and none of it is kept. */
function refuse({ status, body, waitSeconds }: CopyAnswer): never {
  const text = JSON.stringify(body ?? "").toLowerCase();
  if (/quotaexceeded/.test(text) && status !== 200) throw new AppError("tool_daily_limit");
  if (status === 403 && /ratelimitexceeded/.test(text)) throw new TryAgain("tool_slow_down", waitSeconds);
  throwIfBusy(status, waitSeconds);
  if (status === 403 && /service_disabled|accessnotconfigured|has not been used in project/.test(text)) throw new AppError("warehouse_api_off");
  if (status === 401) throw new AppError("google_key_revoked");
  if (status === 403) throw new AppError("copy_no_access");
  if (status === 404) throw new AppError("copy_dataset_gone");
  throw new AppError("copy_refused");
}
/** Why a job ended without replacing the table. */
function refuseJob(reason: string): never {
  if (["backendError", "internalError", "rateLimitExceeded", "jobBackendError", "jobInternalError", "jobRateLimitExceeded", "tableUnavailable", "timeout", "stopped"].includes(reason)) throw new AppError("copy_no_answer");
  if (reason === "quotaExceeded") throw new AppError("tool_daily_limit");
  if (reason === "accessDenied") throw new AppError("copy_no_access");
  if (reason === "notFound") throw new AppError("copy_dataset_gone");
  throw new AppError("copy_refused");
}
