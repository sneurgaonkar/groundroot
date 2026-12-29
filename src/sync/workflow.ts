import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import type { SyncParams } from "./index.ts";

export class SyncWorkflow extends WorkflowEntrypoint<Env, SyncParams> {
  override async run(_event: WorkflowEvent<SyncParams>, _step: WorkflowStep): Promise<void> {}
}
