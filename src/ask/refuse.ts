// What Ask says no to, in plain words, and which tool would know instead.

export const REFUSALS = ["forecast", "cause", "personal", "outside", "order", "unrelated", "unclear"] as const;
export type Refusal = (typeof REFUSALS)[number];
export const REFUSAL_TEXT: Record<Refusal, { what: string; next: string }> = {
  forecast: { what: "I can't predict that. I only show what has already happened.", next: "Ask how the number moved over the last 12 weeks." },
  cause: { what: "I can't tell you why something happened. I can show what changed, and when.", next: "Ask for the number compared with the week before, and look at what was logged around then." },
  personal: { what: "I don't give out personal details, such as someone's email, phone number or pay.", next: "Look the person up in the tool that holds their record, if your role there allows it." },
  outside: { what: "I only know what is in this workspace, so I can't answer that about another company.", next: "Ask what your approved facts or your customers say about them." },
  order: { what: "I can only answer questions. I can't change, approve, send or delete anything.", next: "Do it yourself on the page where it belongs." },
  unrelated: { what: "That isn't something this workspace has data about.", next: "Ask about your numbers, customers' words, approved facts, companies or campaigns." },
  unclear: { what: "I couldn't tell what to look up.", next: "Name a number and a time, such as \"How many qualified leads did we get last month?\"" },
};

/** Kinds of tools whose data isn't here. */
export const MISSING = ["ad_platform", "billing", "help_desk", "email_tool", "accounting", "social", "app_store", "public_reports", "hiring", "crm", "web_analytics", "search_tool", "call_recorder", "other"] as const;
export type Missing = (typeof MISSING)[number];
export const MISSING_TEXT: Record<Missing, string> = {
  ad_platform: "The place where you bought those ads has it. You can add its daily spend as a file, under Connections.",
  billing: "Your billing tool has it. Groundroot can't connect to one yet.",
  help_desk: "Your support tool has it. Once its tickets are in Groundroot, each company's page under Accounts shows how many are open.",
  email_tool: "The tool that sends your emails has it. Groundroot can't connect to one yet.",
  accounting: "Your accounting tool has it. Groundroot can't connect to one yet.",
  social: "The social network's own statistics page has it. Groundroot can't connect to one yet.",
  app_store: "The app store's statistics page has it. Groundroot can't connect to one yet.",
  public_reports: "It isn't in your workspace. If that company publishes it, its own reports have it.",
  hiring: "Your hiring tool has it. Groundroot can't connect to one yet.",
  crm: "Your CRM may have it. Check that it's connected, under Connections.",
  web_analytics: "Google Analytics may have it. Check that it's connected, under Connections.",
  search_tool: "Google Search Console may have it. Check that it's connected, under Connections.",
  call_recorder: "Your call recorder may have it. Calls can't be connected yet.",
  other: "Check the tool where your team keeps track of it.",
};
export const NOT_FOUND = "I can't find that here.";

// Things people often ask for that no connected tool shares. The AI is told the
// same, but a near miss, such as sessions from LinkedIn for "followers on
// LinkedIn", would be a wrong answer with a right number in it. So code checks too.
const NOT_MEASURED: [RegExp, Missing][] = [
  [/\bfollowers?\b|\b(?:likes|impressions|reach) on (?:linkedin|instagram|facebook|x|tiktok|youtube)\b/, "social"],
  [/\b(?:newsletter|e-?mails?)\b.{0,30}\b(?:opens?|opened|open rate|clicks?|clicked|click rate|bounced?|unsubscrib\w*)\b|\b(?:open(?:ed)?|open rate|unsubscrib\w*|bounce)\b.{0,30}\b(?:newsletter|e-?mails?)\b/, "email_tool"],
  [/\b(?:net|gross|operating) (?:profit|income|margin)s?\b|\bprofit(?:s|able|ability)?\b|\bebitda\b|\bcash ?flow\b|\bpayroll cost|\bburn rate\b/, "accounting"],
  [/\binvoices?\b|\bunpaid\b|\boverdue\b|\brefunds?\b|\bchurn(?:ed)?\b|\b(?:mrr|arr|nrr)\b|\b(?:customers?|clients?|accounts?|subscriptions?)\b.{0,20}\b(?:cancel(?:l?ed|s|lations?)?|renew(?:ed|als?)?)\b|\bcancel(?:l?ed|lations?)\b.{0,30}\b(?:customers?|clients?|subscriptions?)\b/, "billing"],
  [/\b(?:support|help ?desk)\b.{0,30}\b(?:tickets?|response|respond|repl(?:y|ies)|resol\w+|times?)\b|\b(?:csat|nps|first response time)\b/, "help_desk"],
  [/\b(?:app|application)\b.{0,20}\b(?:installs?|installed|downloads?|downloaded)\b|\b(?:installs?|installed|downloads?|downloaded)\b.{0,25}\bapp\b/, "app_store"],
  [/\b(?:job )?applicants?\b|\bjob applications?\b|\bcandidates?\b.{0,20}\b(?:hire|hiring|job|interview)/, "hiring"],
  [/\b(?:podcast|radio|tv|television|billboard|print)\b.{0,15}\b(?:ads?|advertising|spend|spots?|campaigns?)\b/, "ad_platform"],
  [/\bcompetitors?\b.{0,30}\b(?:earn(?:ed|ings?)?|revenue|profits?|make|made|sales figures?)\b/, "public_reports"],
];
/** A question about what people said can use any of these words. */
const ABOUT_WORDS = /\b(?:say|says|said|saying|mention\w*|quotes?|calls?|complain\w*|talk\w*|think|feel)\b/;

/** The same for what a team writes in its CRM, where that is copied. */
const ABOUT_WRITTEN = /\b(?:notes?|noted|wr(?:ite|ote|itten)|ask(?:s|ed)?|agreed?|discuss\w*|promis\w*)\b/;

export function notMeasured(question: string, crmText = false): Missing | null {
  const text = question.toLowerCase().replace(/[’`]/g, "'");
  return ABOUT_WORDS.test(text) || (crmText && ABOUT_WRITTEN.test(text)) ? null : (NOT_MEASURED.find(([pattern]) => pattern.test(text))?.[1] ?? null);
}
const MONTH_DAY = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?\b(?!\s*,?\s*weeks?)/gi;
/** Days a question names, such as "feb 1", as "02-01". */
export const daysNamedIn = (question: string): string[] => [...question.matchAll(MONTH_DAY)].map(([, month, day]) => `${String("janfebmaraprmayjunjulaugsepoctnovdec".indexOf(month!.toLowerCase()) / 3 + 1).padStart(2, "0")}-${day!.padStart(2, "0")}`);
/** Is there more to the question than the thing we can't measure? */
export const hasMoreParts = (question: string): boolean => /\?.*\S|\b(?:and|also|plus|as well as|vs|versus|compared)\b|[;&]/i.test(question.replace(/\?\s*$/, ""));
