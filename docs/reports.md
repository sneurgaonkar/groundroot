# The reports

Website, Paid media, Pipeline and Funnel, and Signups if people can start your product by themselves. Each fits on one page and has the same parts in the same order: the main point in one sentence, at most five numbers, one chart with its table, what stands out, and the details in tables. Code counts all of it, never AI. Owners, editors and readers see the same.

Every report is about the last four whole weeks, next to the 28 days before. "What stands out" follows [the same rules as everywhere else](numbers.md#above-or-below-the-usual), so a small difference is never called a change. Select a number to see what it means and the rows behind it.

## Website

Needs Google Analytics. Visits, visitors and key actions, then channels, landing pages and devices.

**Visitors can't be added up.** Someone who comes on Monday and on Thursday is one visitor, so seven daily counts say too much. Groundroot asks Google Analytics each day for the visitors of the last 7 and the last 28 days, and never adds those up. In the chart, someone who comes in two weeks counts in both.

**Landing pages** are the pages where visits start. Groundroot keeps the 25 busiest and counts the rest as one. The report shows ten. "–" means that a page wasn't kept on its own in those days, not that nobody came.

After an update from an earlier version, the next sync reads the last 26 weeks again, once, to fill this in.

## Paid media

Needs Google Ads or [a file with your ad spend](connect-files.md#what-to-export), and your CRM for the leads. Spend, clicks, leads and the cost of each lead, by platform, by campaign and by week.

**Leads are people.** They come from your CRM, from the channels you advertise on. Someone who sends a form three times counts once, on the first day. A person who was in your CRM before, from anywhere, isn't a new lead. The CRM decides which channel someone came from.

**The platform's own number stands beside it**, and it differs. A platform counts a form each time it is sent, counts it on the day of the click, which can be weeks earlier, and also counts people who saw an ad and came back another way. The two are never added up. Two platforms can also both claim the same person.

**Campaigns** are put together by name. Spaces, dashes and capitals make no difference, so "Clinics: Spring" in Google Ads and "clinics-spring" in a link are one row. If it is planned under Campaigns, it has the name you gave it there. Each planned one also has [its own report](campaigns.md#the-report-from-ad-to-deal), from the ad to the deal.

**Keywords, search terms and landing pages** come only from Google Ads with a key. Google keeps rare searches to itself, so those are under "All others". The leads there are Google's, because your CRM doesn't know keywords.

**Money in different currencies is never added up.** Only spend in your workspace's currency counts. The page names what it left out, and gives no cost per lead then.

If Google Ads is connected and a file has Google Ads too, only the connection counts for it.

## Pipeline

Needs your CRM. Open deals by stage, how the open pipeline moved, and what was opened, won and lost by source.

- **Stages.** Two pipelines can have stages with the same name. They are shown apart, with the pipeline in front.
- **Middle time in stage.** Half of the deals have been in that stage for longer, half for less. It counts from the last time a deal came into it.
- **Movement** adds up from start to end, as [the bridge](numbers.md#the-pipeline-bridge) does.

There is no score for the quality of a deal, because no tool gives us one we can explain.

## Funnel

Needs your CRM. It counts companies, not contacts: how many became a lead, were qualified, got a deal and became a customer.

A company counts once for each step, on the first day it got there. Five contacts from one clinic are one lead. A contact without a company can't be counted here, and the page says how many there are. The months follow your fiscal year.

"Where companies stop" follows the companies that became a lead in that time and says how far they are now. New ones have had little time, so the last steps still grow.

## Signups

For companies whose product people can start by themselves. It needs [PostHog](connect.md#posthog), or a file from another product tool. Without one, the page isn't among the others under **All reports**.

- **How far they got** follows everyone who signed up in the 28 days: each setup step, first real use, and who came back. "Came back" means that they were there again a day or more after their first real use. People can skip a step, so a later one can be higher.
- **Who is stuck** counts people who signed up at least seven days ago and haven't really used the product. The row is the last step they did.
- **From PostHog's number to this one** starts with what PostHog itself counts for the same event and the same days. It then takes away your own team, other domains and testers, each with its number, and ends at the number on the page. If anything is left over, it has a line of its own: someone signed up before too, was merged or changed in PostHog since, or asked to be forgotten.
- **In your CRM** says how many of them sales already knows, found by the fingerprint of the email.

Charts that you saved in PostHog aren't read, only its events. A chart there with other events, filters or days shows another number.

If the CRM is late or missing, only that last part says so. If PostHog is late, the signup numbers say so and the CRM's own reports don't change.

## How fresh it is

Each report is saved after a sync and says when it was put together. If something newer has come in, you see the last copy while a new one is made. **Refresh** makes one now, at most every two minutes.

A copy goes at once when a tool's data is removed or a person is forgotten. One made under another definition, currency, time zone or fiscal year is never shown.

You can put your own wording in place of a definition with an approved fact in Brain, such as `definition.visitors` or `definition.funnel_lead`. It changes the words, not how the number is counted.
