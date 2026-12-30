import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { AppError } from "../core/errors.ts";
import { codeOf } from "../ops/errors.ts";
import type { SyncParams } from "./locks.ts";
import { runSync, type Steps, type SyncResult } from "./run.ts";

/** A thin wrapper: Cloudflare runs the steps one by one and repeats one that fails. */
export class SyncWorkflow extends WorkflowEntrypoint<Env, SyncParams> {
  override async run(event: Readonly<WorkflowEvent<SyncParams>>, step: WorkflowStep): Promise<SyncResult> {
    const run: Steps["run"] = async (name, work) => {
      try {
        return await (step.do(name, { retries: { limit: 4, delay: "10 seconds", backoff: "exponential" }, timeout: "15 minutes" }, async () => {
          try {
            return await work();
          } catch (error) {
            // Cloudflare stores a failed step's message, so it gets a code and nothing else.
            throw new Error(codeOf(error));
          }
        }) as ReturnType<typeof work>);
      } catch (error) {
        // Only the message survives the trip through Cloudflare, so the code is read back from it.
        const code = /([a-z_]{1,60})$/.exec(error instanceof Error ? error.message : "")?.[1];
        throw new AppError(code ?? "internal");
      }
    };
    return runSync(this.env, event.payload, { run, sleep: (name, seconds) => step.sleep(name, seconds * 1000) });
  }
}
