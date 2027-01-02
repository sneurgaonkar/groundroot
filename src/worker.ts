import { getKeyActor } from "./assistant/keys.ts";
import { getActor } from "./core/auth/index.ts";
import { buildApp } from "./core/http.ts";
import { checkConnection, isApi, servePage } from "./core/pages.ts";
import { handleQueue } from "./ops/queue.ts";
import { runDueJobs } from "./ops/scheduler.ts";
import { routes } from "./routes.ts";

export { BackupWorkflow } from "./ops/workflow.ts";
export { SyncWorkflow } from "./sync/workflow.ts";

const app = buildApp(routes, { getActor: async (request, env, by) => (by === "program" ? null : by === "key" ? getKeyActor(request, env) : getActor(request, env)) });

export default {
  fetch: (request, env, ctx) => checkConnection(request) ?? (isApi(request) ? app.fetch(request, env, ctx) : servePage(request, env)),
  scheduled: (event, env) => runDueJobs(env, new Date(event.scheduledTime)),
  queue: handleQueue,
} satisfies ExportedHandler<Env>;
