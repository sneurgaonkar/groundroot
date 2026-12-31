// Topics where a wrong sentence can hurt whoever reads it. Code looks for the
// words, so the stop doesn't depend on an AI. It would rather ask once too
// often: a person who may approve answers with one click.
import { sentencesIn } from "../ai/claims.ts";
import type { AREAS } from "../core/api/write.ts";

export type Area = (typeof AREAS)[number];
export type Sensitive = { area: Area; text: string };

const WORDS: Record<Area, RegExp> = {
  legal: /\b(?:legal(?:ly)?|illegal(?:ly)?|unlawful|lawful(?:ly)?|lawsuits?|law ?firms?|lawyers?|attorneys?|litigation|liab(?:le|ility|ilities)|negligen(?:t|ce)|statut(?:e|es|ory)|regulat(?:ion|ions|ory|ors?)|(?:labor|labour|employment|overtime|privacy|state|federal|contract|copyright|wage) laws?|(?:the|by|against the|required by) law|complian(?:t|ce)|comply(?:ing)? with|hipaa|gdpr|ccpa|flsa|osha|ada|sued?|suing|sue (?:you|them|us)|court|class action|terms of employment)\b/i,
  tax: /\b(?:tax(?:es|able|ed|ation)?|irs|1099s?|w-?2s?|deductibles?|(?:tax|business) deductions?|write[- ]offs?|write (?:it|this|them) off|vat|withholding|depreciat(?:e|ion)|capital gains?)\b/i,
  medical: /\b(?:diagnos(?:e|es|ed|is|tic)|symptoms?|treatments? (?:for|of|plan)|medications?|medicines?|dos(?:e|es|age|ages)|prescri(?:be|bed|bes|ption|ptions)|cures?|cured|therap(?:y|ies|eutic)|side effects?|clinical(?:ly)? (?:proven|trials?|advice|decisions?)|medical (?:advice|condition|treatment|risk)|patient (?:safety|outcomes?|care decisions?)|vaccin(?:e|es|ation)|infections?|disease|illness(?:es)?|depression|anxiety disorder)\b/i,
  money: /\b(?:financial (?:advice|advis[eo]r|planning)|invest(?:ing|ors?)?(?= (?:in )?(?:stocks?|shares|bonds|funds?|crypto|securities|the market|your savings|real estate))|(?:stocks?|bonds?|securities|mutual funds?|index funds?|crypto(?:currency)?|bitcoin)\b(?! (?:up|room))|401\(?k\)?|pensions?|retirement (?:plan|savings|account|fund)s?|mortgages?|refinanc(?:e|ing)|loans?|interest rates?|credit scores?|guaranteed returns?|return on (?:your )?(?:savings|capital)|bankrupt(?:cy)?|insurance (?:cover|coverage|claims?|polic(?:y|ies)))\b/i,
};

/** Each sentence with such a word, once for each area. Headings count too. */
export function findSensitive(text: string): Sensitive[] {
  const found: Sensitive[] = [];
  for (const sentence of sentencesIn(text)) {
    for (const [area, words] of Object.entries(WORDS) as [Area, RegExp][]) {
      if (words.test(sentence.text) && !found.some((one) => one.area === area && one.text === sentence.text)) found.push({ area, text: sentence.text });
    }
  }
  return found;
}
