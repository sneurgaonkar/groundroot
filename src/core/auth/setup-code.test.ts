import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { openDb } from "../../db/index.ts";
import { workspace } from "../../db/schema.ts";
import { requireSetupCode } from "./setup-code.ts";

const db = openDb(env);
const tryCode = (code: string, ip = "ip") => requireSetupCode(db, env, ip, code);

test("the setup code works until the workspace exists", async () => {
  await expect(tryCode("wrong")).rejects.toMatchObject({ code: "setup_code_wrong" });
  await tryCode(env.SETUP_CODE);
  await db.insert(workspace).values({ id: "workspace", name: "Quillmere Shifts" });
  await expect(tryCode(env.SETUP_CODE)).rejects.toMatchObject({ code: "setup_done" });
});

test("guessing stops after ten tries from one address", async () => {
  for (let i = 0; i < 10; i++) await expect(tryCode("wrong", "a")).rejects.toMatchObject({ code: "setup_code_wrong" });
  await expect(tryCode(env.SETUP_CODE, "a")).rejects.toMatchObject({ code: "too_many_tries" });
  await tryCode(env.SETUP_CODE, "b");
});

test("a missing or short code never matches", async () => {
  await expect(requireSetupCode(db, { ...env, SETUP_CODE: "" }, "c", "")).rejects.toMatchObject({ code: "setup_code_missing" });
});
