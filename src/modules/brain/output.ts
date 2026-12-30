import { z } from "zod";
import { decisionView, documentRow, factView } from "../../core/contract.ts";
import { FEATURE_STATES } from "../../brain/playbook.ts";
import { keepCurrent } from "../../current/shape.ts";
export { keepCurrent, type KeepCurrent } from "../../current/shape.ts";

export const PLAYBOOK_PAGES = ["message-guide", "product-tour", "buyer-questions", "competitors"] as const;
/** A fact as the Playbook shows it. It is made from the Brain each time the page opens, and kept nowhere. */
const told = factView.pick({ id: true, key: true, type: true, statement: true, value: true, audience: true, sayLine: true, confirmedAt: true, questioned: true }).extend({
  owner: z.string().nullable(),
  /** A feature's, the most cautious of all facts about it. */
  state: z.enum(FEATURE_STATES).nullable(),
  /** True when another fact gives this feature another state. */
  disagrees: z.boolean(),
});
export const playbook = z.object({ page: z.enum(PLAYBOOK_PAGES), canEdit: z.boolean(), facts: z.array(told), more: z.boolean() });
export type Playbook = z.output<typeof playbook>;

/** The first page of the Brain. */
export const main = z.object({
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
export type Body = z.output<typeof main>;
export const output = z.union([playbook, keepCurrent, main]);
