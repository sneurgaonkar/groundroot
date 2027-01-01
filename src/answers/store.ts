// What the rows of ai_answers hold, and which of them count: your own as soon
// as there is one question of your own, and the sample's until then.
import { sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { z } from "zod";
import { claimState } from "../core/api/answers.ts";
import { SAMPLE_PREFIX } from "../db/schema.ts";

export const named = z.array(z.object({ name: z.string(), own: z.boolean() }));
export type Named = z.output<typeof named>[number];
export const cited = z.array(z.object({ url: z.string(), title: z.string().nullable(), /** A page of the company itself. */ own: z.boolean() }));
export type Cited = z.output<typeof cited>[number];
export const claims = z.object({
  /** False until the sentences about the company were compared with the approved facts. */
  checked: z.boolean(),
  /** Sentences that weren't given to the AI, because they hold an address or speak to a machine. */
  skipped: z.number(),
  found: z.array(z.object({ id: z.string(), sentence: z.string(), factId: z.string(), state: claimState, by: z.string().nullable(), at: z.iso.datetime().nullable() })),
});
export type Claims = z.output<typeof claims>;
export const UNCHECKED: Claims = { checked: false, skipped: 0, found: [] };

/** For an id of ai_questions, or a question_id. */
export const counts = (id: SQL | SQLWrapper): SQL => sql`(${id} glob ${`${SAMPLE_PREFIX}*`}) = (not exists (select 1 from ai_questions where id not glob ${`${SAMPLE_PREFIX}*`}))`;
