// The Brain in parts, each for the people who need it. A part is a list of
// kinds of facts, so nothing is stored about it. Screens use this file too, so
// it must not touch the database.
import type { FactType } from "./facts.ts";

export const SECTION_IDS = ["overview", "product", "features", "faq", "enablement", "competitors", "gtm", "counting"] as const;
export type SectionId = (typeof SECTION_IDS)[number];
type Section = {
  id: SectionId; title: string;
  /** Who opens it, and for what. */
  note: string;
  types: readonly FactType[];
  /** The page of the Playbook that is made from it. */
  page?: { name: string; title: string };
};
export const SECTIONS: readonly Section[] = [
  { id: "overview", title: "Overview", note: "Who you are. For everyone, and for someone's first day.", types: ["company"] },
  { id: "product", title: "Product", note: "What you sell and what it costs.", types: ["product", "price"] },
  { id: "features", title: "Features", note: "What each part does, and whether it's live.", types: ["feature"], page: { name: "product-tour", title: "Product tour" } },
  { id: "faq", title: "FAQ", note: "What buyers and customers ask, with the answer to give.", types: ["buyer_question"], page: { name: "buyer-questions", title: "Buyer questions" } },
  { id: "enablement", title: "Sales enablement", note: "Who sales talks to, and proof to bring.", types: ["persona", "proof"] },
  { id: "competitors", title: "Competitors", note: "Who else is considered, and how you compare. For sales and marketing.", types: ["competitor"], page: { name: "competitors", title: "Competitor cards" } },
  { id: "gtm", title: "Go-to-market", note: "Who it's for, why you, and how you say it. For marketing.", types: ["ideal_customer", "positioning", "message_rule", "tone"], page: { name: "message-guide", title: "Message guide" } },
  { id: "counting", title: "How we count", note: "What a lead or a won deal is, and your targets. Numbers follow these.", types: ["definition", "target"] },
];
export const sectionOf = (type: FactType): SectionId => SECTIONS.find((section) => section.types.includes(type))!.id;
