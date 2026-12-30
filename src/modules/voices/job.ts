import { voiceQuery } from "../../core/api/voices.ts";
import { defineJob } from "../../core/module.ts";
import { codeOf } from "../../ops/errors.ts";
import { checkFactsAgainstCalls } from "../../voices/against.ts";
import { readVoices } from "../../voices/page.ts";
import { readCalls } from "../../voices/read.ts";
import { voicesRecipe } from "../../voices/recipe.ts";
import type { Body } from "./output.ts";

/** Well inside the 15 minutes and the number of queries that one scheduled call gets. */
const NIGHT = { most: 60, seconds: 8 * 60, again: true };

export const job = defineJob<Body>({
  // After the nightly syncs, and a quarter of an hour before the search takes in what is new.
  schedule: { at: "5:00" },
  tables: ["jobs", "calls", "utterances", "quotes", "companies", "deals", "people", "user", "owners", "facts", "decisions", "module_settings", "ai_runs", "workspace", "vectors"],
  read(ctx) {
    // Anyone can type behind the "?", so what makes no sense there is left out.
    const asked = voiceQuery.safeParse(ctx.query ?? {});
    return readVoices(ctx, asked.success ? asked.data : {});
  },
  async run({ env, db, now, workspace }) {
    const { read, failed, left, stopped } = await readCalls({ env, db, now, workspace, recipe: await voicesRecipe(db) }, NIGHT);
    if (stopped) return { status: "partial", inputIds: read };
    try {
      await checkFactsAgainstCalls({ env, db, now, workspace });
    } catch (error) {
      // Switched off or used up is somebody's choice, and the page says so. It looks again tomorrow.
      if (!["ai_off", "ai_limit"].includes(codeOf(error))) throw error;
      return { status: "partial", inputIds: read };
    }
    return { status: failed > 0 || left > 0 ? "partial" : "ok", inputIds: read };
  },
});
