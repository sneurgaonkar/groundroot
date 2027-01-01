import { afterEach, describe, expect, test, vi } from "vitest";
import { checkCopy, type CopyAsk, type CopyTarget } from "../connectors/allowed.ts";
import { send, sendCopy } from "../connectors/send.ts";
import { answerWith, json } from "../connectors/test-helpers.ts";
import { COPY_NOTE, fieldsOf } from "./tables.ts";

const files = import.meta.glob<string>(["/src/**/*.ts", "/src/**/*.tsx", "!/src/**/*.test.ts", "!/src/**/test-kit.ts"], { query: "?raw", import: "default", eager: true });

// What the copy may ask of Google, and nothing else.
const TARGET: CopyTarget = { project: "harborlane-data", dataset: "groundroot", mark: "mark1" };
const HOME = "https://bigquery.googleapis.com/bigquery/v2/projects/harborlane-data";
const UPLOAD = "https://bigquery.googleapis.com/upload/bigquery/v2/projects/harborlane-data/jobs?uploadType=resumable";
const HERE = `${HOME}/datasets/groundroot`;
const code = (address: string, ask: CopyAsk, target = TARGET): string | null => {
  try { checkCopy(target, address, ask); return null; } catch (error) { return (error as { code?: string }).code ?? String(error); }
};
const DATASET = {
  datasetReference: { projectId: "harborlane-data", datasetId: "groundroot" }, location: "US", description: COPY_NOTE, labels: { groundroot: "mark1" }, maxTimeTravelHours: "48",
  access: [{ role: "OWNER", specialGroup: "projectOwners" }, { role: "OWNER", userByEmail: "copy@harborlane-data.iam.gserviceaccount.com" }],
};
const load = (changes: object = {}, more: object = {}) => ({
  jobReference: { projectId: "harborlane-data", jobId: "groundroot_abc123", location: "US" }, ...more,
  configuration: { load: {
    destinationTable: { projectId: "harborlane-data", datasetId: "groundroot", tableId: "companies" }, sourceFormat: "NEWLINE_DELIMITED_JSON", encoding: "UTF-8", createDisposition: "CREATE_IF_NEEDED", writeDisposition: "WRITE_TRUNCATE",
    schema: { fields: fieldsOf("companies") }, destinationTableProperties: { labels: { groundroot: "mark1" } }, ...changes,
  } },
});
afterEach(() => void vi.restoreAllMocks());

test("what the copy needs is let through, exactly as asked", () => {
  for (const [address, ask] of [
    [HERE, { method: "GET" }], [`${HERE}/tables?maxResults=1000`, { method: "GET" }], [`${HOME}/jobs/groundroot_abc123?location=US`, { method: "GET" }],
    [`${HOME}/datasets`, { method: "POST", body: DATASET }], [UPLOAD, { method: "POST", body: load() }],
    [`${UPLOAD}&upload_id=x`, { method: "PUT", range: "bytes 0-9/10" }], [`${UPLOAD}&upload_id=x`, { method: "PUT", range: "bytes */*" }],
    [`${HERE}/tables/companies`, { method: "DELETE" }],
  ] as [string, CopyAsk][]) expect(code(address, ask), `${ask.method} ${address}`).toBeNull();
});

describe("what never leaves", () => {
  test.each<[string, CopyAsk["method"]]>([
    // Another dataset, another project, or an address that only looks right.
    [`${HOME}/datasets/finance`, "GET"], [`${HOME}/datasets/finance/tables`, "GET"], [`${HOME}/datasets/finance/tables/companies`, "DELETE"], [`${HOME}/datasets/groundroot2/tables/companies`, "DELETE"],
    [`${HERE.replace("harborlane-data", "other-project")}/tables/companies`, "DELETE"], [`${HERE.replace("bigquery.googleapis.com", "bigquery.googleapis.com.attacker.example")}`, "GET"],
    [HERE.replace("https:", "http:"), "GET"], [HERE.replace("https://", "https://someone@"), "GET"], [`${HERE}/tables/../../finance/tables/companies`, "DELETE"], [`${HERE}/tables/companies%2F..%2Fx`, "DELETE"],
    // More than it may do.
    [HERE, "DELETE"], [`${HERE}?deleteContents=true`, "DELETE"], [`${HERE}/tables/their_table`, "DELETE"], [`${HERE}/tables/companies?x=1`, "DELETE"], [`${HERE}/tables/toString`, "DELETE"], [`${HERE}/tables`, "DELETE"],
    [`${HERE}/tables/companies`, "GET"], [`${HERE}/tables/companies/data`, "GET"], [`${HERE}?datasetView=ACL`, "GET"], [`${HOME}/datasets`, "GET"], [`${HOME}/jobs`, "GET"], [`${HOME}/jobs/someone_elses`, "GET"], [`${HOME}/queries/groundroot_abc123`, "GET"],
    ["https://bigquery.googleapis.com/bigquery/v2/projects", "GET"], [`${HERE}/tables/companies`, "PUT"], [HERE, "PUT"], [`${UPLOAD}`, "PUT"], [`${UPLOAD.replace("resumable", "media")}&upload_id=x`, "PUT"],
    [`${UPLOAD.replace("bigquery.googleapis.com/upload", "storage.googleapis.com/upload")}&upload_id=x`, "PUT"],
  ])("%s by %s", (address, method) => {
    expect(code(address, { method, ...(method === "PUT" && { range: "bytes 0-9/10" }) })).toBe("tool_action_refused");
  });

  test.each<[string, object]>([
    ["of another project", { ...DATASET, datasetReference: { projectId: "other-project", datasetId: "groundroot" } }], ["of another name", { ...DATASET, datasetReference: { projectId: "harborlane-data", datasetId: "finance" } }],
    ["without our mark", { ...DATASET, labels: {} }], ["with another mark", { ...DATASET, labels: { groundroot: "mark2" } }], ["with a longer history", { ...DATASET, maxTimeTravelHours: "168" }], ["without a limit on its history", { ...DATASET, maxTimeTravelHours: undefined }],
    ["open to everyone", { ...DATASET, access: [...DATASET.access, { role: "READER", specialGroup: "allAuthenticatedUsers" }] }], ["let in to a person", { ...DATASET, access: [DATASET.access[0], { role: "OWNER", userByEmail: "someone@wrenfield.example" }] }],
    ["in another place", { ...DATASET, location: "asia-east1" }], ["with anything more", { ...DATASET, externalDatasetReference: {} }],
  ])("a dataset %s", (_what, body) => expect(code(`${HOME}/datasets`, { method: "POST", body })).toBe("tool_action_refused"));

  test.each<[string, object]>([
    ["into another dataset", load({ destinationTable: { projectId: "harborlane-data", datasetId: "finance", tableId: "companies" } })], ["into another project", load({ destinationTable: { projectId: "other-project", datasetId: "groundroot", tableId: "companies" } })],
    ["into a table that isn't on the list", load({ destinationTable: { projectId: "harborlane-data", datasetId: "groundroot", tableId: "user" } })],
    ["that adds to a table", load({ writeDisposition: "WRITE_APPEND" })], ["from somewhere else", load({ sourceUris: ["gs://bucket/x"] })], ["with a column more", load({ schema: { fields: [...fieldsOf("companies"), { name: "secret", type: "STRING" }] } })],
    ["with a column less", load({ schema: { fields: fieldsOf("companies").slice(1) } })], ["with columns it guesses", load({ autodetect: true })], ["with other marks", load({ destinationTableProperties: { labels: { groundroot: "mark2" } } })],
    ["without the mark", load({ destinationTableProperties: undefined })], ["that isn't one", { jobReference: load().jobReference, configuration: { query: { query: "DROP TABLE x" } } }], ["that copies too", { ...load(), configuration: { ...load().configuration, copy: {} } }],
    ["under someone else's name", load({}, { jobReference: { projectId: "harborlane-data", jobId: "nightly", location: "US" } })],
  ])("a load %s", (_what, body) => expect(code(UPLOAD, { method: "POST", body })).toBe("tool_action_refused"));

  test("a body where none belongs, a range where none belongs, and a target that isn't one", () => {
    expect(code(HERE, { method: "GET", body: {} })).toBe("tool_action_refused");
    expect(code(HERE, { method: "GET", range: "bytes 0-1/2" })).toBe("tool_action_refused");
    expect(code(`${UPLOAD}&upload_id=x`, { method: "PUT" })).toBe("tool_action_refused");
    expect(code(`${UPLOAD}&upload_id=x`, { method: "PUT", range: "bytes 0-9/10, 20-30" })).toBe("tool_action_refused");
    for (const target of [{ ...TARGET, project: "a/b" }, { ...TARGET, dataset: "x/../finance" }, { ...TARGET, mark: "" }]) expect(code(HERE, { method: "GET" }, target)).toBe("tool_action_refused");
  });
});

describe("reading and copying never share a way out", () => {
  const every: [string, "GET" | "POST" | "PUT" | "DELETE", object?][] = [[`${HERE}/tables?maxResults=1000`, "GET"], [`${HOME}/datasets`, "POST", DATASET], [UPLOAD, "POST", load()], [`${UPLOAD}&upload_id=x`, "PUT"], [`${HERE}/tables/companies`, "DELETE"], [`${HOME}/jobs/groundroot_abc123?location=US`, "GET"]];
  test("the reading connector is refused all of it", async () => {
    const sent = answerWith(() => json({}));
    for (const [address, method, body] of every) {
      await expect(send("bigquery", address, { method: method as "GET", key: "made-up", ...(body && { body: body as Record<string, unknown> }) }), `${method} ${address}`).rejects.toMatchObject({ code: "tool_action_refused" });
    }
    expect(sent).toEqual([]);
  });

  test("and the copy is refused every question that reads", async () => {
    const sent = answerWith(() => json({}));
    const question = { query: "SELECT `id` FROM `harborlane-data.sales.deals`", useLegacySql: false, maximumBytesBilled: "10737418240" };
    await expect(sendCopy(TARGET, `${HOME}/queries`, { method: "POST", key: "made-up", body: question })).rejects.toMatchObject({ code: "tool_action_refused" });
    await expect(sendCopy(TARGET, `${HOME}/queries/x`, { method: "GET", key: "made-up" })).rejects.toMatchObject({ code: "tool_action_refused" });
    expect(sent).toEqual([]);
  });

  test("only one file has the way out, only one asks for the wider token, and only two open the key", () => {
    const having = (text: RegExp) => Object.entries(files).filter(([, code]) => text.test(code)).map(([path]) => path).sort();
    expect(having(/\bsendCopy\(/)).toEqual(["/src/connectors/send.ts", "/src/copy-out/bigquery.ts"]);
    expect(having(/auth\/bigquery["'`]/)).toEqual(["/src/copy-out/bigquery.ts"]);
    expect(having(/source-copy:/)).toEqual(["/src/copy-out/store.ts"]);
    expect(having(/\bopenBigQuery\b/)).toEqual(["/src/copy-out/bigquery.ts", "/src/copy-out/routes.ts", "/src/copy-out/run.ts", "/src/your-data/erase.ts", "/src/your-data/routes.ts"]);
  });
});
