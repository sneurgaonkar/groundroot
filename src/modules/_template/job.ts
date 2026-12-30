// When the module runs and which rows it reads.
import { desc } from "drizzle-orm";
import { defineJob } from "../../core/module.ts";
import { campaigns } from "../../db/schema.ts";
import type { Body } from "./output.ts";

export const job = defineJob<Body>({
  // null: nothing runs by itself, the page reads its rows when someone opens it.
  // To run nightly, write { at: "4:30" }, never between 1:00 and 3:00, and add
  // run() and `tables`, the list of every table that it reads or changes.
  schedule: null,

  // Only called once the data named under "needs" is there. It must not write.
  // With several pages in module.json, `page` says which one was opened.
  async read({ db }) {
    return {
      campaigns: await db
        .select({ id: campaigns.id, name: campaigns.name, channel: campaigns.channel, startsOn: campaigns.startsOn })
        .from(campaigns)
        .orderBy(desc(campaigns.startsOn))
        .limit(20),
    };
  },
});
