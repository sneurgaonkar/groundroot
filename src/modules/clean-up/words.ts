import type { ProposalKind } from "../../cleanup/kinds.ts";
import type { Shown } from "../../cleanup/shapes.ts";

export const KINDS: Record<ProposalKind, { title: string; note: string }> = {
  stale_deal: { title: "Quiet deals", note: "Open deals with no change for 60 days." },
  late_close_date: { title: "Close dates that have passed", note: "Open deals that should have closed by now." },
  no_close_date: { title: "Deals without a close date", note: "Without one, a deal is missing from every forecast." },
  stage_back: { title: "Deals that went back a stage", note: "Nearly all other deals go the other way, so it may be a slip." },
  duplicate_contact: { title: "Contacts that may be the same person", note: "Groundroot never merges them, because HubSpot can't undo a merge." },
  duplicate_company: { title: "Companies that may be the same", note: "They have the same website. Groundroot never merges them." },
  no_domain: { title: "Companies without a website", note: "All their contacts use one address, so we know what is missing." },
};

export const STATES: Record<Shown["state"], readonly ["good" | "warn" | "bad" | "plain", string]> = {
  open: ["plain", "On the list"], waiting: ["plain", "Waiting"], changed: ["good", "Changed"], not_changed: ["warn", "Not changed"], unknown: ["bad", "Not sure"],
  undoing: ["plain", "Being undone"], undone: ["plain", "Undone"], left_out: ["plain", "Fine as it is"], done: ["good", "Fixed by you"],
};
/** In the order that matters to someone who looks at a batch. */
export const ORDER: readonly Shown["state"][] = ["unknown", "not_changed", "waiting", "undoing", "changed", "undone"];

export const nameOf = ({ records }: Shown): string => records.map(({ name }) => name).join(" and ");
