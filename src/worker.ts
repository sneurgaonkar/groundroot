import { getActor } from "./core/auth/index.ts";
import { buildApp } from "./core/http.ts";
import { handleQueue } from "./ops/queue.ts";
import { runDueJobs } from "./ops/scheduler.ts";
import { routes } from "./routes.ts";

export { BackupWorkflow } from "./ops/backup.ts";

const app = buildApp(routes, { getActor });

export default {
  fetch: app.fetch,
  scheduled: (event, env) => runDueJobs(env, new Date(event.scheduledTime)),
  queue: handleQueue,
} satisfies ExportedHandler<Env>;
