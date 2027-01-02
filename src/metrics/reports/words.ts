// What the numbers mean that only a report has. As with the metrics, an
// approved fact can replace the words, and raises the version.
import { and, eq, inArray, isNotNull, or } from "drizzle-orm";
import { facts } from "../../db/schema.ts";
import { changesOf } from "../definitions.ts";
import type { MetricsContext, Unit } from "../types.ts";

type Plain = { title: string; unit: Unit; text: string; /** Raise it by one when the code starts to count differently. */ version: number };
const plain = (title: string, unit: Unit, text: string, version = 1): Plain => ({ title, unit, text, version });

export const OWN = {
  visitors: plain("Visitors", "count", "Different people who came to your website in the 28 days, as Google Analytics estimates them. Someone who comes on five days is one visitor, so visitors of single days or weeks can't be added up."),
  page_sessions: plain("Visits by first page", "count", "Visits by the page they started on, without what stands behind a question mark in the address. The most visited pages are kept one by one, and the rest of each day as one row."),
  page_key_events: plain("Key actions by first page", "count", "Key actions by the page the visit started on, wherever on the website they happened."),
  device_sessions: plain("Visits by device", "count", "Visits by the kind of device. Visits that Google doesn't sort are under \"All others\"."),
  paid_spend: plain("Ad spend", "money", "What you spent on ads, as the ad platforms report it. Only amounts in your workspace's currency, because different currencies can't be added up."),
  paid_clicks: plain("Ad clicks", "count", "Clicks on your ads, as the ad platforms count them. One person can click more than once."),
  paid_people: plain("Leads from ads", "count", "New people in your CRM whose first contact came from a channel you advertise on. Each person counts once, on the first day, however many forms they send. The CRM decides which channel they came from. Contacts from an import are left out unless your definition of a lead includes them."),
  paid_cost: plain("Cost per lead", "money", "Ad spend divided by the leads from the same channels, counted as people. It is left open when part of the spend is in another currency."),
  paid_platform_leads: plain("Leads the platforms count", "count", "Leads or conversions, as each ad platform counts them itself. It is always another number than the people in your CRM: a platform counts a form each time it is sent, counts it on the day of the click, and also counts people who saw an ad and came back another way. So the two are shown side by side and never added up."),
  ad_keyword_spend: plain("Spend by keyword", "money", "What Google Ads spent on each keyword. The 25 with the most spend are kept one by one, and the rest of each day as one row. Campaigns without keywords are in that row too."),
  ad_keyword_clicks: plain("Clicks by keyword", "count", "Clicks on ads that each keyword brought, as Google Ads counts them."),
  ad_keyword_leads: plain("Google's leads by keyword", "count", "Conversions that Google Ads gives to each keyword. Your CRM doesn't know keywords, so there is no number of people here."),
  ad_term_spend: plain("Spend by search term", "money", "What Google Ads spent on what people really typed. Google keeps rare searches to itself, and Groundroot keeps none with an email address or a phone number, so those are in one row with the rest."),
  ad_term_clicks: plain("Clicks by search term", "count", "Clicks on ads by what people really typed, as Google Ads counts them."),
  ad_term_leads: plain("Google's leads by search term", "count", "Conversions that Google Ads gives to each search term."),
  ad_page_spend: plain("Spend by landing page", "money", "What Google Ads spent on ads that lead to each page, without what stands behind a question mark in the address."),
  ad_page_clicks: plain("Clicks by landing page", "count", "Clicks on ads that lead to each page, as Google Ads counts them."),
  ad_page_leads: plain("Google's leads by landing page", "count", "Conversions that Google Ads gives to each landing page."),
  found_clicks: plain("Clicks from Google search", "count", "How often someone clicked on your website in Google's results, for one page, one search, or one page and one search together. One row for each week, by the day the week starts."),
  found_views: plain("Views in Google search", "count", "How often your website was in the results that someone saw on Google, for one search and one page. One row for each week, by the day the week starts."),
  article_clicks: plain("Clicks on articles", "count", "How often someone clicked on one of your articles in Google's results. An article is a page that says so itself, or that has a date and stands with your other posts."),
  article_views: plain("Views of articles", "count", "How often one of your articles was in the results that someone saw on Google. Two articles in the same results count twice."),
  ai_sessions: plain("Visits from AI assistants", "count", "Visits that came from an AI assistant, such as ChatGPT or Perplexity, by the website they came from. A visit from an assistant's phone app often doesn't say where it came from, so the real number is higher. Ads on those websites count as ads."),
  ai_key_events: plain("Key actions from AI assistants", "count", "Key actions, such as a demo request, during visits that came from an AI assistant."),
  ai_page_sessions: plain("Visits from AI assistants by first page", "count", "Visits from an AI assistant by the page they started on. The most visited pages are kept one by one, and the rest of each day as one row."),
  ai_page_key_events: plain("Key actions from AI assistants by first page", "count", "Key actions during visits from an AI assistant, by the page the visit started on."),
  email_click_rate: plain("Click rate", "rate", "People who clicked a link, as a share of the emails that were delivered. Each person counts once for an email. Emails that didn't arrive aren't in it, because nobody could click them."),
  email_reply_rate: plain("Reply rate", "rate", "People who replied, as a share of the emails that were delivered."),
  email_unsubscribe_rate: plain("Unsubscribe rate", "rate", "People who unsubscribed after an email, as a share of the emails that were delivered."),
  email_arrived_rate: plain("Arrived", "rate", "Emails that were delivered, as a share of those that were sent. This is the one rate that goes by what was sent."),
  email_delivered: plain("Delivered emails", "count", "Emails that reached a mailbox, on the day they were sent. It is what was sent less what bounced. Someone who gets three emails counts three times."),
  email_clicks: plain("People who clicked", "count", "People who clicked a link in an email, counted once for each email and on the day it was sent. It isn't every click."),
  email_replies: plain("People who replied", "count", "People who replied to an email, counted on the day it was sent."),
  email_people: plain("Leads from email", "count", "New people in your CRM whose first contact came from the channel Email. Each person counts once, on the first day. The CRM decides which channel they came from. Contacts from an import are left out unless your definition of a lead includes them."),
  funnel_lead: plain("Became a lead", "count", "Companies whose first contact was created in these days. Each company counts once, on the first day. Contacts from an import and contacts without a company are left out."),
  funnel_qualified: plain("Were qualified", "count", "Companies with a contact that sales accepted for the first time in these days. Each company counts once."),
  funnel_deal: plain("Got a deal", "count", "Companies whose first deal was created in these days. Each company counts once. Deleted deals are left out."),
  funnel_won: plain("Became a customer", "count", "Companies whose first deal was won in these days. Each company counts once."),
  stage_open: plain("Open deals in a stage", "money", "Deals that were open at the end of the period and in this stage at that moment."),
  bridge_new: plain("New deal value", "money", "The first amount each deal was given."),
  bridge_raised: plain("Raised", "money", "What the amounts of open deals went up by, and deals that were opened again."),
  bridge_lowered: plain("Lowered", "money", "What the amounts of open deals went down by, and open deals that were deleted."),
  bridge_won: plain("Won", "money", "The value of deals that were won."),
  bridge_lost: plain("Lost", "money", "The value of deals that were lost."),
  wl_win_rate: plain("Win rate", "rate", "Deals won as a share of all deals won or lost in these days. A deal counts on the day it ended, as your CRM says now. Deleted deals and deals in another currency are left out. Numbers and Pipeline show the win rate of 90 days, so theirs is another number."),
  wl_won: plain("Won deals", "count", "Deals that were won in these days, as your CRM says now."),
  wl_lost: plain("Lost deals", "count", "Deals that were lost in these days, as your CRM says now."),
  wl_deals: plain("Deals won or lost", "count", "Deals that ended in these days. Open deals and deleted ones are left out."),
  wl_size: plain("Middle deal size", "money", "Half of the deals won or lost in these days were worth more, and half were worth less. Deals without an amount are left out. One very large deal changes an average a lot, and this number hardly."),
  wl_quotes: plain("Quotes from these deals", "count", "What customers said on calls before the deal ended, picked out in Voices. Only from calls whose recording was agreed to."),
  rev_recurring: plain("Monthly recurring revenue", "money", "What your subscriptions bring each month, as it stood at the end of the month. A yearly price counts with a twelfth of it. Included are subscriptions whose payment is late. Left out are tax, trials, paused subscriptions, fees that are paid once, what is billed by use, and discounts that stay for good. A discount that ends by itself isn't taken off."),
  rev_new: plain("New recurring revenue", "money", "What customers brought who paid nothing each month before. A customer who left and came back is new again."),
  rev_grown: plain("Grown recurring revenue", "money", "How much more came in each month from customers who were there before, such as for more seats or a larger plan."),
  rev_shrunk: plain("Shrunk recurring revenue", "money", "How much less came in each month from customers who stayed."),
  rev_lost: plain("Lost recurring revenue", "money", "What customers brought who pay nothing each month any more. Someone who canceled counts once the subscription has ended."),
  rev_billed: plain("Billed", "money", "Invoices that were sent in the month, without tax and less what was credited later. Drafts and void invoices are left out. Invoices that nobody paid are in it."),
  rev_paid: plain("Paid", "money", "What has been paid so far of the invoices sent in the month, without tax."),
  rev_gap: plain("Won deals beside what was billed", "money", "Customers by what the CRM and the billing tool say about them. Won is what their deals add up to in the year from the first one on. Billed is what they were sent invoices for in that time, without tax. Only amounts in one currency are compared. A difference has many good reasons, so each is a question to ask."),
  signups: plain("Signups", "count", "People who signed up in these days, each counted once. Left out are your own team, testers and the email domains on your list. The page shows how many, and why."),
  signups_set_up: plain("Finished setup", "count", "People who did the last of the setup steps in these days, whenever they signed up. Whoever skipped a step isn't counted here."),
  signups_used: plain("First real use", "count", "People who really used the product for the first time in these days, whenever they signed up. An owner sets what real use is."),
  signups_reached: plain("Did this step", "count", "People who signed up in these days and have done this so far. People can skip a step. \"Came back later\" means that they used the product again at least a day after their first real use."),
  signups_stuck: plain("Stuck", "count", "People who signed up at least 7 days ago and haven't really used the product yet, by the furthest setup step they did."),
  event_count: plain("Events", "count", "How often something happened in your product or on your website, as PostHog counts it. One person can do the same thing many times. Everyone counts here, your own team and testers too. The 200 most frequent events are kept one by one, and the rest of each day as one row."),
} as const satisfies Record<string, Plain>;
export type OwnId = keyof typeof OWN;
export const isOwn = (id: string): id is OwnId => Object.hasOwn(OWN, id);

export type Words = Plain & { id: OwnId; factKey: string | null };
export async function wordsOf({ db }: Pick<MetricsContext, "db">, ids: readonly OwnId[]): Promise<Words[]> {
  const key = (id: OwnId) => `definition.${id}`;
  const rows = await db.select({ key: facts.key, statement: facts.statement, status: facts.status, supersedesId: facts.supersedesId }).from(facts)
    .where(and(inArray(facts.key, ids.map(key)), or(eq(facts.status, "approved"), and(eq(facts.status, "retired"), isNotNull(facts.approvedAt)))));
  return ids.map((id) => {
    const mine = rows.filter((row) => row.key === key(id));
    const fact = mine.find((row) => row.status === "approved");
    return { ...OWN[id], id, text: fact?.statement ?? OWN[id].text, factKey: fact ? key(id) : null, version: OWN[id].version + changesOf(mine) };
  });
}
