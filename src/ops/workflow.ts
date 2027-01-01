// The long work Cloudflare runs in the background, step by step: backups, exports,
// deleting everything, weekly reviews, leadership summaries, the look at what is new for the Brain, the first setup of the Brain, changes that a person
// approved in Clean-up, and the copy to the company's own BigQuery. They share one Workflow, so an install needs no new
// setting in Cloudflare for them. A run without `work` is a backup.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import { runCleanup } from "../cleanup/work.ts";
import { runCopy } from "../copy-out/run.ts";
import { AppError } from "../core/errors.ts";
import { runExport } from "../your-data/export.ts";
import { runErase } from "../your-data/erase.ts";
import { runReview, type ReviewWork } from "../review/run.ts";
import { runSummary, type SummaryWork } from "../leadership/run.ts";
import { runCurrent, type CurrentWork } from "../current/run.ts";
import { brainRecipe } from "../learn/routes.ts";
import { realTools, runLearn, type LearnWork } from "../learn/run.ts";
import { runBackup, type RunStep } from "./backup.ts";
import { codeOf } from "./errors.ts";

export type Work = { work?: "export" | "erase" | "cleanup" | "copy" } | ReviewWork | SummaryWork | CurrentWork | LearnWork;

/** A thin wrapper: Cloudflare runs the steps one by one and repeats one that fails. */
export class BackupWorkflow extends WorkflowEntrypoint<Env, Work> {
  override async run({ instanceId, payload }: Readonly<WorkflowEvent<Work>>, workflow: WorkflowStep): Promise<{ bytes: number } | { done: number }> {
    const step: RunStep = async (name, work) => {
      try {
        return await (workflow.do(name, { retries: { limit: 4, delay: "10 seconds", backoff: "exponential" }, timeout: "15 minutes" }, async () => {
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
    const sleep = (name: string, seconds: number) => workflow.sleep(name, seconds * 1000);
    if (payload?.work === "erase") return runErase(this.env, instanceId, step, sleep);
    if (payload?.work === "cleanup") return runCleanup(this.env, instanceId, step, sleep);
    if (payload?.work === "copy") return runCopy(this.env, instanceId, step, sleep);
    if (payload?.work === "review") return runReview(this.env, instanceId, payload, step);
    if (payload?.work === "summary") return runSummary(this.env, instanceId, payload, step);
    if (payload?.work === "current") return runCurrent(this.env, instanceId, step);
    if (payload?.work === "learn") return runLearn(this.env, instanceId, step, realTools(brainRecipe));
    return payload?.work === "export" ? runExport(this.env, instanceId, step) : runBackup(this.env, instanceId, step);
  }
}
