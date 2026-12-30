import { z } from "zod";
import { decisionView, documentRow, factView } from "../../core/contract.ts";

export const output = z.object({
  /** Today in the workspace's time zone, to tell which reviews are due. */
  today: z.iso.date(),
  canEdit: z.boolean(),
  facts: z.array(factView),
  /** True when there are more approved facts than one page holds. */
  more: z.boolean(),
  // The rest is for owners and editors. A reader gets empty lists.
  drafts: z.array(factView),
  questions: z.array(decisionView),
  documents: z.array(documentRow),
  people: z.array(z.object({ id: z.string(), name: z.string() })),
});
export type Body = z.output<typeof output>;
