import { eq } from "drizzle-orm";
import type { Db } from "../../db/index.ts";
import { jobs, workspace } from "../../db/schema.ts";
import { sameText } from "../crypto.ts";
import { AppError, defineErrors } from "../errors.ts";
import { takeTry } from "../limits.ts";

defineErrors({
  setup_done: { status: 403, what: "This Groundroot is already set up, so the setup code no longer works.", next: "Sign in, or ask an owner for an invite link." },
  setup_code_wrong: { status: 403, what: "That setup code isn't right.", next: "Type the code you chose as SETUP_CODE in Cloudflare when you installed Groundroot. Capital and small letters count." },
  erase_running: { status: 409, what: "Everything that was in this Groundroot is still being deleted.", next: "Wait a few minutes, then try again. It carries on by itself." },
  setup_code_missing: { status: 503, what: "Groundroot has no setup code, or it is shorter than 12 characters.", next: "In Cloudflare, open Workers & Pages, choose your Groundroot, then Settings, Variables and Secrets. Add a secret named SETUP_CODE with at least 12 characters, then reload this page." },
});

/** Held from the moment someone deletes everything until the last of it is gone. */
export const ERASE_LOCK = "erase";

export async function isSetUp(db: Db): Promise<boolean> {
  return (await db.select({ id: workspace.id }).from(workspace).limit(1)).length > 0;
}

/** The code works only until the workspace exists. Whoever saves the workspace row must do it in the same batch() as the first account. */
export async function requireSetupCode(db: Db, env: Env, ipHash: string, code: string): Promise<void> {
  if (await isSetUp(db)) throw new AppError("setup_done");
  if ((await db.select({ id: jobs.id }).from(jobs).where(eq(jobs.name, ERASE_LOCK))).length > 0) throw new AppError("erase_running");
  if (!env.SETUP_CODE || env.SETUP_CODE.length < 12) throw new AppError("setup_code_missing");
  await takeTry(db, `setup:${ipHash}`, 10);
  await takeTry(db, "setup:all", 100);
  if (!(await sameText(env.ENCRYPTION_SECRET, code, env.SETUP_CODE))) throw new AppError("setup_code_wrong");
}
