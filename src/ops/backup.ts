import { WorkflowEntrypoint } from "cloudflare:workers";

export class BackupWorkflow extends WorkflowEntrypoint<Env> {
  override async run(): Promise<void> {
    throw new Error("backup_not_built");
  }
}
