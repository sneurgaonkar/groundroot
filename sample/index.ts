import { API } from "../src/core/contract.ts";
import { AppError, defineErrors } from "../src/core/errors.ts";
import { route, type Route } from "../src/core/http.ts";
import { workspace } from "../src/db/schema.ts";
import { forgetAgain } from "../src/your-data/person.ts";
import { SOURCE_ID } from "./generate.ts";
import { loadSample, readSample, removeSample } from "./load.ts";

export { loadSample, removeSample } from "./load.ts";

defineErrors({
  sample_needs_workspace: { status: 409, what: "The sample can't be loaded before Groundroot is set up.", next: "Finish the setup, then load the sample again." },
});

export const sampleRoutes: Route[] = [
  route({
    ...API.loadSample,
    handler: async ({ env, db, actor, ipHash }) => {
      const [settings] = await db.select({ timeZone: workspace.timeZone }).from(workspace).limit(1);
      if (!settings) throw new AppError("sample_needs_workspace");
      await loadSample(env, settings, new Date(), { actorId: actor.id, ipHash });
      await forgetAgain(env, SOURCE_ID, settings.timeZone);
      return readSample(env);
    },
  }),
  route({ ...API.removeSample, handler: ({ env, actor, ipHash }) => removeSample(env, { actorId: actor.id, ipHash }) }),
];
