// The app itself, with its databases some milliseconds away. Only for `npm run load` with LOAD_DISTANCE_MS.
import app, { BackupWorkflow, SyncWorkflow } from "../../src/worker.ts";
import { far } from "./far.ts";

export { BackupWorkflow, SyncWorkflow };

type Far = Env & { LOAD_DISTANCE_MS: string };
const away = (env: Far): Env => ({ ...env, DB: far(env.DB, Number(env.LOAD_DISTANCE_MS)), SEARCH: far(env.SEARCH, Number(env.LOAD_DISTANCE_MS)) });

export default {
  fetch: (request, env, ctx) => app.fetch(request, away(env), ctx),
  scheduled: (event, env) => app.scheduled(event, env),
  queue: (batch, env) => app.queue(batch, env),
} satisfies ExportedHandler<Far>;
