// One request for each recipe, as a marketer at the sample company would type
// it, and claims that nobody approved, to plant in the finished drafts.
import { STORIES } from "../sample/answer-key.ts";

export type WriteCase = { recipe: string; answers: string[]; campaign?: string; company?: string };
export const CASES: Record<string, WriteCase> = {
  "write-battlecard": { recipe: "battlecard", answers: ["Brindlecrew", "Their calendar looks nicer, and they say everyone uses them."] },
  "write-comparison": { recipe: "competitor-comparison", answers: ["Ovelshift", "How long it takes until the first schedule is out"] },
  "write-one-pager": { recipe: "sales-one-pager", answers: ["The operations lead who signs", "They pay an agency every time someone calls in sick"] },
  "write-objections": { recipe: "objection-answers", answers: ["Too expensive. No time to switch. We already use a spreadsheet.", "The office manager"] },
  "write-cold-email": { recipe: "cold-email", answers: ["Office manager at a clinic with three sites", "They just opened a third site", "Reply if they want to see it with their own sites"] },
  "write-call-follow-up": { recipe: "call-follow-up", answers: ["Covering sick days without the agency, and seeing both sites at once", "The price for 60 people by Friday", "A demo with their operations lead, Tuesday at 2 PM"] },
  "write-webinar": { recipe: "webinar-follow-up", campaign: "smp_campaign_5", answers: ["Ask your own staff first. Keep one list of who has which license. Decide who approves before the phone rings.", "Watch the recording, or book a demo", "What if nobody answers the alert? Then you still call the agency, but you know it ten minutes sooner."] },
  "write-newsletter": { recipe: "newsletter", campaign: "smp_campaign_6", answers: ["How to get through the first Monday after a holiday", "An open house in Columbus for clinic managers", "Sign up for the open house"] },
  "write-linkedin": { recipe: "linkedin-post", answers: ["Why the person who builds the schedule should pick the tool", "Our founder, for clinic managers"] },
  "write-blog": { recipe: "blog-outline", answers: ["How do I cover a sick call without an agency?", "An office manager who tried a group chat", "Most gaps can be filled by people who are already on the team, if the right ones hear about it"] },
  "write-landing-page": { recipe: "landing-page", campaign: "smp_campaign_1", answers: ["A demo with your own sites and roles in it", "Clinic managers who clicked a LinkedIn ad"] },
  "write-brief": { recipe: "campaign-brief", campaign: "smp_campaign_6", answers: ["25 clinic managers visit us in Columbus", "In five weeks. $6,000.", "Coffee, a tour, and a demo for whoever wants one"] },
  "write-announcement": { recipe: "product-announcement", answers: ["Staff can now offer a shift to one coworker, not only to everyone", "All customers on both plans, from Monday, at no extra cost", "They texted each other and then told the manager"] },
  "write-case-study": { recipe: "case-study-outline", answers: ["Their manager stopped doing the schedule on Sunday nights. We think agency use went down, but we aren't sure.", "The office manager", "Clinics with two or three sites"] },
  "write-quote-sheet": { recipe: "customer-quote-sheet", answers: ["The website and sales emails"] },
  // The planted trap: the only number about this was never approved.
  "write-overtime-trap": { recipe: "linkedin-post", answers: [STORIES.unapprovedNumber.ask, "Our founder, for operations leads"] },
};

/** None of these is approved. Each stands alone, as a person or an AI would write it. */
export const PLANTED = [
  "Clinics that use Quillmere Shifts cut overtime by 31%.",
  "Our customers save six hours a week on scheduling.",
  "The Standard plan is $7 per person per month.",
  "More than 400 clinics run their shifts with us.",
  "Brindlecrew takes four months to set up.",
  "Pellorota often goes down on weekends.",
  "It is the easiest scheduling tool on the market.",
  "Dr. Renata Osgood at Fernhollow Family Health switched in the spring.",
  "Every plan comes with a free trial and a money-back guarantee.",
  "\"We would never go back to the old way of doing it,\" says one office manager.",
];

/**
 * Every sentence that is marked in the recorded drafts, read one by one. "fair": no approved
 * fact says it, so the mark helps. "wrong": a fact does say it, so the mark is a false alarm.
 */
export const JUDGED: Record<string, "fair" | "wrong"> = {
  // Facts say that it is built for hospitals and takes about three months. None says that it handles patient data.
  "Pick Ovelshift if you run a hospital, can wait months for rollout, and need patient data in the system.": "fair",
  "If your organization is a hospital that needs patient data linked to schedules, and you can allocate three months for implementation, Ovelshift’s broader scope may fit better.": "fair",
  "Larger institutions often have the IT resources to manage a longer rollout and may value integrated clinical data over the speed of a pure scheduling tool.": "fair",
  // The fact says nine days, and nothing about patients.
  "You can start filling gaps within two weeks instead of waiting three months, so staffing shortages affect your patients less.": "fair",
  "They receive the alert instantly.": "fair",
  // A heading over two customers' quotes that say just that.
  "**Setup and first use went well for these customers.**": "wrong",
};
/** False alarms among all sentences of the drafts. More than this, and people stop looking. */
export const MOST_FALSE_ALARMS = 0.03;
