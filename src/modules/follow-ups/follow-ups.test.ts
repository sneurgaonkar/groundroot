import { beforeEach, expect, test } from "vitest";
import type { Role } from "../../core/http.ts";
import { add, addCompany, addTeam, as, at, NOW, read } from "../../followups/test-kit.ts";
import { job } from "./job.ts";
import { output } from "./output.ts";

beforeEach(async () => { await addTeam(); await addCompany("Aspen", { deal: {} }); await add("email", "03-01 09:00", "Aspen", {}); await read(at("03-10 10:00")); });
const open = async (role: Role, page?: string, query?: Record<string, string>) => { const { env, db, workspace } = await as(role); return output.parse(await job.read({ env, db, workspace, now: NOW, role, page, query, personId: `person-${role}` })); };

test("each page comes with what it starts with, and nothing else", async () => {
  const filled = (body: object) => Object.entries(body).filter(([, part]) => part !== null).map(([name]) => name);
  expect(filled(await open("owner"))).toEqual(["list"]);
  expect(filled(await open("owner", "setup"))).toEqual(["setup"]);
  expect(filled(await open("owner", "activity"))).toEqual(["own", "team"]);
  expect(filled(await open("owner", "reopen"))).toEqual(["reopen"]);
});
test("the team's totals and who is who are only for owners", async () => {
  for (const role of ["editor", "reader"] as const) {
    expect((await open(role, "activity")).team).toBeNull();
    expect((await open(role, "setup")).setup).toBeNull();
  }
});
test("the address picks whose list it is, for an owner only", async () => {
  expect((await open("owner", undefined, { who: "all" })).list!.who).toBe("all");
  expect((await open("editor", undefined, { who: "all" })).list!.who).toBe("mine");
});
test("without a person there is no list, and nobody else's either", async () => {
  const { env, db, workspace } = await as("owner");
  for (const page of [undefined, "activity", "setup", "reopen"]) expect(await job.read({ env, db, workspace, now: NOW, role: "owner", page })).toEqual({ list: null, setup: null, own: null, team: null, atRisk: null, leads: null, reopen: null });
});
