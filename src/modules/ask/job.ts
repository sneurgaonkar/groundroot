import { sql } from "drizzle-orm";
import { aiState } from "../../ai/index.ts";
import { EXAMPLES, READY, type ReadyId } from "../../ask/ready.ts";
import { tidyIndex } from "../../ask/words.ts";
import { crmText } from "../../crm-text/store.ts";
import { defineJob, type DataKind } from "../../core/module.ts";
import { calls, campaigns, companies, dailyMetrics, deals, facts, leads, meetings, revenueMonths, signups, searchRows } from "../../db/schema.ts";
import type { Body } from "./output.ts";

const TABLES = { companies, leads, deals, daily_metrics: dailyMetrics, search_rows: searchRows, calls, meetings, signups, revenue_months: revenueMonths, campaigns, facts } satisfies Record<DataKind, unknown>;

export const job = defineJob<Body>({
  // After the nightly syncs, so that a morning question finds yesterday's calls.
  schedule: { at: "5:15" },
  tables: ["quotes", "utterances", "search_text", "activity_text", "activity_search"],
  async read({ db, env, now }) {
    const kinds = Object.keys(TABLES) as DataKind[];
    const row = await db.get<Record<string, number>>(sql`select ${sql.join(kinds.map((kind) => sql`exists(select 1 from ${TABLES[kind]}) as ${sql.identifier(kind)}`), sql`, `)}`);
    const here = (item: { needs: DataKind }) => row[item.needs] === 1;
    return {
      ai: await aiState(env, db, now),
      examples: EXAMPLES.filter(here).map((item) => item.text),
      ready: (Object.keys(READY) as ReadyId[]).filter((id) => here(READY[id])).map((id) => ({ id, label: READY[id].label })),
    };
  },
  /** Brings the word search up to date and drops copies of deleted lines and texts. */
  async run({ env }) {
    const done = [await tidyIndex(env), await crmText.tidy(env)];
    return { status: done.every(Boolean) ? "ok" : "partial", inputIds: [] };
  },
});
