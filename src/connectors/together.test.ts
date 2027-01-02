// The real parts, one after the other: the routes, the file reader, the sync,
// the removal and the page. Only the Workflow is a plain function.
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { API } from "../core/contract.ts";
import { companies, sources, user, workspace } from "../db/schema.ts";
import { job } from "../modules/connections/job.ts";
import { output } from "../modules/connections/output.ts";
import { as, db, request } from "../ops/test-helpers.ts";
import { runDelete } from "../sync/remove.ts";
import { runSync, type Steps } from "../sync/run.ts";
import { noted } from "../sync/test-kit.ts";
import { uploadRoutes } from "./csv/routes.ts";
import { connectionRoutes } from "./routes.ts";

const steps: Steps = { run: async (_name, work) => JSON.parse(JSON.stringify((await work()) ?? null)), sleep: async () => {} };
const FILE = "Record ID,Company name,Phone\n1,Harbor Lane,555-0100\n2,Fernhill Clinic,\n3,,\n";

const workflow = noted();
async function send(method: string, path: string, body?: BodyInit, type = "application/json") {
  const response = await request(method, path, "owner", { ...(body && { body, headers: { "content-type": type } }) }, workflow.env, [...connectionRoutes, ...uploadRoutes]);
  const answer = (await response.json()) as any;
  expect(answer.error).toBeUndefined();
  return answer;
}
const page = async () => output.parse(await job.read({ db, env, now: new Date(), workspace: { timeZone: "America/New_York" } as never, role: "owner" })).tools.find((tool) => tool.kind === "other_crm")!.connection;

beforeEach(async () => {
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts" });
  await db.insert(user).values({ id: as("owner")!.id, name: "Maya", email: "maya@quillmere.example", role: "owner" });
});

test("a file goes from the upload to the page, and its data goes away again", async () => {
  const { id, next } = await send("POST", "/api/connections", JSON.stringify({ kind: "other_crm", route: "csv" }));
  expect(next).toBe("upload");
  expect(await page()).toMatchObject({ state: "needs_file", lastOkAt: null, sync: null });

  const { fileId, match } = API.uploadFile.returns.parse(await send("POST", `/api/connections/${id}/files?object=companies`, FILE, "text/csv"));
  expect(await send("POST", `/api/connections/${id}/imports`, JSON.stringify({ fileId, object: "companies", match }))).toEqual({ next: "syncing", id });
  expect(await page()).toMatchObject({ id, route: "csv", state: "connected", lastOkAt: null, sync: { status: "running" } });

  expect(workflow.started).toHaveLength(1);
  await runSync(env, workflow.started[0]!, steps);
  expect((await db.select().from(companies)).map(({ name }) => name).sort()).toEqual(["Fernhill Clinic", "Harbor Lane"]);
  expect(await page()).toMatchObject({ state: "connected", problem: null, late: false, lastOkAt: expect.any(String), sync: { id: workflow.started[0]!.runId, status: "partial", rowsIn: 2, rowsSkipped: 1 } });
  expect(await send("GET", `/api/connections/${id}/rejected`)).toEqual({ rows: [{ ref: "Row 4", why: "Company name: this is empty." }], more: 0 });

  await send("DELETE", `/api/connections/${id}?data=delete`);
  expect(await page()).toMatchObject({ state: "disconnected", sync: { id: "delete", status: "running" } });
  const removal = workflow.started[1]!;
  expect(removal).toMatchObject({ sourceId: id, work: "delete" });
  await runDelete(env, removal, steps, () => new Date());
  expect(await db.select().from(companies)).toEqual([]);
  expect(await db.select().from(sources).where(eq(sources.id, id))).toEqual([]);
  expect(await page()).toBeNull();
});
